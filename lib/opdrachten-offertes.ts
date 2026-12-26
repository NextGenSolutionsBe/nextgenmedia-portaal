import 'server-only'
import { bedrijfVan, kolomVan, projectVerantwoordelijke, raadDiensten, statusVoorKolom, ontbreektVoorFase } from '@/lib/opdrachten-kanban'
import { voegNotitieToe } from '@/lib/opdrachten-notities'
import { magAutomatischNaar, vandaagISO, type OpdrachtStatus } from '@/lib/opdrachten'
import { contractTaak, moetNaarOfferte, taakVoorWie, werkdagenLater } from '@/lib/opdrachten-offerte-model'
import { zelfdeKlant } from '@/lib/opdrachten-dubbel'
import { VERWIJZINGEN, zoekKaartVoorDocument } from '@/lib/opdrachten-dubbel-server'
import { leadTaakOpties, maakOpdrachtTaak, taakAfvinken } from '@/lib/sales/lead-taken-server'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

/**
 * Projecten ↔ offertes, de serverkant. Regels in lib/opdrachten-offerte-model.ts.
 *
 * Elke offerte hangt aan een kaart in Projecten: bij het aanmaken (en bij het
 * openen van het bord voor wat ervoor bestond) koppelt de app de offerte aan
 * de kaart van het project of van de klant, of maakt ze een kaart. Die kaart
 * staat dan in "Offerte gestuurd". Bevestigt de klant, dan schuift ze naar
 * "Offerte geaccepteerd" en komt er een taak in de agenda (contract opmaken of in gang zetten). De testklant krijgt nooit een kaart.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
type Auteur = { id: string | null; email: string | null; naam: string | null } | null
type OfferteRij = {
  id: string; client_id: string | null; klant_naam: string | null; opdracht_id: string | null; titel: string
  bedrag_excl: number | null; merk: string | null; status: string; created_by_email: string | null
  geaccepteerd_op?: string | null; geaccepteerd_door?: string | null; created_at?: string | null
}

const TESTKLANT = /^test$/i
const nu = () => new Date().toISOString()

async function leesOfferte(admin: Admin, id: string): Promise<OfferteRij | null> {
  return rijOfFout<OfferteRij | null>(await admin.from('offertes')
    .select('id, client_id, klant_naam, opdracht_id, titel, bedrag_excl, merk, status, created_by_email, geaccepteerd_op, geaccepteerd_door, created_at')
    .eq('id', id).maybeSingle())
}

/** De kaart naar Offerte gestuurd zetten (enkel vanuit Opvolging). Niets is verplicht: ontbreekt er iets, dan zegt de notitie wat nog aan te vullen is. */
async function naarOfferte(admin: Admin, kaartId: string, o: OfferteRij, auteur: Auteur): Promise<boolean> {
  const { data } = await admin.from('opdrachten').select('id, status, client_id, klant_vrij, diensten, btw_nummer').eq('id', kaartId).maybeSingle()
  const k = data as { id: string; status: OpdrachtStatus; client_id: string | null; klant_vrij: string | null; diensten: string[] | null; btw_nummer: string | null } | null
  if (!k || !moetNaarOfferte(k.status)) return false
  const doel = statusVoorKolom(k.status, 'offerte')
  const { data: gelukt } = await admin.from('opdrachten').update({
    status: doel, offerte_via: 'mail', offerte_op: vandaagISO(), status_bron: 'automatisch', status_gewijzigd_op: nu(), updated_at: nu(),
  }).eq('id', k.id).eq('status', k.status).select('id')
  if (!(gelukt ?? []).length) return false
  let naam = k.klant_vrij, btw = k.btw_nummer, gelezen = true
  if (k.client_id) {
    const { data: c, error } = await admin.from('clients').select('company_name, btw_nummer').eq('id', k.client_id).maybeSingle()
    gelezen = !error
    naam = (c as { company_name?: string | null } | null)?.company_name ?? naam
    btw = (c as { btw_nummer?: string | null } | null)?.btw_nummer ?? btw
  }
  // De kaart is al verplaatst. Kon de klant niet gelezen worden, dan zegt de notitie niet dat er iets ontbreekt.
  const mist = gelezen ? ontbreektVoorFase('offerte', { naam, btw, diensten: k.diensten ?? [] }) : []
  await voegNotitieToe(admin, k.id, `Offerte "${o.titel}": de kaart staat nu in Offerte gestuurd.${mist.length ? ` Nog aan te vullen: ${mist.join(', ')}.` : ''}`, 'systeem', auteur).catch(() => null)
  return true
}

