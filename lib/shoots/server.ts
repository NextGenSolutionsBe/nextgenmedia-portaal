import 'server-only'
import { controleerTijd } from './tijd'
import { dagBrussel } from '@/lib/personeel/tijd'
import { createHash, randomBytes, randomUUID } from 'crypto'
import { baseUrl, sendEmailMetAfzenderTerugval, EMAIL_FROM, resendKeyFor } from '@/lib/email'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { mailMerkVan, MERK_STIJL } from '@/lib/merk-mail'
import {
  afgeleid, controleerBewaren, isEmail, linkVerlooptOp, nogAanTeVullen, normaliseerPlan, shootMail, shootOntvangers, statusNaVinken, statusVan, teamOpShoot,
  type Shoot, type ShootKort, type ShootStatus,
} from './model'
import { maakShootplanPdf, shootplanBestandsnaam } from './pdf'
import { isScriptId, opnamesUit, type Opnames } from './scripts'
import { adresLinksInHtml, bevestigStand, bouwShootIcs, icsBestandsnaam, magBevestigen, momentSleutel, type BevestigStand } from './agenda'
import { volgnummer } from '@/lib/meetings/uitnodiging'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { agLijstUit } from '@/lib/agenda/lijst-koppeling'
import { samenIds } from '@/lib/samen-wijzigen'
import { agendaPersoonVan } from '@/lib/agenda/personeel-koppeling'
import type { ShootRollen, ShootSamen } from '@/lib/werking/uitvoering'
import { moetVersturen, verstuurStand, type OpenPersoon } from './verstuurd'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { magKlantKoppelen } from '@/lib/bedrijven/afscherming-server'
import { BESTAND_HAPERT, haalBestand, isEchtWeg } from '@/lib/opslag-lezen'

/**
 * Shoot planner, de serverkant (regels in ./model.ts). Een shoot is een rij in
 * shoot_briefings; het team werkt via /api/admin/shoots (module shoots), wie
 * het plan per mail kreeg via een persoonlijke link /shoot/<token> (enkel de
 * SHA-256 in shoot_links). Briefingdocumenten staan in de privébucket shoots.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
export const SHOOT_BUCKET = 'shoots'
const MAX_BESTAND = 25 * 1024 * 1024
export const BRIEFING_TYPES: Record<string, string> = {
  'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/plain': 'txt',
}

export class ShootFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const tokenHash = (t: string) => createHash('sha256').update(`shoot-link:${t}`).digest('hex')
const basis = () => baseUrl().replace(/\/$/, '')
const veiligeNaam = (naam: string) => naam.normalize('NFKD').replace(/[^\w.\-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'briefing'
const UUID = /^[0-9a-f-]{36}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
const isBriefingPad = (v: unknown): v is string => typeof v === 'string' && /^briefing\/[0-9a-f-]{36}\/[\w.\-]{1,120}$/i.test(v)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function naarShoot(r: any, klant: string | null): Shoot {
  const plan = normaliseerPlan({
    titel: r.titel, datum: r.shoot_date, status: r.status, doel: r.doel, locaties: r.locaties, programma: r.programma,
    betrokkenen: r.betrokkenen, paklijst: r.paklijst, shotlist: r.shotlist, praktisch: r.praktisch, briefing: r.briefing, scripts: r.scripts,
  })
  // Een oudere shoot zonder plan: de vrije locatie van toen als enige locatie.
  if (!plan.locaties.length && r.location) plan.locaties.push({ id: 'oud', naam: String(r.location).slice(0, 200), adres: '', contact: '', telefoon: '', notitie: '' })
  return {
    ...plan, id: r.id, client_id: r.client_id, klant,
    start: r.start_time ?? null, einde: r.end_time ?? null, versie: Number(r.versie ?? 1) || 1,
    briefing_pad: r.briefing_pad ?? null, briefing_naam: r.briefing_naam ?? null, briefing_type: r.briefing_type ?? null,
    laatst_verstuurd_op: r.laatst_verstuurd_op ?? null, updated_at: r.updated_at ?? null, bijgewerkt_door: r.bijgewerkt_door ?? null,
    tijd: controleerTijd({ rijden_min: r.tijd_rijden_min ?? null, shoot_min: r.tijd_shoot_min ?? null, nabewerking_min: r.tijd_nabewerking_min ?? null, afspraak: r.afspraak_soort ?? null }),
  }
}

/** `streng`: voor de mail en de pdf. Zonder naam of adres zou de klant een half shootplan krijgen; in een lijst is de naam enkel een label. */
async function klantNamen(admin: Admin, ids: string[], streng = false): Promise<Map<string, { naam: string; email: string | null; contact: string | null }>> {
  const uit = new Map<string, { naam: string; email: string | null; contact: string | null }>()
  const uniek = Array.from(new Set(ids.filter(Boolean)))
  if (!uniek.length) return uit
  const { data, error } = await admin.from('clients').select('id, company_name, email, contact_name').in('id', uniek)
  if (streng) stopBijLeesfout({ error })
  for (const c of data ?? []) uit.set(c.id, { naam: c.company_name ?? 'Klant', email: c.email ?? null, contact: c.contact_name ?? null })
  return uit
}


