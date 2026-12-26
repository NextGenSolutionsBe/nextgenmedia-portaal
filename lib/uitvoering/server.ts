import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { voegNotitieToe } from '@/lib/opdrachten-notities'
import { kolomVan } from '@/lib/opdrachten-kanban'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { opNieuwste, zelfde } from '@/lib/op-nieuwste'
import {
  KIEZEN, FASES_SLEUTEL, SOORTEN, BEDRIJF_NAAM, isNgsSoort, isUitvoeringBedrijf, fasesVan, faseVanKaart, beginFase, kaartenVoorProject,
  controleerFases, soortLabel, soortInfo, leesDeadline, leesWie, pipelineRegel, waaromNietNaarSoort,
  type FaseInstellingen, type UitvoeringBedrijf, type Fase, type NgsSoort,
} from './model'

/**
 * Projecten (30 nov 2026): de borden met het werk na de Pipeline (regels in model.ts).
 * Nooit iets verwijderd: een kaart wordt hoogstens gearchiveerd, de kaart in de
 * Pipeline verandert niet (er komt enkel een regel in haar tijdlijn bij).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = ReturnType<typeof createAdminSupabaseClient> | { from: (t: string) => any }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MIST = /uitvoering_|ngs_soort|does not exist|could not find/i

export class UitvoeringFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

export type UitvoeringKaart = {
  id: string
  opdracht_id: string | null
  client_id: string | null
  contract_id: string | null
  klant_naam: string | null
  titel: string
  bedrijf: UitvoeringBedrijf
  soort: string
  fase: string
  fase_sinds: string
  wie: string[]
  deadline: string | null
  omschrijving: string | null
  afgerond_op: string | null
  gearchiveerd_op: string | null
  created_at: string
  updated_at: string
}
export type UitvoeringNotitie = { id: string; kaart_id: string; tekst: string; soort: 'notitie' | 'systeem'; auteur_naam: string | null; created_at: string }

const KAART_VELDEN = 'id, opdracht_id, client_id, contract_id, klant_naam, titel, bedrijf, soort, fase, fase_sinds, wie, deadline, omschrijving, afgerond_op, gearchiveerd_op, created_at, updated_at'

/** De eigen fases; niets bewaard = de standaard. Niet gelezen is een fout: anders staan kaarten in een verkeerde kolom. */
export async function leesFaseInstellingen(admin: Admin): Promise<FaseInstellingen> {
  const v = await leesOmTeWijzigen(admin, FASES_SLEUTEL)
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const uit: FaseInstellingen = {}
  for (const [k, lijst] of Object.entries(v as Record<string, unknown>)) {
    if (!soortInfo(k)) continue
    const c = controleerFases(lijst)
    if (c.ok) uit[k] = c.fases
  }
  return uit
}

async function systeem(admin: Admin, kaartId: string, tekst: string, door: string | null) {
  await admin.from('uitvoering_notities').insert({ kaart_id: kaartId, tekst: tekst.slice(0, 4000), soort: 'systeem', auteur_naam: door }).then(() => null, () => null)
}

type PipelineKaart = { id: string; titel: string | null; klant_vrij: string | null; client_id: string | null; contract_id: string | null; merk: string | null; bedrijf?: string | null; diensten: string[] | null; verantwoordelijke: string | null; status: string }