/** De lopende kaart van deze klant voor hetzelfde bedrijf en dezelfde dienst, in Afspraak of Voorstel gestuurd. */
const kaartVanKlant = async (admin: Admin, o: Klant & { merk: string | null; titel: string }): Promise<string | null> =>
  o.client_id ? zoekKaartVoorDocument(admin, { client_id: o.client_id, klant_naam: o.klant_naam, bedrijf: o.merk, diensten: raadDiensten(o.titel) }, 'offerte') : null

/**
 * Zorg dat de offerte aan een kaart in Offerte gestuurd hangt. Veilig om
 * herhaald te draaien: een gekoppelde offerte wordt enkel nog vooruit gezet.
 */
export async function kaartVoorOfferte(admin: Admin, offerteId: string, auteur: Auteur = null, opties: { /** Gekozen bij het aanmaken: altijd een nieuwe kaart (21 dec 2026). */ nieuweKaart?: boolean } = {}): Promise<{ opdrachtId: string | null; actie: 'bestaat' | 'verplaatst' | 'gekoppeld' | 'aangemaakt' | 'overgeslagen' }> {
  const o = await leesOfferte(admin, offerteId)
  if (!o || o.status === 'ingetrokken') return { opdrachtId: o?.opdracht_id ?? null, actie: 'overgeslagen' }
  // Projecten = één overzicht (29 nov 2026): ook een offerte van NextGenSolutions hangt aan een kaart.

  let klantNaam = o.klant_naam
  let verantwoordelijke: string | null = null
  let klantFout: { message: string } | null = null
  if (o.client_id) {
    const { data: c, error } = await admin.from('clients').select('company_name, sales_verantwoordelijke').eq('id', o.client_id).maybeSingle()
    klantFout = error
    const kl = c as { company_name?: string | null; sales_verantwoordelijke?: string | null } | null
    klantNaam = kl?.company_name ?? klantNaam
    verantwoordelijke = kl?.sales_verantwoordelijke ?? null
  }
  if (TESTKLANT.test(String(klantNaam ?? '').trim())) return { opdrachtId: o.opdracht_id, actie: 'overgeslagen' }

  // 1. Al aan een (bestaande) kaart gekoppeld.
  if (o.opdracht_id) {
    const { data: k, error } = await admin.from('opdrachten').select('id').eq('id', o.opdracht_id).maybeSingle()
    // Niet te lezen is niet weg: de offerte blijft bij die kaart, er komt geen tweede.
    if (k || error) return { opdrachtId: o.opdracht_id, actie: (await naarOfferte(admin, o.opdracht_id, o, auteur)) ? 'verplaatst' : 'bestaat' }
  }

  // 2. De lopende kaart van deze klant voor hetzelfde bedrijf en dezelfde dienst (of zonder dienst), in
  // Afspraak of Voorstel gestuurd. Ook als "Kaart aanmaken" gekozen werd: geen dubbele kaarten (23 dec 2026).
  if (o.client_id) {
    const id = await kaartVanKlant(admin, { ...o, klant_naam: klantNaam ?? null })
    if (id) {
      const { data: gekoppeld, error } = await admin.from('offertes').update({ opdracht_id: id, updated_at: nu() }).eq('id', o.id).is('opdracht_id', null).select('id')
      // Mislukt: geen tweede kaart, het vangnet van het bord koppelt de offerte later.
      if (error) throw new Error(error.message)
      if ((gekoppeld ?? []).length) {
        const verplaatst = await naarOfferte(admin, id, o, auteur)
        if (!verplaatst || opties.nieuweKaart) await voegNotitieToe(admin, id, `Offerte "${o.titel}" hangt aan deze kaart.${opties.nieuweKaart ? ' Er stond al een kaart voor deze klant en dienst, dus de offerte kwam op deze kaart in plaats van op een nieuwe.' : ''}`, 'systeem', auteur).catch(() => null)
        return { opdrachtId: id, actie: 'gekoppeld' }
      }
    }
  }

  // 3. Een nieuwe kaart in Offerte gestuurd. Niet zonder de klant: dan kwam er een kaart zonder verantwoordelijke
  // (of een voor de testklant). Het vangnet van het bord maakt ze later.
  stopBijLeesfout({ error: klantFout })
  const geraden = raadDiensten(o.titel)
  const diensten = o.merk === 'nextgensolutions' && !geraden.includes('ngs') ? [...geraden, 'ngs'] : geraden
  const rij: Record<string, unknown> = {
    client_id: o.client_id, klant_vrij: o.client_id ? null : (klantNaam ?? null), titel: o.titel.slice(0, 200),
    status: 'voorstel_voorgelegd' as OpdrachtStatus, status_bron: 'automatisch', status_gewijzigd_op: nu(),
    offerte_via: 'mail', offerte_op: vandaagISO(), diensten,
    merk: o.merk === 'nextgensolutions' ? 'nextgensolutions' : bedrijfVan(null, diensten),
    datum: vandaagISO(), verantwoordelijke: projectVerantwoordelijke(verantwoordelijke),
    bedrag_excl: o.bedrag_excl === null || o.bedrag_excl === undefined ? null : Number(o.bedrag_excl),
    aangemaakt_door_offerte: o.id,
  }
  let { data: nieuw, error } = await admin.from('opdrachten').insert(rij).select('id').single()
  // Vóór een migratie: zonder de nieuwere kolommen.
  if (error && /aangemaakt_door_offerte|merk|datum|could not find|column/i.test(error.message)) {
    delete rij.aangemaakt_door_offerte; delete rij.merk; delete rij.datum
    ;({ data: nieuw, error } = await admin.from('opdrachten').insert(rij).select('id').single())
  }
  if (error) throw new Error(error.message)
  const kaartId = String((nieuw as { id: string }).id)
  const { data: gekoppeld } = await admin.from('offertes').update({ opdracht_id: kaartId, updated_at: nu() }).eq('id', o.id).is('opdracht_id', null).select('id')
  if (!(gekoppeld ?? []).length) {
    // Intussen door iemand anders gekoppeld: de lege kaart weer weg.
    await admin.from('opdrachten').delete().eq('id', kaartId)
    const opnieuw = await leesOfferte(admin, o.id)
    return { opdrachtId: opnieuw?.opdracht_id ?? null, actie: 'bestaat' }
  }
  await voegNotitieToe(admin, kaartId, `Kaart aangemaakt bij de offerte "${o.titel}".`, 'systeem', auteur).catch(() => null)
  return { opdrachtId: kaartId, actie: 'aangemaakt' }
}