/** Shoots tussen twee datums (voor de kalender) of vanaf een datum (komende shoots). */
export async function laadShoots(admin: Admin, o: { van: string; tot?: string | null }): Promise<ShootKort[]> {
  let q = admin.from('shoot_briefings').select('*').gte('shoot_date', o.van).order('shoot_date', { ascending: true }).limit(500)
  if (o.tot) q = q.lte('shoot_date', o.tot)
  const { data, error } = await q
  if (error) throw new ShootFout(error.message, 500)
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
  const komend = (data ?? []).filter((r: { shoot_date: string | null }) => r.shoot_date && r.shoot_date >= vandaag).map((r: { id: string }) => r.id)
  const [namen, links] = await Promise.all([
    klantNamen(admin, (data ?? []).map((r: { client_id: string }) => r.client_id)),
    verstuurdPerShoot(admin, komend),
  ])
  return (data ?? []).map((r: { id: string; client_id: string }) => {
    const s = naarShoot(r, namen.get(r.client_id)?.naam ?? null)
    const stand = verstuurStand(s, links.get(s.id) ?? [], vandaag)
    return {
      id: s.id, client_id: s.client_id, klant: s.klant, titel: s.titel, datum: s.datum, status: s.status, start: s.start, einde: s.einde,
      locaties: s.locaties.map((l) => l.naam), punten: s.programma.length, mensen: s.betrokkenen.length, verstuurd: s.laatst_verstuurd_op, tijd: s.tijd,
      nogTeVersturen: moetVersturen(stand) ? stand.open.length : 0,
    }
  }).sort((a: ShootKort, b: ShootKort) => `${a.datum}${a.start ?? '99'}`.localeCompare(`${b.datum}${b.start ?? '99'}`))
}

/** Naar wie elk van deze shoots al verstuurd werd (e-mailadressen uit shoot_links). Lukt het niet: een fout, nooit "nog niet verstuurd". */
async function verstuurdPerShoot(admin: Admin, ids: string[]): Promise<Map<string, string[]>> {
  const uit = new Map<string, string[]>()
  if (!ids.length) return uit
  for (const l of await lijstOfFout<{ shoot_id: string; email: string | null }>(admin.from('shoot_links').select('shoot_id, email').in('shoot_id', ids).limit(2000))) {
    if (!l.email) continue
    const lijst = uit.get(l.shoot_id)
    if (lijst) lijst.push(l.email); else uit.set(l.shoot_id, [l.email])
  }
  return uit
}

/**
 * Komende geplande shoots waarvan het shootplan nog niet naar iedereen bij
 * "Wie is erbij" ging (8 dec 2026), voor Op te volgen en het belletje. Enkel
 * lezen; versturen blijft altijd een klik in de Shoot planner.
 */
export async function shootsNietVerstuurd(admin: Admin, vandaag: string): Promise<{
  id: string; client_id: string; klant: string | null; titel: string | null; datum: string; aangemaakt: string; soort: 'niemand' | 'deels'; open: OpenPersoon[]
}[]> {
  const { data, error } = await admin.from('shoot_briefings').select('id, titel, client_id, shoot_date, status, betrokkenen, created_at')
    .gte('shoot_date', vandaag).or('status.eq.gepland,status.is.null').order('shoot_date', { ascending: true }).limit(100)
  stopBijLeesfout({ error })
  if (!data?.length) return []
  const rijen = data as { id: string; titel: string | null; client_id: string; shoot_date: string; status: string | null; betrokkenen: unknown; created_at: string }[]
  const [links, namen] = await Promise.all([verstuurdPerShoot(admin, rijen.map((r) => r.id)), klantNamen(admin, rijen.map((r) => r.client_id))])
  const uit: Awaited<ReturnType<typeof shootsNietVerstuurd>> = []
  for (const r of rijen) {
    const stand = verstuurStand({ status: r.status, datum: r.shoot_date, betrokkenen: Array.isArray(r.betrokkenen) ? r.betrokkenen as { naam?: string; email?: string }[] : [] }, links.get(r.id) ?? [], vandaag)
    if (!moetVersturen(stand)) continue
    uit.push({ id: r.id, client_id: r.client_id, klant: namen.get(r.client_id)?.naam ?? null, titel: r.titel, datum: r.shoot_date, aangemaakt: r.created_at, soort: stand.soort, open: stand.open })
  }
  return uit
}

export async function laadShoot(admin: Admin, id: string): Promise<Shoot & { klantEmail: string | null; klantContact: string | null }> {
  if (!isUuid(id)) throw new ShootFout('Ongeldige shoot.', 400)
  const { data, error } = await admin.from('shoot_briefings').select('*').eq('id', id).maybeSingle()
  if (error) throw new ShootFout(error.message, 500)
  if (!data) throw new ShootFout('Deze shoot bestaat niet meer.', 404)
  const [namen, opnames] = await Promise.all([klantNamen(admin, [data.client_id], true), laadOpnames(admin, id)])
  const k = namen.get(data.client_id)
  return { ...naarShoot(data, k?.naam ?? null), opnames, klantEmail: k?.email ?? null, klantContact: k?.contact ?? null }
}

/** Welke scripts van een shoot opgenomen zijn. Vóór de migratie (geen tabel): niets. */
export async function laadOpnames(admin: Admin, shootId: string): Promise<Opnames> {
  return opnamesUit(await lijstOfFout(admin.from('shoot_script_opnames').select('script_id, opgenomen_op, opgenomen_door').eq('shoot_id', shootId)))
}

/**
 * Een script afvinken als opgenomen, of terug open. Staat los van het plan
 * (geen nieuwe versie), zodat een vinkje op de set nooit botst met iemand die
 * het plan bewaart. Enkel voor een script dat bewaard is. De eerste keer
 * afvinken telt (wanneer en door wie). Nooit een mail. Is het vinkje bewaard maar
 * de lijst daarna niet te lezen: undefined, en het scherm houdt wat het toont.
 */