async function pipelineKaart(admin: Admin, opdrachtId: string): Promise<(PipelineKaart & { klant_naam: string | null; ngs_soort: string | null }) | null> {
  const k = rijOfFout(await admin.from('opdrachten').select('id, titel, klant_vrij, client_id, contract_id, merk, bedrijf, diensten, verantwoordelijke, status').eq('id', opdrachtId).maybeSingle()) as PipelineKaart | null
  if (!k) return null
  const [klant, contract] = await Promise.all([
    k.client_id ? admin.from('clients').select('company_name').eq('id', k.client_id).maybeSingle() : Promise.resolve({ data: null }),
    k.contract_id ? admin.from('contracts').select('ngs_soort').eq('id', k.contract_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  // Zonder de naam van de klant liever nog geen kaart: die naam komt er later niet meer vanzelf bij.
  stopBijLeesfout(klant)
  return {
    ...k,
    klant_naam: ((klant as { data: { company_name?: string | null } | null }).data?.company_name ?? null) || k.klant_vrij,
    ngs_soort: ((contract as { data: { ngs_soort?: string | null } | null }).data?.ngs_soort ?? null),
  }
}

type Gemaakt = { bedrijf: UitvoeringBedrijf; nieuw: UitvoeringKaart[]; mislukt: number }

/**
 * Na een verplaatsing naar In uitvoering: de kaarten op Projecten maken. De Pipeline is
 * al juist en het antwoord is al weg, dus een fout ziet niemand: komt er een kaart niet
 * bij, dan staat dat in de tijdlijn van de Pipelinekaart, met hoe ze er wel komt.
 */
export async function maakUitvoeringKaarten(admin: Admin, opdrachtId: string, door: string | null): Promise<Gemaakt | null> {
  const nietGemaakt = () => voegNotitieToe(admin, opdrachtId, 'Een kaart op Projecten kon niet gemaakt worden. Zet deze kaart een kolom terug en dan opnieuw op In uitvoering: dan probeert de app het nog eens.', 'systeem', null).catch(() => null)
  const uit = await maakKaarten(admin, opdrachtId, door).catch(async (e) => { await nietGemaakt(); throw e })
  if (uit?.mislukt) await nietGemaakt()
  return uit
}

/** De kaarten zelf: één per soort, nooit dubbel dankzij de unieke index op opdracht en soort. */
async function maakKaarten(admin: Admin, opdrachtId: string, door: string | null, opties: { ngsSoort?: NgsSoort } = {}): Promise<Gemaakt | null> {
  if (!UUID.test(opdrachtId)) return null
  const p = await pipelineKaart(admin, opdrachtId)
  if (!p) return null
  void opties
  // Solutions: altijd eerst de wachtrij (2 dec 2026); Media: één kaart per dienst.
  const { bedrijf, soorten } = kaartenVoorProject({ merk: p.merk, bedrijf: p.bedrijf, diensten: p.diensten })
  if (!soorten.length) return { bedrijf, nieuw: [], mislukt: 0 }
  const inst = await leesFaseInstellingen(admin)
  const { data: al, error: alFout } = await admin.from('uitvoering_kaarten').select('soort').eq('opdracht_id', p.id)
  // Niet te lezen is niet "nog geen kaart": anders krijgt een project dat al bij Audit of Implementatie staat er nog een in de wachtrij.
  stopBijLeesfout({ error: alFout })
  const bestaand = new Set(((al ?? []) as { soort: string }[]).map((r) => r.soort))
  // Solutions: heeft het project al een kaart (wachtrij, audit of implementatie), dan niet nog eens.
  const teMaken = soorten.filter((s) => !bestaand.has(s) && !(bedrijf === 'nextgensolutions' && bestaand.size > 0))
  const nieuw: UitvoeringKaart[] = []
  let mislukt = 0
  const nu = new Date().toISOString()
  for (const soort of teMaken) {
    const rij = {
      opdracht_id: p.id, client_id: p.client_id, contract_id: p.contract_id, klant_naam: p.klant_naam,
      titel: (p.titel || p.klant_naam || 'Project').slice(0, 200), bedrijf, soort, fase: beginFase(inst, soort), fase_sinds: nu,
      wie: p.verantwoordelijke && p.verantwoordelijke !== 'Gezamenlijke lead' ? [p.verantwoordelijke] : [],
    }
    const { data, error } = await admin.from('uitvoering_kaarten').insert(rij).select(KAART_VELDEN).single()
    if (error || !data) { if (error && !/duplicate|unique/i.test(error.message)) { mislukt++; console.warn('[uitvoering] kaart maken:', error.message) } continue }
    const k = data as UitvoeringKaart
    nieuw.push(k)
    await systeem(admin, k.id, soort === KIEZEN ? 'Uit de Pipeline, in de wachtrij. Van hier naar audit of implementatie.' : `Uit de Pipeline, fase ${fasesVan(inst, soort)[0].label}.`, door)
  }
  if (nieuw.length) {
    await voegNotitieToe(admin, p.id, pipelineRegel(bedrijf, nieuw, inst), 'systeem', door ? { id: null, email: null, naam: door } : null)
  }
  return { bedrijf, nieuw, mislukt }
}

// ── Lezen ────────────────────────────────────────────────────────────────────

export type BordData = {
  klaar: boolean
  bedrijf: UitvoeringBedrijf
  soorten: { key: string; label: string; fases: Fase[] }[]
  kaarten: (UitvoeringKaart & { notities: number })[]
  /** Lopende projecten in de Pipeline (In uitvoering) zonder kaart op dit bord: om toe te voegen. */
  lopend: { id: string; naam: string; titel: string | null; status: string; diensten: string[]; contractSoort: string | null }[]
  /** Teamleden uit Personeel, om aan te duiden wie eraan werkt. */
  team: string[]
}

export async function laadBord(admin: Admin, bedrijf: UitvoeringBedrijf, opties: { archief?: boolean } = {}): Promise<BordData> {
  const inst = await leesFaseInstellingen(admin)
  const soorten = SOORTEN.filter((s) => s.bedrijf === bedrijf).map((s) => ({ key: s.key, label: s.label, fases: fasesVan(inst, s.key) }))
  let q = admin.from('uitvoering_kaarten').select(KAART_VELDEN).eq('bedrijf', bedrijf).order('created_at', { ascending: false }).limit(1000)
  q = opties.archief ? q.not('gearchiveerd_op', 'is', null) : q.is('gearchiveerd_op', null)
  const [kaartenR, teamR, pipelineR] = await Promise.all([
    q,
    admin.from('personeel').select('voornaam, achternaam, actief').order('voornaam').limit(200),
    admin.from('opdrachten').select('id, titel, klant_vrij, client_id, contract_id, merk, bedrijf, diensten, status').in('status', ['bezig', 'wacht', 'opgeleverd', 'te_factureren', 'factuur_verstuurd']).limit(1000),
  ])
  if (kaartenR.error) {
    if (MIST.test(kaartenR.error.message)) return { klaar: false, bedrijf, soorten, kaarten: [], lopend: [], team: [] }
    throw new Error(kaartenR.error.message)
  }
  // Niet te lezen is niet "nog niemand in Personeel" of "alles staat al op het bord".
  stopBijLeesfout(teamR, pipelineR)
  let kaarten = (kaartenR.data ?? []) as UitvoeringKaart[]
  const team = ((teamR.data ?? []) as { voornaam: string | null; achternaam: string | null; actief: boolean | null }[])
    .filter((p) => p.actief !== false).map((p) => [p.voornaam, p.achternaam].filter(Boolean).join(' ').trim()).filter(Boolean)

  // Lopend in de Pipeline maar nog niet op dit bord (bv. projecten die al liepen vóór 30 nov 2026).
  const pipeline = ((pipelineR.data ?? []) as PipelineKaart[]).filter((k) => kolomVan(k.status) === 'uitvoering')
  const metKaart = new Set<string>()
  if (pipeline.length) {
    const al = await lijstOfFout(admin.from('uitvoering_kaarten').select('opdracht_id').in('opdracht_id', pipeline.map((k) => k.id)).limit(5000))
    for (const r of al as { opdracht_id: string | null }[]) if (r.opdracht_id) metKaart.add(r.opdracht_id)
  }
  let kandidaten = pipeline.filter((k) => !metKaart.has(k.id) && kaartenVoorProject({ merk: k.merk, bedrijf: k.bedrijf, diensten: k.diensten }).bedrijf === bedrijf)
  // Solutions (2 dec 2026): alles wat In uitvoering staat, komt vanzelf op het bord, in de wachtrij.
  // Enkel als er iets ontbreekt (meestal niets), en hoogstens 30 per keer.
  if (bedrijf === 'nextgensolutions' && kandidaten.length && !opties.archief) {
    for (const k of kandidaten.slice(0, 30)) await maakKaarten(admin, k.id, null).catch(() => null)
    const { data: opnieuw } = await admin.from('uitvoering_kaarten').select(KAART_VELDEN).eq('bedrijf', bedrijf).is('gearchiveerd_op', null).order('created_at', { ascending: false }).limit(1000)
    kaarten = (opnieuw ?? kaarten) as UitvoeringKaart[]
    kandidaten = []
  }
  const ids = kaarten.map((k) => k.id)
  const tellers = new Map<string, number>()
  if (ids.length) {
    const { data: nots } = await admin.from('uitvoering_notities').select('kaart_id').in('kaart_id', ids).eq('soort', 'notitie').limit(10000)
    for (const n of (nots ?? []) as { kaart_id: string }[]) tellers.set(n.kaart_id, (tellers.get(n.kaart_id) ?? 0) + 1)
  }
  const klantIds = [...new Set(kandidaten.map((k) => k.client_id).filter((x): x is string => !!x))]
  const contractIds = [...new Set(kandidaten.map((k) => k.contract_id).filter((x): x is string => !!x))]
  const [klantenR, contractenR] = await Promise.all([
    klantIds.length ? admin.from('clients').select('id, company_name').in('id', klantIds) : Promise.resolve({ data: [] }),
    contractIds.length && bedrijf === 'nextgensolutions' ? admin.from('contracts').select('id, ngs_soort').in('id', contractIds) : Promise.resolve({ data: [] }),
  ])
  const klantNaam = new Map(((klantenR.data ?? []) as { id: string; company_name: string | null }[]).map((c) => [c.id, c.company_name]))
  const contractSoort = new Map(((contractenR.data ?? []) as { id: string; ngs_soort: string | null }[]).map((c) => [c.id, c.ngs_soort]))
  const lopend = kandidaten.map((k) => ({
    id: k.id, naam: (k.client_id ? klantNaam.get(k.client_id) : null) || k.klant_vrij || k.titel || 'Project', titel: k.titel,
    status: k.status, diensten: k.diensten ?? [], contractSoort: k.contract_id ? contractSoort.get(k.contract_id) ?? null : null,
  })).sort((a, b) => a.naam.localeCompare(b.naam, 'nl'))

  return { klaar: true, bedrijf, soorten, kaarten: kaarten.map((k) => ({ ...k, wie: k.wie ?? [], notities: tellers.get(k.id) ?? 0 })), lopend, team }
}

export async function kaartDetail(admin: Admin, id: string): Promise<{ kaart: UitvoeringKaart; notities: UitvoeringNotitie[]; contract: { id: string; titel: string; ngs_soort: string | null } | null; levering: { id: string } | null }> {
  const kaart = await haal(admin, id)
  const [notsR, contractR, leveringR] = await Promise.all([
    admin.from('uitvoering_notities').select('id, kaart_id, tekst, soort, auteur_naam, created_at').eq('kaart_id', id).order('created_at', { ascending: false }).limit(300),
    kaart.contract_id ? admin.from('contracts').select('id, title, ngs_soort').eq('id', kaart.contract_id).maybeSingle() : Promise.resolve({ data: null }),
    // Solutions: het uitgebreide leveringsproject van die klant (workflows, user stories), als het er is.
    kaart.bedrijf === 'nextgensolutions' && kaart.client_id
      ? admin.from('ngs_projecten').select('id').eq('client_id', kaart.client_id).is('gearchiveerd_op', null).order('created_at', { ascending: false }).limit(1)
      : Promise.resolve({ data: [] }),
  ])
  stopBijLeesfout(notsR, contractR, leveringR)
  const c = (contractR as { data: { id: string; title: string | null; ngs_soort: string | null } | null }).data
  const lev = (((leveringR as { data: { id: string }[] | null }).data) ?? [])[0] ?? null
  return { kaart, notities: (notsR.data ?? []) as UitvoeringNotitie[], contract: c ? { id: c.id, titel: c.title ?? 'Contract', ngs_soort: c.ngs_soort } : null, levering: lev ? { id: lev.id } : null }
}

async function haal(admin: Admin, id: string): Promise<UitvoeringKaart> {
  if (!UUID.test(id)) throw new UitvoeringFout('Onbekende kaart.', 404)
  const { data, error } = await admin.from('uitvoering_kaarten').select(KAART_VELDEN).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new UitvoeringFout('Die kaart bestaat niet (meer).', 404)
  return { ...(data as UitvoeringKaart), wie: (data as UitvoeringKaart).wie ?? [] }
}

// ── Schrijven ────────────────────────────────────────────────────────────────

/** Fase, wie, deadline, titel of omschrijving aanpassen. Elke wijziging komt in de tijdlijn. */
export async function wijzigKaart(admin: Admin, id: string, b: Record<string, unknown>, door: string | null): Promise<UitvoeringKaart> {
  const k = await haal(admin, id)
  if (k.soort === KIEZEN && 'fase' in b) throw new UitvoeringFout('Kies eerst of het een audit of een implementatie is.', 409)
  const inst = await leesFaseInstellingen(admin)
  const fases = fasesVan(inst, k.soort)
  const patch: Record<string, unknown> = {}
  const regels: string[] = []
  if ('fase' in b) {
    const naar = fases.find((x) => x.key === b.fase)
    if (!naar) throw new UitvoeringFout('Onbekende fase.')
    if (naar.key !== k.fase) {
      patch.fase = naar.key
      patch.fase_sinds = new Date().toISOString()
      patch.afgerond_op = fases[fases.length - 1].key === naar.key ? new Date().toISOString() : null
      regels.push(`${faseVanKaart(fases, k.fase).label} → ${naar.label}`)
    }
  }
  if ('wie' in b) {
    const w = leesWie(opNieuwste(leesWie(b.wie), b.wie_gezien, k.wie ?? []))
    if (w.join('|') !== (k.wie ?? []).join('|')) { patch.wie = w; regels.push(w.length ? `Wie: ${w.join(', ')}` : 'Niemand meer aangeduid') }
  }
  if ('deadline' in b) {
    const d = leesDeadline(b.deadline)
    if (d === undefined) throw new UitvoeringFout('Die datum klopt niet.')
    if (d !== k.deadline) { patch.deadline = d; regels.push(d ? `Deadline ${new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', timeZone: 'UTC' })}` : 'Deadline weggehaald') }
  }
  if ('titel' in b) {
    const t = String(b.titel ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!t) throw new UitvoeringFout('De titel mag niet leeg zijn.')
    if (t !== k.titel) patch.titel = t
  }
  if ('omschrijving' in b) {
    const o = String(b.omschrijving ?? '').trim().slice(0, 4000) || null
    if (o !== k.omschrijving) patch.omschrijving = o
  }
  if (!Object.keys(patch).length) return k
  patch.updated_at = new Date().toISOString()
  // Voorwaardelijk op de fase die we lazen: twee mensen tegelijk = de tweede herlaadt.
  const { data, error } = await admin.from('uitvoering_kaarten').update(patch).eq('id', id).eq('fase', k.fase).select(KAART_VELDEN)
  if (error) throw new Error(error.message)
  if (!(data ?? []).length) throw new UitvoeringFout('Iemand anders verplaatste deze kaart net. Herlaad het bord.', 409)
  if (regels.length) await systeem(admin, id, regels.join(' · '), door)
  return { ...((data as UitvoeringKaart[])[0]), wie: (data as UitvoeringKaart[])[0].wie ?? [] }
}

export async function notitie(admin: Admin, id: string, tekst: unknown, door: string | null): Promise<UitvoeringNotitie> {
  await haal(admin, id)
  const t = String(tekst ?? '').trim().slice(0, 4000)
  if (!t) throw new UitvoeringFout('Schrijf eerst iets.')
  const { data, error } = await admin.from('uitvoering_notities').insert({ kaart_id: id, tekst: t, soort: 'notitie', auteur_naam: door }).select('id, kaart_id, tekst, soort, auteur_naam, created_at').single()
  if (error) throw new Error(error.message)
  await admin.from('uitvoering_kaarten').update({ updated_at: new Date().toISOString() }).eq('id', id)
  return data as UitvoeringNotitie
}

export async function archiveer(admin: Admin, id: string, terug: boolean, door: string | null): Promise<void> {
  const k = await haal(admin, id)
  if (terug === !k.gearchiveerd_op) return
  const { error } = await admin.from('uitvoering_kaarten').update({ gearchiveerd_op: terug ? null : new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id)
  if (error) throw new Error(error.message)
  await systeem(admin, id, terug ? 'Teruggezet op het bord.' : 'Gearchiveerd.', door)
}

/**
 * Solutions (2 dec 2026): een kaart uit de wachtrij naar Audit of Implementatie,
 * of een audit naar Implementatie (na het rapport, of meteen). Dezelfde kaart gaat
 * mee (notities, briefing, bestanden en taken blijven), in de eerste fase van het
 * nieuwe traject. Het contract krijgt de soort als er nog geen op staat.
 */
export async function kiesSoort(admin: Admin, id: string, soort: unknown, door: string | null): Promise<UitvoeringKaart> {
  const k = await haal(admin, id)
  if (k.bedrijf !== 'nextgensolutions') throw new UitvoeringFout('Enkel voor projecten van NextGenSolutions.', 409)
  const reden = waaromNietNaarSoort(k.soort, String(soort ?? ''))
  if (reden) throw new UitvoeringFout(reden, 409)
  const naar = soort as 'audit' | 'implementatie'
  if (k.contract_id && k.soort === KIEZEN) await admin.from('contracts').update({ ngs_soort: naar }).eq('id', k.contract_id).is('ngs_soort', null).then(() => null, () => null)
  const inst = await leesFaseInstellingen(admin)
  const eerste = fasesVan(inst, naar)[0]
  const { data, error } = await admin.from('uitvoering_kaarten')
    .update({ soort: naar, fase: eerste.key, fase_sinds: new Date().toISOString(), afgerond_op: null, updated_at: new Date().toISOString() })
    .eq('id', id).eq('soort', k.soort).select(KAART_VELDEN)
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw new UitvoeringFout(`Dit project heeft al een kaart ${soortLabel(naar)}.`, 409)
    throw new Error(error.message)
  }
  if (!(data ?? []).length) throw new UitvoeringFout('Iemand anders verplaatste deze kaart net. Herlaad het bord.', 409)
  await systeem(admin, id, `${soortLabel(k.soort)} → ${soortLabel(naar)}, fase ${eerste.label}.`, door)
  return { ...((data as UitvoeringKaart[])[0]), wie: (data as UitvoeringKaart[])[0].wie ?? [] }
}

/** Lopende projecten uit de Pipeline (In uitvoering) op het bord zetten, op een klik. */
export async function voegLopendeToe(admin: Admin, bedrijf: UitvoeringBedrijf, opdrachtIds: unknown, ngsSoort: unknown, door: string | null): Promise<number> {
  const ids = Array.isArray(opdrachtIds) ? opdrachtIds.filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 100) : []
  if (!ids.length) throw new UitvoeringFout('Kies minstens één project.')
  if (bedrijf === 'nextgensolutions' && ngsSoort !== undefined && ngsSoort !== null && !isNgsSoort(ngsSoort)) throw new UitvoeringFout('Kies audit, implementatie of anders.')
  let n = 0
  for (const id of ids) {
    const k = rijOfFout(await admin.from('opdrachten').select('status, merk, bedrijf, diensten, contract_id').eq('id', id).maybeSingle()) as Pick<PipelineKaart, 'status' | 'merk' | 'bedrijf' | 'diensten' | 'contract_id'> | null
    if (!k?.status || kolomVan(k.status) !== 'uitvoering') continue
    // Enkel kaarten die op dit bord horen (zelfde regel als de lijst waaruit je kiest).
    if (kaartenVoorProject(k).bedrijf !== bedrijf) continue
    const uit = await maakKaarten(admin, id, door, isNgsSoort(ngsSoort) ? { ngsSoort } : {})
    if (uit) n += uit.nieuw.length
    if (bedrijf === 'nextgensolutions' && isNgsSoort(ngsSoort)) {
      const cid = k.contract_id
      if (cid) await admin.from('contracts').update({ ngs_soort: ngsSoort }).eq('id', cid).is('ngs_soort', null).then(() => null, () => null)
    }
  }
  return n
}

/** Fases van één soort bewaren (enkel zaakvoerders; de route kijkt dat na). */
export async function bewaarFases(admin: Admin, soort: unknown, fases: unknown, gezien?: unknown): Promise<Fase[]> {
  const s = typeof soort === 'string' ? soortInfo(soort) : null
  if (!s) throw new UitvoeringFout('Onbekende soort.')
  const c = controleerFases(fases)
  if (!c.ok) throw new UitvoeringFout(c.fout)
  const ruw = await leesOmTeWijzigen(admin, FASES_SLEUTEL)
  const huidig = await leesFaseInstellingen(admin)
  // De lijst is één geheel: paste een andere zaakvoerder ze aan sinds dit venster openging, dan herlaad je eerst.
  const nu = fasesVan(huidig, s.key)
  if (gezien !== undefined && !zelfde(gezien, nu) && !zelfde(c.fases, nu)) throw new UitvoeringFout('Dit werd intussen aangepast. Herlaad de pagina.', 409)
  const waarde = { ...(ruw && typeof ruw === 'object' && !Array.isArray(ruw) ? ruw as Record<string, unknown> : {}), ...huidig, [s.key]: c.fases }
  const { error } = await admin.from('app_settings').upsert({ key: FASES_SLEUTEL, value: waarde }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return c.fases
}

/** De soort van een Solutions-contract (contractpagina). Leeg mag: dan wordt het gevraagd bij In uitvoering. */
export async function zetContractSoort(admin: Admin, contractId: string, soort: unknown): Promise<void> {
  if (!UUID.test(contractId)) throw new UitvoeringFout('Onbekend contract.', 404)
  if (soort !== null && soort !== '' && !isNgsSoort(soort)) throw new UitvoeringFout('Kies audit, implementatie of anders.')
  const { error } = await admin.from('contracts').update({ ngs_soort: soort || null }).eq('id', contractId)
  if (error) throw new Error(MIST.test(error.message) ? 'De databank is nog niet klaar (migratie ontbreekt).' : error.message)
}

export const isBedrijfOk = isUitvoeringBedrijf
export { BEDRIJF_NAAM }