/** Offertes zonder kaart (of met een kaart die nog in Opvolging staat): bij het openen van het bord rechtzetten. */
export async function zorgVoorOfferteKaarten(admin: Admin): Promise<number> {
  const { data, error } = await admin.from('offertes').select('id, opdracht_id, status').in('status', ['concept', 'verstuurd', 'geaccepteerd']).order('created_at', { ascending: false }).limit(300)
  if (error) return 0
  const rijen = (data ?? []) as { id: string; opdracht_id: string | null; status: string }[]
  const gekoppeld = rijen.filter((r) => r.opdracht_id).map((r) => r.opdracht_id as string)
  const inOpvolging = new Set<string>()
  if (gekoppeld.length) {
    const { data: kaarten } = await admin.from('opdrachten').select('id, status').in('id', gekoppeld)
    for (const k of (kaarten ?? []) as { id: string; status: string }[]) if (kolomVan(k.status) === 'potentieel') inOpvolging.add(k.id)
  }
  let n = 0
  for (const r of rijen.filter((x) => !x.opdracht_id || inOpvolging.has(x.opdracht_id)).slice(0, 25)) {
    try { const a = await kaartVoorOfferte(admin, r.id); if (a.actie !== 'bestaat' && a.actie !== 'overgeslagen') n++ }
    catch (e) { console.warn('[opdrachten] kaart voor offerte mislukt:', e instanceof Error ? e.message : e) }
  }
  return n
}