export async function vinkScript(admin: Admin, id: unknown, scriptId: unknown, opgenomen: boolean, door: string): Promise<Opnames | undefined> {
  if (!isUuid(id)) throw new ShootFout('Ongeldige shoot.')
  if (!isScriptId(scriptId)) throw new ShootFout('Ongeldig script.')
  const { data, error: leesFout } = await admin.from('shoot_briefings').select('id, scripts').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new ShootFout('Deze shoot bestaat niet meer.', 404)
  const bestaat = normaliseerPlan({ scripts: data.scripts }).scripts.some((x) => x.id === scriptId)
  if (!bestaat) throw new ShootFout('Bewaar eerst de shoot, dan kan je dit script afvinken.', 409)
  if (opgenomen) {
    const { error } = await admin.from('shoot_script_opnames')
      .upsert({ shoot_id: id, script_id: scriptId, opgenomen_op: new Date().toISOString(), opgenomen_door: door.slice(0, 120) || null }, { onConflict: 'shoot_id,script_id', ignoreDuplicates: true })
    if (error) throw new ShootFout(/shoot_script_opnames/.test(error.message ?? '') ? 'Afvinken lukt nog niet (de databank wordt bijgewerkt).' : error.message, 500)
  } else {
    const { error } = await admin.from('shoot_script_opnames').delete().eq('shoot_id', id).eq('script_id', scriptId)
    if (error) throw new ShootFout(error.message, 500)
  }
  return laadOpnames(admin, id).catch(() => undefined)
}

/** Kolommen die er pas na de migratie zijn: ontbreekt er één, dan laten we die weg en proberen opnieuw. */
async function veerkrachtig<T>(rij: Record<string, unknown>, doe: (r: Record<string, unknown>) => Promise<{ data: T; error: { message?: string; code?: string } | null }>): Promise<{ data: T; error: { message?: string } | null }> {
  const r = { ...rij }
  for (let i = 0; i < 20; i++) {
    const res = await doe(r)
    const m = res.error ? /column "?([a-z_]+)"? (?:of relation "?[a-z_]+"? )?does not exist|Could not find the '([a-z_]+)' column/i.exec(res.error.message ?? '') : null
    const kolom = m?.[1] ?? m?.[2]
    if (!res.error || !kolom || !(kolom in r)) return res
    delete r[kolom]
  }
  return doe(r)
}

/** Nieuwe shoot of aanpassen. Met `versie` erbij: enkel als niemand anders intussen bewaarde. */
export async function bewaarShoot(admin: Admin, id: string | null, b: Record<string, unknown>, door: { userId: string; email: string | null }): Promise<{ id: string; versie: number }> {
  const plan = normaliseerPlan(b.plan ?? b)
  const clientId = isUuid(b.client_id) ? b.client_id : null
  const fout = controleerBewaren(plan, clientId)
  if (fout) throw new ShootFout(fout)
  const { data: klant, error: klantFout } = await admin.from('clients').select('id').eq('id', clientId).maybeSingle()
  nietTeLezen(klantFout)
  if (!klant) throw new ShootFout('Deze klant bestaat niet (meer).')
  // Wie aan één bedrijf vastzit, hangt een shoot niet aan een klant van het andere bedrijf (ook niet door de klant te wijzigen).
  if (!(await magKlantKoppelen(door.userId, clientId))) {
    const nu = id && isUuid(id) ? rijOfFout(await admin.from('shoot_briefings').select('client_id').eq('id', id).maybeSingle()) as { client_id: string | null } | null : null
    if (!nu || nu.client_id !== clientId?.toLowerCase()) throw new ShootFout('Deze klant hoort bij het andere bedrijf.', 403)
  }
  const a = afgeleid(plan)
  const rij: Record<string, unknown> = {
    client_id: clientId, shoot_date: plan.datum, start_time: a.start_time, end_time: a.end_time, location: a.location, briefing: plan.briefing || null,
    titel: plan.titel || null, status: plan.status, doel: plan.doel || null, locaties: plan.locaties, programma: plan.programma, betrokkenen: plan.betrokkenen,
    paklijst: plan.paklijst, shotlist: plan.shotlist, praktisch: plan.praktisch || null, scripts: plan.scripts, bijgewerkt_door: door.email, updated_at: new Date().toISOString(),
  }
  // Fase 6: tijd per onderdeel en soort afspraak (vóór de migratie vallen die kolommen weg, zie veerkrachtig).
  if (b.tijd && typeof b.tijd === 'object') {
    const t = controleerTijd(b.tijd)
    Object.assign(rij, { tijd_rijden_min: t.rijden_min, tijd_shoot_min: t.shoot_min, tijd_nabewerking_min: t.nabewerking_min, afspraak_soort: t.afspraak })
  }
  // De lijst in de agenda (3 dec 2026), gekozen bij het plannen vanuit de agenda. Een lijst die niet (meer) bestaat: geen lijst.
  if (b.ag_lijst_id !== undefined) { const l = await agLijstUit(admin, b.ag_lijst_id); if (l.ok) rij.ag_lijst_id = l.id }
  if (b.briefing_pad === null) Object.assign(rij, { briefing_pad: null, briefing_naam: null, briefing_type: null })
  else if (isBriefingPad(b.briefing_pad)) {
    Object.assign(rij, { briefing_pad: b.briefing_pad, briefing_naam: String(b.briefing_naam ?? '').slice(0, 200) || b.briefing_pad.split('/').pop(), briefing_type: typeof b.briefing_type === 'string' ? b.briefing_type.slice(0, 120) : null })
  }

  if (!id) {
    const { data, error } = await veerkrachtig(rij, (r) => admin.from('shoot_briefings').insert({ ...r, versie: 1, created_by: door.userId }).select('id').single())
    if (error || !data) throw new ShootFout(error?.message ?? 'Bewaren mislukt', 500)
    return { id: (data as { id: string }).id, versie: 1 }
  }
  if (!isUuid(id)) throw new ShootFout('Ongeldige shoot.')
  const huidig = await admin.from('shoot_briefings').select('id, versie, briefing_pad').eq('id', id).maybeSingle()
  nietTeLezen(huidig.error)
  if (!huidig.data) throw new ShootFout('Deze shoot bestaat niet meer.', 404)
  const oudeVersie = Number(huidig.data.versie ?? 1) || 1
  if (typeof b.versie === 'number' && b.versie !== oudeVersie) throw new ShootFout('Iemand anders paste deze shoot net aan. Herlaad de pagina om de laatste versie te zien.', 409)
  const { data, error } = await veerkrachtig({ ...rij, versie: oudeVersie + 1 }, (r) => {
    let q = admin.from('shoot_briefings').update(r).eq('id', id)
    if ('versie' in r) q = q.eq('versie', oudeVersie)
    return q.select('id')
  })
  if (error) throw new ShootFout(error.message ?? 'Bewaren mislukt', 500)
  if (!(data as unknown[] | null)?.length) throw new ShootFout('Iemand anders paste deze shoot net aan. Herlaad de pagina om de laatste versie te zien.', 409)
  // Een vervangen of weggehaald briefingdocument mag uit de opslag.
  const oudPad = huidig.data.briefing_pad as string | null
  if (oudPad && 'briefing_pad' in rij && rij.briefing_pad !== oudPad) await admin.storage.from(SHOOT_BUCKET).remove([oudPad]).catch(() => null)
  return { id, versie: oudeVersie + 1 }
}

// ── Vanuit de agenda (3 dec 2026): afvinken en wie erbij is ─────────────────
// Elke wijziging is een nieuwe versie, zodat wie de shoot in de planner open
// heeft bij bewaren hoort dat er intussen iets veranderde (niets overschreven).

async function zetVersie(admin: Admin, id: string, oud: number, rij: Record<string, unknown>): Promise<void> {
  const { data, error } = await veerkrachtig({ ...rij, versie: oud + 1, updated_at: new Date().toISOString() }, (r) => {
    let q = admin.from('shoot_briefings').update(r).eq('id', id)
    if ('versie' in r) q = q.eq('versie', oud)
    return q.select('id')
  })
  if (error) throw new ShootFout(error.message ?? 'Bewaren mislukt', 500)
  if (!(data as unknown[] | null)?.length) throw new ShootFout('Iemand anders paste deze shoot net aan. Probeer opnieuw.', 409)
}

/** Shoot afvinken of terug openzetten. Geeft de status van daarvoor terug (voor Ongedaan maken). */
export async function vinkShootAf(admin: Admin, id: unknown, klaar: boolean, terug: unknown, door: string): Promise<{ vorige: ShootStatus }> {
  if (!isUuid(id)) throw new ShootFout('Ongeldige shoot.')
  const { data, error: leesFout } = await admin.from('shoot_briefings').select('id, status, versie').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new ShootFout('Deze shoot bestaat niet meer.', 404)
  const vorige = statusVan(data.status)
  if (vorige === 'geannuleerd') throw new ShootFout('Deze shoot is geannuleerd.', 409)
  const status = statusNaVinken(klaar, terug)
  if (status === vorige) return { vorige }
  await zetVersie(admin, id, Number(data.versie ?? 1) || 1, {
    status, afgerond_op: klaar ? new Date().toISOString() : null, afgerond_door: klaar ? door.slice(0, 120) : null, bijgewerkt_door: door.slice(0, 200),
  })
  return { vorige }
}

/**
 * Wie erbij is, zoals gekozen in de agenda (personen uit de agenda). Enkel
 * teamleden komen erbij of gaan eraf; de klant en andere contacten blijven.
 * Naam, functie en telefoon uit Personeel als die er zijn. Nooit een mail.
 * `gezien` = wie het venster toonde: wie een collega intussen toevoegde of weghaalde, blijft zo.
 */
export async function zetShootTeam(admin: Admin, id: unknown, personen: unknown, door: string, gezien?: unknown): Promise<{ zonderAdres: string[] }> {
  if (!isUuid(id)) throw new ShootFout('Ongeldige shoot.')
  let ids = Array.isArray(personen) ? [...new Set(personen.filter(isUuid))] : []
  if (ids.length > 30) throw new ShootFout('Hoogstens 30 mensen.')
  const [s, a, p] = await Promise.all([
    admin.from('shoot_briefings').select('id, status, versie, betrokkenen, wie_gekozen_op, created_by').eq('id', id).maybeSingle(),
    admin.from('ag_personen').select('id, naam, email, user_id'),
    admin.from('personeel').select('voornaam, achternaam, email, telefoon, functie'),
  ])
  // Zonder de mensen uit de agenda valt elke keuze weg: dan liever niets bewaren.
  stopBijLeesfout(s, a, p)
  const shoot = s.data, ag = a.data, pers = p.data
  if (!shoot) throw new ShootFout('Deze shoot bestaat niet meer.', 404)
  const agenda = (ag ?? []) as { id: string; naam: string | null; email: string | null; user_id: string | null }[]
  const huidig = normaliseerPlan({ betrokkenen: shoot.betrokkenen }).betrokkenen
  if (Array.isArray(gezien)) {
    const toonde = gezien.filter(isUuid)
    const erop = new Set(huidig.map((b) => String(b.email ?? '').trim().toLowerCase()).filter(Boolean))
    // Koos nog niemand in de agenda wie erbij is, dan toont het venster ook de maker (shootAlsItem): die telt dan mee.
    const maker = shoot.wie_gekozen_op ? null : shoot.created_by
    const nu = agenda.filter((p) => erop.has(String(p.email ?? '').trim().toLowerCase()) || (!!maker && p.user_id === maker)).map((p) => p.id)
    ids = samenIds(nu, toonde, ids)
  }
  const team = new Set(agenda.map((p) => String(p.email ?? '').trim().toLowerCase()).filter(isEmail))
  const perAdres = new Map(((pers ?? []) as { voornaam: string | null; achternaam: string | null; email: string | null; telefoon: string | null; functie: string | null }[])
    .filter((p) => isEmail(p.email)).map((p) => [String(p.email).trim().toLowerCase(), p]))
  const zonderAdres: string[] = []
  const gekozen = ids.flatMap((pid) => {
    const p = agenda.find((x) => x.id === pid)
    if (!p) return []
    const email = String(p.email ?? '').trim().toLowerCase()
    if (!isEmail(email)) { zonderAdres.push(p.naam ?? 'Iemand'); return [] }
    const r = perAdres.get(email)
    const naam = (r ? [r.voornaam, r.achternaam].filter(Boolean).join(' ').trim() : '') || (p.naam ?? '').trim() || email
    return [{ naam: naam.slice(0, 120), rol: (r?.functie ?? '').slice(0, 120), email, telefoon: (r?.telefoon ?? '').slice(0, 40) }]
  })
  await zetVersie(admin, id, Number(shoot.versie ?? 1) || 1, {
    betrokkenen: teamOpShoot(huidig, gekozen, team), wie_gekozen_op: new Date().toISOString(), bijgewerkt_door: door.slice(0, 200),
  })
  return { zonderAdres }
}