/**
 * Bevestigde offerte: de kaart vanzelf naar Offerte geaccepteerd. Enkel vooruit
 * (vanuit Opvolging of Offerte gestuurd) en niet als iemand ze daarna bewust
 * terugzette (auto_status). Het bord doet hetzelfde bij het openen.
 */
async function naarGeaccepteerd(admin: Admin, kaartId: string, o: OfferteRij): Promise<boolean> {
  const { data } = await admin.from('opdrachten').select('id, status, auto_status').eq('id', kaartId).maybeSingle()
  const k = data as { id: string; status: OpdrachtStatus; auto_status: string | null } | null
  if (!k || !magAutomatischNaar(k.status, 'interesse', k.auto_status)) return false
  const { data: gelukt } = await admin.from('opdrachten').update({
    status: 'interesse', status_bron: 'automatisch', auto_status: 'interesse', status_gewijzigd_op: nu(), updated_at: nu(),
  }).eq('id', k.id).eq('status', k.status).select('id')
  if (!(gelukt ?? []).length) return false
  await voegNotitieToe(admin, k.id, `Offerte "${o.titel}" bevestigd${o.geaccepteerd_door ? ` door ${o.geaccepteerd_door}` : ''}: de kaart staat nu in Offerte geaccepteerd.`, 'systeem', null).catch(() => null)
  return true
}

/**
 * De klant bevestigde de offerte: kaart naar Offerte geaccepteerd en één taak
 * in de agenda om het contract op te maken of het project in gang te zetten.
 * Dezelfde offerte maakt nooit twee taken.
 */