/** De lijst in de agenda kiezen of weghalen (3 dec 2026): de shoot krijgt de kleur van die lijst. Nooit een mail. */
export async function zetShootLijst(admin: Admin, id: unknown, lijst: unknown, door: string): Promise<void> {
  if (!isUuid(id)) throw new ShootFout('Ongeldige shoot.')
  const l = await agLijstUit(admin, lijst)
  if (!l.ok) throw new ShootFout(l.fout)
  const { data, error: leesFout } = await admin.from('shoot_briefings').select('id, versie').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new ShootFout('Deze shoot bestaat niet meer.', 404)
  await zetVersie(admin, id, Number(data.versie ?? 1) || 1, { ag_lijst_id: l.id, bijgewerkt_door: door.slice(0, 200) })
}

export async function verwijderShoot(admin: Admin, id: string): Promise<void> {
  if (!isUuid(id)) throw new ShootFout('Ongeldige shoot.')
  const oud = rijOfFout<{ briefing_pad: string | null } | null>(await admin.from('shoot_briefings').select('briefing_pad').eq('id', id).maybeSingle())
  const { error } = await admin.from('shoot_briefings').delete().eq('id', id)
  if (error) throw new ShootFout(error.message, 500)
  if (oud?.briefing_pad) await admin.storage.from(SHOOT_BUCKET).remove([oud.briefing_pad]).catch(() => null)
}

// ── Briefingdocument ────────────────────────────────────────────────────────

export async function uploadLink(admin: Admin, naam: string, grootte: number, type: string): Promise<{ pad: string; token: string; bucket: string }> {
  if (!BRIEFING_TYPES[type]) throw new ShootFout('Enkel een pdf, foto (jpg, png, webp), Word-document (.docx) of tekstbestand.')
  if (!Number.isFinite(grootte) || grootte <= 0 || grootte > MAX_BESTAND) throw new ShootFout('Het bestand mag maximaal 25 MB zijn.')
  const pad = `briefing/${randomUUID()}/${veiligeNaam(naam)}`
  const { data, error } = await admin.storage.from(SHOOT_BUCKET).createSignedUploadUrl(pad)
  if (error || !data?.token) throw new ShootFout(error?.message ?? 'Uploadlink maken mislukt', 500)
  return { pad, token: data.token as string, bucket: SHOOT_BUCKET }
}

export async function bekijkLink(admin: Admin, pad: string): Promise<string> {
  if (!isBriefingPad(pad)) throw new ShootFout('Ongeldig bestand.')
  const { data, error } = await admin.storage.from(SHOOT_BUCKET).createSignedUrl(pad, 300)
  if (error && !isEchtWeg(error)) throw new ShootFout(BESTAND_HAPERT, 503)
  if (error || !data?.signedUrl) throw new ShootFout('Bestand niet gevonden.', 404)
  return data.signedUrl as string
}

/** Het document als base64 voor de AI (enkel pdf en foto's; Word en tekst leest de browser zelf). */
export async function leesBriefing(admin: Admin, pad: string): Promise<{ base64: string; mime: string } | null> {
  if (!isBriefingPad(pad)) throw new ShootFout('Ongeldig bestand.')
  const data = await haalBestand(admin.storage.from(SHOOT_BUCKET).download(pad))
  if (!data) throw new ShootFout('Het briefingdocument werd niet gevonden. Laad het opnieuw op.', 404)
  const mime = String(data.type || '')
  const ext = pad.split('.').pop()?.toLowerCase()
  const echt = mime && mime !== 'application/octet-stream' ? mime : ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : /jpe?g/.test(ext ?? '') ? 'image/jpeg' : mime
  if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(echt)) return null
  const buf = Buffer.from(await data.arrayBuffer())
  if (buf.length > MAX_BESTAND) throw new ShootFout('Het document is te groot om te lezen.')
  return { base64: buf.toString('base64'), mime: echt }
}

type DossierAdres = { email: string | null; auth_user_id?: string | null; clickup_user_id?: number | null }

/**
 * Het e-mailadres van een teamlid: dat uit Personeel, anders dat van die persoon in de agenda. Zonder adres staat de shoot
 * niet in zijn of haar agenda, kan een klant er een meeting over boeken en krijgt die persoon het shootplan niet.
 */
async function teamAdressen(admin: Admin): Promise<(p: DossierAdres) => string> {
  const agenda = await lijstOfFout<{ user_id: string | null; clickup_id: number | null; email: string | null }>(admin.from('ag_personen').select('user_id, clickup_id, email'))
  return (p) => {
    const e = isEmail(p.email) ? p.email : agendaPersoonVan(p, agenda)?.email
    return isEmail(e) ? String(e).trim().toLowerCase() : ''
  }
}

/**
 * Het vaste team om snel bij "Wie is erbij" te zetten: wie in Personeel als
 * teamlid of expert in de klantapp staat (actief). Niet heel
 * Personeel: dat is enkel voor hoofdbeheerders. Anderen typ je zelf.
 */
export async function teamLijst(admin: Admin): Promise<{ naam: string; rol: string; email: string; telefoon: string }[]> {
  const [team, adres] = await Promise.all([
    admin.from('personeel').select('voornaam, achternaam, email, telefoon, functie, actief, einddatum, meeting_zichtbaar, expert_zichtbaar, auth_user_id, clickup_user_id').order('voornaam'),
    teamAdressen(admin),
  ])
  stopBijLeesfout(team)
  const vandaag = dagBrussel(new Date())
  return (team.data ?? [])
    .filter((p: { actief: boolean | null; einddatum: string | null; email: string | null; meeting_zichtbaar: boolean | null; expert_zichtbaar: boolean | null }) =>
      (p.meeting_zichtbaar === true || p.expert_zichtbaar === true) && p.actief !== false && (!p.einddatum || p.einddatum >= vandaag))
    .map((p: DossierAdres & { voornaam: string | null; achternaam: string | null; telefoon: string | null; functie: string | null }) => ({
      naam: [p.voornaam, p.achternaam].filter(Boolean).join(' ').trim() || (p.email ?? ''), rol: p.functie ?? '', email: adres(p), telefoon: p.telefoon ?? '',
    }))
    .filter((t: { naam: string }) => t.naam)
}

/**
 * Wie de app bij een nieuwe shoot voorstelt (werking versie 3, fase 6b): de
 * rollen en de regels "shoot samen met … tot …" uit Instellingen → Werking, en
 * per voornaam de gegevens uit Personeel (naam, functie, e-mail, telefoon).
 * Het scherm kiest met `shootPloeg` wie er op de dag van de shoot bij hoort.
 */
export async function ploegInfo(admin: Admin): Promise<{
  rollen: ShootRollen; shoot_samen: ShootSamen[]
  personen: Record<string, { naam: string; rol: string; email: string; telefoon: string }>
}> {
  const [inst, team, adres] = await Promise.all([
    leesInstellingen(),
    admin.from('personeel').select('voornaam, achternaam, email, telefoon, functie, actief, einddatum, auth_user_id, clickup_user_id').order('voornaam'),
    teamAdressen(admin),
  ])
  stopBijLeesfout(team)
  const w = inst.werking
  const rollen = { uitvoerder: w.planning.uitvoering, mediaVerantwoordelijke: w.domeinen.media }
  const namen = new Set([rollen.uitvoerder, rollen.mediaVerantwoordelijke, ...w.uitvoering.shoot_samen.flatMap((r) => [r.wie, r.met])].filter((x): x is string => !!x))
  const vandaag = dagBrussel(new Date())
  const actief = ((team.data ?? []) as (DossierAdres & { voornaam: string | null; achternaam: string | null; telefoon: string | null; functie: string | null; actief: boolean | null; einddatum: string | null })[])
    .filter((p) => p.actief !== false && (!p.einddatum || p.einddatum >= vandaag))
  const personen: Record<string, { naam: string; rol: string; email: string; telefoon: string }> = {}
  for (const n of namen) {
    const v = n.trim().split(/\s+/)[0].toLowerCase()
    const treffers = actief.filter((p) => (p.voornaam ?? '').trim().toLowerCase() === v)
    const p = treffers.length === 1 ? treffers[0] : null
    personen[n] = p
      ? { naam: [p.voornaam, p.achternaam].filter(Boolean).join(' ').trim(), rol: p.functie ?? '', email: adres(p), telefoon: p.telefoon ?? '' }
      : { naam: n, rol: '', email: '', telefoon: '' }
  }
  return { rollen, shoot_samen: w.uitvoering.shoot_samen, personen }
}

// ── Persoonlijke link en mail ───────────────────────────────────────────────

export async function maakLink(admin: Admin, s: Pick<Shoot, 'id' | 'datum'>, email: string | null, naam: string | null, door: string | null): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const { error } = await admin.from('shoot_links').insert({ shoot_id: s.id, token_hash: tokenHash(token), email, naam, verloopt_op: linkVerlooptOp(s.datum, new Date()), created_by: door })
  if (error) throw new ShootFout(error.message, 500)
  return `${basis()}/shoot/${token}`
}

const ontbreektKolom = (e: { message?: string; code?: string } | null | undefined) =>
  !!e && (e.code === '42703' || e.code === 'PGRST204' || /column .* does not exist|Could not find the '.*' column/i.test(e.message ?? ''))

export type LinkInfo = { linkId: string; email: string | null; naam: string | null; bevestigd_op: string | null; bevestigd_moment: string | null; shoot: Shoot }

/**
 * De shoot achter een link, of null (onbekend of verlopen). Schoof de shoot op, dan schuift het einde van de link mee: tot
 * twee weken na de datum van nu. Werkt ook vóór de migratie (zonder de kolommen van bevestigen).
 */