export async function naOfferteAkkoord(admin: Admin, offerteId: string): Promise<void> {
  // Pakket social media uit de offerte op de klant (los van de kaart: lukt het niet, dan gaat de rest gewoon door).
  let pakketMislukt = false
  await import('@/lib/content/media-pakket-server').then((m) => m.pakketNaAkkoord(admin as never, offerteId))
    .catch((e) => { pakketMislukt = true; console.warn('[offertes] pakket op de klant mislukt:', e instanceof Error ? e.message : e) })
  // Brandingpakket (versie 3, fase 6a): de facturen van het betaalschema bij Te factureren (versturen blijft een mens).
  let facturenMislukt = false
  const branding = await import('@/lib/branding/server').then((m) => m.brandingNaAkkoord(admin, offerteId))
    .catch((e) => { facturenMislukt = true; console.warn('[offertes] brandingfacturen mislukt:', e instanceof Error ? e.message : e); return null })
  const { opdrachtId } = await kaartVoorOfferte(admin, offerteId)
  if (!opdrachtId) return
  if (pakketMislukt) await voegNotitieToe(admin, opdrachtId, 'Het pakket social media uit de offerte kon niet op de klant gezet worden. Staat er een in de offerte, kies het dan zelf op de klantfiche.', 'systeem', null).catch(() => null)
  if (facturenMislukt) await voegNotitieToe(admin, opdrachtId, 'De facturen van het betaalschema konden niet allemaal klaargezet worden. Kijk in Facturen welke er staan en maak de rest zelf aan.', 'systeem', null).catch(() => null)
  if (branding?.contractHeeftAl) {
    const tekst = 'Het contract van dit project heeft al facturen, het betaalschema van de offerte is niet klaargezet.'
    // Eén keer, ook als het akkoord nog eens verwerkt wordt. Is dat niet te lezen, dan liever nog een keer dan nooit.
    const { data: al, error } = await admin.from('opdracht_notities').select('id').eq('opdracht_id', opdrachtId).eq('soort', 'systeem').eq('tekst', tekst).limit(1)
    if (error || !al?.length) await voegNotitieToe(admin, opdrachtId, tekst, 'systeem', null).catch(() => null)
  }
  const o = await leesOfferte(admin, offerteId)
  if (!o || o.status !== 'geaccepteerd') return
  await naarGeaccepteerd(admin, opdrachtId, o).catch((e) => console.warn('[opdrachten] naar Offerte geaccepteerd mislukt:', e instanceof Error ? e.message : e))
  const { data: k, error: kaartFout } = await admin.from('opdrachten').select('verantwoordelijke, merk, contract_id').eq('id', opdrachtId).maybeSingle()
  let leesFout = !!kaartFout
  const kaart = k as { verantwoordelijke: string | null; merk: string | null; contract_id: string | null } | null
  // Kwam er na deze offerte al een contract en is het getekend, dan is er niets meer op te maken. Een ouder contract is vorig werk.
  if (kaart?.contract_id && o.created_at) {
    const { data: c, error } = await admin.from('contracts').select('created_at, signed_at').eq('id', kaart.contract_id).maybeSingle()
    leesFout = !!error
    if (c?.signed_at && Date.parse(c.created_at) > Date.parse(o.created_at)) return
  }
  let klant = o.klant_naam
  if (o.client_id) {
    const { data: c } = await admin.from('clients').select('company_name').eq('id', o.client_id).maybeSingle()
    klant = (c as { company_name?: string | null } | null)?.company_name ?? klant
  }
  const taak = contractTaak({ klant, titel: o.titel, bedrag: o.bedrag_excl === null ? null : Number(o.bedrag_excl), door: o.geaccepteerd_door ?? null, op: o.geaccepteerd_op ?? null })
  try {
    // Niet te lezen voor wie de taak is, of of het contract al getekend is: dan geen taak maar de notitie hieronder.
    if (leesFout) throw new Error('de kaart was even niet te lezen')
    const opties = await leadTaakOpties(admin, null, taakVoorWie(kaart?.verantwoordelijke, o.created_by_email))
        const assignee = opties.standaard ?? opties.leden.find((l) => /^bram\b/i.test(l.naam))?.id ?? null
    if (!assignee) throw new Error('niemand in de agenda gevonden om de taak aan toe te wijzen')
    const merk = o.merk === 'nextgensolutions' || kaart?.merk === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia'
    await maakOpdrachtTaak(admin, opdrachtId, {
      omschrijving: taak.omschrijving, notitie: taak.notitie, deadline: werkdagenLater(vandaagISO(), 2),
      assignee_id: assignee, merk, aanvraag_sleutel: o.id,
    }, { userId: null, email: null })
  } catch (e) {
    await voegNotitieToe(admin, opdrachtId, `De taak "${taak.omschrijving}" kon niet in de agenda (${e instanceof Error ? e.message : 'onbekende fout'}). Maak ze zelf aan via Taak toevoegen.`, 'systeem', null).catch(() => null)
  }
}