export async function vindLink(admin: Admin, token: string): Promise<LinkInfo | null> {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) return null
  const hash = tokenHash(token)
  let res = await admin.from('shoot_links').select('id, shoot_id, email, naam, verloopt_op, bevestigd_op, bevestigd_moment').eq('token_hash', hash).maybeSingle()
  if (ontbreektKolom(res.error)) res = await admin.from('shoot_links').select('id, shoot_id, email, naam, verloopt_op').eq('token_hash', hash).maybeSingle()
  const l = rijOfFout<{ id: string; shoot_id: string; email: string | null; naam: string | null; verloopt_op: string; bevestigd_op?: string | null; bevestigd_moment?: string | null } | null>(res)
  if (!l) return null
  try {
    const s = await laadShoot(admin, l.shoot_id)
    if (new Date(l.verloopt_op).getTime() < Date.now() && !(s.datum && new Date(linkVerlooptOp(s.datum, new Date(0))).getTime() >= Date.now())) return null
    return { linkId: l.id, email: l.email ?? null, naam: l.naam ?? null, bevestigd_op: l.bevestigd_op ?? null, bevestigd_moment: l.bevestigd_moment ?? null, shoot: s }
  } catch (e) { if (e instanceof ShootFout && e.status < 500) return null; throw e }
}

export async function markeerGeopend(admin: Admin, linkId: string): Promise<void> {
  await admin.from('shoot_links').update({ geopend_op: new Date().toISOString() }).eq('id', linkId).is('geopend_op', null)
}

/**
 * Wie het plan kreeg bevestigt de shoot (2 dec 2026). Eén keer per link: een
 * tweede klik verandert niets en geeft het eerste moment terug. We bewaren
 * ook datum en uur zoals ze toen waren, zodat het team ziet als de shoot
 * daarna verschoof. Nooit een mail; het team ziet het in het belletje.
 */
export async function bevestigShoot(admin: Admin, token: string, vandaag: string): Promise<{ bevestigd_op: string; al: boolean }> {
  const l = await vindLink(admin, token)
  if (!l) throw new ShootFout('Deze link werkt niet meer.', 404)
  if (l.bevestigd_op) return { bevestigd_op: l.bevestigd_op, al: true }
  if (!magBevestigen(l.shoot, vandaag)) throw new ShootFout(l.shoot.status === 'geannuleerd' ? 'Deze shoot is geannuleerd.' : 'Deze shoot kan je niet meer bevestigen.', 409)
  const op = new Date().toISOString()
  const { data, error } = await admin.from('shoot_links').update({ bevestigd_op: op, bevestigd_moment: momentSleutel(l.shoot) })
    .eq('id', l.linkId).is('bevestigd_op', null).select('bevestigd_op')
  if (ontbreektKolom(error)) throw new ShootFout('Bevestigen lukt nog niet. Probeer het later opnieuw.', 503)
  if (error) throw new ShootFout(error.message ?? 'Bevestigen mislukt', 500)
  if (!(data as unknown[] | null)?.length) {
    // Intussen al bevestigd (twee klikken tegelijk): het eerste moment telt.
    const { data: nu } = await admin.from('shoot_links').select('bevestigd_op').eq('id', l.linkId).maybeSingle()
    return { bevestigd_op: nu?.bevestigd_op ?? op, al: true }
  }
  return { bevestigd_op: op, al: false }
}

export type Verzonden = { email: string | null; naam: string | null; op: string; geopend_op: string | null; bevestigd_op: string | null; bevestiging: BevestigStand }

/**
 * Wie het plan kreeg, wie het opende en wie bevestigde (voor het scherm). Per adres de laatste mail.
 * Niet te lezen is een fout: anders zegt het scherm "nog naar niemand verstuurd" en krijgt iedereen het nog eens.
 */
export async function verzondenAan(admin: Admin, id: string, s?: Pick<Shoot, 'datum' | 'start' | 'einde'>): Promise<Verzonden[]> {
  let res = await admin.from('shoot_links').select('email, naam, created_at, geopend_op, bevestigd_op, bevestigd_moment').eq('shoot_id', id).order('created_at', { ascending: false }).limit(100)
  if (ontbreektKolom(res.error)) res = await admin.from('shoot_links').select('email, naam, created_at, geopend_op').eq('shoot_id', id).order('created_at', { ascending: false }).limit(100)
  stopBijLeesfout(res)
  const uit: Verzonden[] = []
  for (const r of res.data ?? []) {
    const stand: BevestigStand = s ? bevestigStand(r, s) : r.bevestigd_op ? 'bevestigd' : 'open'
    const al = uit.find((x) => x.email === r.email)
    if (al) {
      if (!al.geopend_op && r.geopend_op) al.geopend_op = r.geopend_op
      // Een oudere link die bevestigd werd telt ook (de nieuwste mail kan nog openstaan).
      if (!al.bevestigd_op && r.bevestigd_op) { al.bevestigd_op = r.bevestigd_op; al.bevestiging = stand }
      continue
    }
    uit.push({ email: r.email, naam: r.naam, op: r.created_at, geopend_op: r.geopend_op, bevestigd_op: r.bevestigd_op ?? null, bevestiging: stand })
  }
  return uit
}

/** Voor de MailComposer: wie kan de mail krijgen en een voorstel van tekst. */
export async function mailVoorbereiden(admin: Admin, id: string) {
  const s = await laadShoot(admin, id)
  const m = shootMail(s)
  return { ontvangers: shootOntvangers(s.betrokkenen, { email: s.klantEmail, naam: s.klantContact || s.klant }), voorstel: m, nog: nogAanTeVullen(s), klant: s.klant }
}