/** De taak "contract opmaken of in gang zetten" van deze kaart afvinken (ook in de agenda), als ze nog open staat. */
export async function sluitContractTaak(admin: Admin, opdrachtId: string): Promise<void> {
  const { data: offertes } = await admin.from('offertes').select('id').eq('opdracht_id', opdrachtId).eq('status', 'geaccepteerd')
  const sleutels = ((offertes ?? []) as { id: string }[]).map((x) => x.id)
  if (!sleutels.length) return
  const { data: taken } = await admin.from('opdracht_taken').select('id').eq('opdracht_id', opdrachtId).in('aanvraag_sleutel', sleutels).is('afgerond_op', null)
  for (const t of (taken ?? []) as { id: string }[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    try { await taakAfvinken(admin as any, 'opdracht', t.id) } catch (e) { console.warn('[opdrachten] taak afvinken mislukt:', e instanceof Error ? e.message : e) }
  }
}

/** Wijst er in deze tabel nog iets naar de kaart, buiten wat bij de offerte zelf hoort? Niet te lezen telt als ja, of is een fout (`streng`). */
async function hangtEraan(admin: Admin, { tabel, kolom }: { tabel: string; kolom: string }, offerteId: string, opdrachtId: string, streng: boolean): Promise<boolean> {
  let q = admin.from(tabel).select(tabel === 'opdracht_taken' ? 'id, aanvraag_sleutel, afgerond_op' : kolom).eq(kolom, opdrachtId)
  if (tabel === 'offertes') q = q.neq('id', offerteId)
  if (tabel === 'opdracht_notities') q = q.neq('soort', 'systeem')
  const { data, error } = await q.limit(20)
  if (streng) stopBijLeesfout({ error })
  if (error) return !streng
  // Enkel de taak die bij deze offerte hoort (contract opmaken) mag er staan, en enkel als het afvinken lukte.
  return ((data ?? []) as { aanvraag_sleutel?: string | null; afgerond_op?: string | null }[]).some((r) => tabel !== 'opdracht_taken' || r.aanvraag_sleutel !== offerteId || !r.afgerond_op)
}

/**
 * De kaart die de app enkel voor deze offerte maakte, en waar verder niets aan
 * hangt. Geen contract, factuur, deal, andere offerte, eigen taak of notitie van
 * het team, geen omschrijving of voorbereid voorstel, geen bestanden, meetings,
 * mails of kosten, en nog niet in uitvoering. Iets niet te lezen: nee, of met
 * `streng` een fout (om op te ruimen is nee veilig, om te verhuizen niet).
 */
async function enkelVoorOfferte(admin: Admin, offerteId: string, opdrachtId: string, streng = false): Promise<boolean> {
  const { data: k, error } = await admin.from('opdrachten').select('id, status, aangemaakt_door_offerte, contract_id, invoice_id, ngs_deal_id, omschrijving, voorstel_door, voorstel_briefing, voorstel_taak_id').eq('id', opdrachtId).maybeSingle()
  if (streng) stopBijLeesfout({ error })
  const kaart = k as { status: string; aangemaakt_door_offerte?: string | null; [eigen: string]: string | null | undefined } | null
  if (!kaart || kaart.aangemaakt_door_offerte !== offerteId) return false
  if (['contract_id', 'invoice_id', 'ngs_deal_id', 'omschrijving', 'voorstel_door', 'voorstel_briefing', 'voorstel_taak_id'].some((v) => kaart[v])) return false
  if (!['potentieel', 'offerte', 'geaccepteerd'].includes(kolomVan(kaart.status))) return false
  return !(await Promise.all(VERWIJZINGEN.map((v) => hangtEraan(admin, v, offerteId, opdrachtId, streng)))).some(Boolean)
}

/** Een verwijderde offerte (of weggegooid concept): de kaart die enkel daarvoor bestond, gaat mee. Geeft true als de kaart weg is. */
export async function ruimKaartVanConceptOp(admin: Admin, offerteId: string, opdrachtId: string | null): Promise<boolean> {
  if (!opdrachtId || !(await enkelVoorOfferte(admin, offerteId, opdrachtId))) return false
  await admin.from('opdracht_taken').delete().eq('opdracht_id', opdrachtId).eq('aanvraag_sleutel', offerteId)
  await admin.from('opdracht_notities').delete().eq('opdracht_id', opdrachtId)
  const { data: weg } = await admin.from('opdrachten').delete().eq('id', opdrachtId).eq('aangemaakt_door_offerte', offerteId).select('id')
  return (weg ?? []).length > 0
}

/** De taak "contract opmaken of in gang zetten" van een offerte afvinken (ook in de agenda), als ze nog open staat. Lukt dat niet, dan een fout. */
export async function sluitTakenVanOfferte(admin: Admin, offerteId: string): Promise<void> {
  const { data, error } = await admin.from('opdracht_taken').select('id').eq('aanvraag_sleutel', offerteId).is('afgerond_op', null)
  stopBijLeesfout({ error })
  for (const t of (data ?? []) as { id: string }[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    try { await taakAfvinken(admin as any, 'opdracht', t.id) } catch (e) {
      console.warn('[opdrachten] taak afvinken mislukt:', e instanceof Error ? e.message : e)
      throw new Error('De taak "contract opmaken" van deze offerte kon niet afgevinkt worden, dus er is nog niets verwijderd. Probeer het opnieuw.')
    }
  }
}

type Klant = { client_id: string | null; klant_naam: string | null }
/** `velden`: wat de eigen kaart van de offerte overneemt als ze volgt. */
export type KaartNaWijziging = { wat: 'blijft' | 'volgt' | 'los'; velden: Record<string, unknown> }

/**
 * Een offerte (of haar kopie) krijgt een andere klant of een ander bedrijf. Wat gebeurt er met haar kaart?
 *  'blijft': er verandert niets voor de kaart, of ze was niet van de vorige klant (de offerte hangt er dus bewust aan).
 *  'volgt':  de app maakte de kaart enkel voor deze offerte: ze krijgt de nieuwe klant of het nieuwe bedrijf.
 *  'los':    de offerte krijgt de lopende kaart van de nieuwe klant voor dit werk (nooit een tweede), of een nieuwe.
 * Is er iets niet te lezen, dan een fout: er is dan nog niets bewaard.
 */
export async function kaartBijWijziging(admin: Admin, o: Klant & { id: string; opdracht_id: string | null; merk: string | null }, naar: Klant & { merk: string; titel: string }): Promise<KaartNaWijziging> {
  const blijft: KaartNaWijziging = { wat: 'blijft', velden: {} }, los: KaartNaWijziging = { wat: 'los', velden: {} }
  if (!o.opdracht_id) return blijft
  const k = rijOfFout<Record<string, string | null> | null>(await admin.from('opdrachten').select('client_id, klant_vrij, merk, aangemaakt_door_offerte, contract_id, invoice_id, ngs_deal_id').eq('id', o.opdracht_id).maybeSingle())
  if (!k) return blijft
  const c = k.client_id ? rijOfFout<{ company_name: string | null } | null>(await admin.from('clients').select('company_name').eq('id', k.client_id).maybeSingle()) : null
  const kaart: Klant = { client_id: k.client_id, klant_naam: c?.company_name ?? k.klant_vrij }
  const eigen = k.aangemaakt_door_offerte === o.id
  // Een eigen kaart zonder klant (die werd verwijderd) krijgt er weer een.
  const andereKlant = !zelfdeKlant(kaart, naar) && ((eigen && !kaart.client_id && !kaart.klant_naam) || (zelfdeKlant(kaart, o) && !zelfdeKlant(o, naar)))
  const anderBedrijf = eigen && o.merk !== naar.merk && k.merk !== naar.merk
  if (!andereKlant && !anderBedrijf) return blijft
  if (andereKlant ? !(await enkelVoorOfferte(admin, o.id, o.opdracht_id, true)) : k.contract_id || k.invoice_id || k.ngs_deal_id) return los
  const lopend = await kaartVanKlant(admin, naar)
  if (lopend && lopend !== o.opdracht_id) return los
  return { wat: 'volgt', velden: { ...(andereKlant ? { client_id: naar.client_id, klant_vrij: naar.client_id ? null : naar.klant_naam } : {}), ...(anderBedrijf ? { merk: naar.merk } : {}) } }
}