/**
 * Eén mail naar één ontvanger (de MailComposer stuurt per persoon, na
 * voorbeeld en bevestiging; nooit automatisch). De knop opent een eigen link
 * naar het shootplan (daar bevestigt de ontvanger), de pdf en de afspraak voor
 * de agenda (.ics, met dezelfde link) gaan als bijlage mee. Het E-mail Center
 * bewaart de mail zonder de link.
 */
export async function verstuurMail(admin: Admin, id: string, b: Record<string, unknown>, door: { userId: string; email: string | null }): Promise<{ id: string | null; verstuurd_op: string; al_verstuurd?: boolean }> {
  const s = await laadShoot(admin, id)
  const aan = String(b.to_email ?? '').trim().toLowerCase()
  if (!isEmail(aan)) throw new ShootFout('Vul één geldig e-mailadres in.')
  const onderwerp = String(b.subject ?? '').trim().slice(0, 200)
  const tekst = String(b.body ?? '').slice(0, 20000)
  if (!onderwerp) throw new ShootFout('Het onderwerp is verplicht.')
  const sleutel = typeof b.verzend_sleutel === 'string' && /^[0-9a-zA-Z:._-]{8,120}$/.test(b.verzend_sleutel) ? b.verzend_sleutel : null
  let logId: string | null = null
  if (sleutel) {
    const al = rijOfFout<{ id: string; status: string; created_at: string } | null>(await admin.from('email_messages').select('id, status, created_at').eq('verzend_sleutel', sleutel).maybeSingle())
    if (al?.status === 'sent') return { id: al.id, verstuurd_op: al.created_at, al_verstuurd: true }
    logId = al?.id ?? null // een poging die mislukte: dezelfde regel in het E-mail Center
  }
  const naam = typeof b.naam === 'string' ? b.naam.trim().slice(0, 120) || null : null
  const merk = mailMerkVan(b.merk)
  const van = merk === 'nextgenmedia' ? EMAIL_FROM : MERK_STIJL[merk].van
  const knop = String(b.cta_text ?? '').trim().slice(0, 60) || 'Shootplan bekijken'
  const url = await maakLink(admin, s, aan, naam, door.email)
  await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
  // Adressen in de tekst worden een link naar de kaart.
  const adressen = s.locaties.map((l) => l.adres).filter(Boolean)
  const handtekening = handtekeningVoor(door.email, merk)
  const html = adresLinksInHtml(buildEmailHtml({ bodyText: tekst, ctaText: knop, ctaLink: url, merk, handtekening }), adressen)
  const text = buildEmailText({ bodyText: tekst, ctaText: knop, ctaLink: url, merk, handtekening })
  const htmlLog = adresLinksInHtml(buildEmailHtml({ bodyText: tekst, ctaText: knop, ctaLink: `${basis()}/shoot/(persoonlijke link)`, merk, handtekening }), adressen)
  const bijlagen: { filename: string; content: string; contentType: string }[] = []
  if (b.bijlage !== false) {
    try { bijlagen.push({ filename: shootplanBestandsnaam(s), content: Buffer.from(await maakShootplanPdf(s)).toString('base64'), contentType: 'application/pdf' }) } catch { /* zonder pdf */ }
  }
  // De shoot als afspraak in de agenda van de ontvanger, met de persoonlijke link in de omschrijving.
  const ics = bouwShootIcs(s, { methode: 'REQUEST', link: url, genodigde: { naam, email: aan }, volgnummer: volgnummer() })
  if (ics) bijlagen.push({ filename: icsBestandsnaam(s), content: Buffer.from(ics, 'utf8').toString('base64'), contentType: `text/calendar; charset=utf-8; method=${s.status === 'geannuleerd' ? 'CANCEL' : 'REQUEST'}` })
  const t = () => new Date().toISOString()
  try {
    const log = {
      to_email: aan, to_client_id: s.client_id, subject: onderwerp, body: tekst, html: htmlLog, from_email: van, kind: 'shoot', audience: 'extern',
      related_id: id, verzend_sleutel: sleutel, status: 'bezig', sent_by: door.userId, sent_by_email: door.email, updated_at: t(),
    }
    if (logId) await admin.from('email_messages').update({ ...log, error: null }).eq('id', logId)
    else logId = (await admin.from('email_messages').insert(log).select('id').single()).data?.id ?? null
  } catch { /* logboek mag het versturen niet tegenhouden */ }
  const res = await sendEmailMetAfzenderTerugval({
    to: aan, subject: onderwerp, text, html, from: merk === 'nextgenmedia' ? null : van, apiKey: resendKeyFor(merk),
    idempotencyKey: sleutel ? `shoot-${id}-${sleutel}` : null, ...(bijlagen.length ? { attachments: bijlagen } : {}),
  })
  if (logId) await admin.from('email_messages').update({ status: res.ok ? 'sent' : 'error', error: res.ok ? null : res.error ?? 'Onbekende fout', provider_id: res.id ?? null, updated_at: t() }).eq('id', logId)
  if (!res.ok) {
    // De link van een mail die niet vertrok telt anders als "verstuurd". Bij een onduidelijke afloop
    // (time-out, storing) blijft hij staan: misschien kreeg de ontvanger de mail toch.
    if (!res.onzeker) await admin.from('shoot_links').delete().eq('token_hash', tokenHash(url.slice(url.lastIndexOf('/') + 1))).then(() => null, () => null)
    throw new ShootFout(res.error || 'Verzenden mislukt')
  }
  const op = t()
  await admin.from('shoot_briefings').update({ laatst_verstuurd_op: op }).eq('id', id).then(() => null, () => null)
  return { id: logId, verstuurd_op: op }
}

