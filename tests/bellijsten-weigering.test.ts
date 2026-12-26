// Bellijsten: hapert de databank bij één vraag, dan is er niets dubbel, niets stil half en nooit "gelukt" zonder dat het
// bewaard is. Uitvoeren: npx tsx --test tests/bellijsten-weigering.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { db, hapering, eenKeer, opnieuw, rijen, vervang, STORING, type Rij, type Vraag } from './hulp-hapering'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const adres = (n: string) => [n, 'voorbeeld.test'].join('@')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [LIJST, LEAD, IK, PERSOON, MEETING, TAAK, LINK, AGENDA] = [1, 2, 3, 4, 5, 6, 7, 8].map(id)

const mails: Rij[] = []
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({ werking: { domeinen: { media: 'An', solutions: 'Jan' } } }) },
  '@/lib/bedrijven/afscherming-server': { klantenVanBedrijf: async () => null, magKaartZien: async () => true, magKlantKoppelen: async () => true, magMeetingZien: async () => true },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async (m: Rij) => { mails.push(m); return { ok: true, id: 'm1' } }, sendEmailMetAfzenderTerugval: async (m: Rij) => { mails.push(m); return { ok: true, id: 'm1' } } },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => undefined },
  // De agenda van wie mailde is helemaal vrij.
  '@/lib/meetings/kalender-server': { kalenderData: async (_a: unknown, o: Rij) => ({ agendaId: o.agendaId, beschikbaarheid: { ok: true }, bronnen: { google: { fout: null }, clickup: { fout: null } }, items: [], blokken: [] }) },
  '@/lib/meetings/server': { veiligeFout: (e: unknown) => String(e) },
  '@/lib/agenda/bezet-server': { persoonVanKoppeling: async () => null },
  '@/lib/agenda/server': { shootsInBereik: async () => [] },
  '@/lib/agenda/reistijd-server': { metReistijd: async (_a: unknown, items: unknown[]) => ({ items, teBerekenen: [] }) },
  '@/lib/team/medewerkers-server': { afwezigheidInBereik: async () => [] },
}
vervang(nep)
// Afvinken in de agenda of de personen van de agenda lezen kan ook zelf een fout geven.
let kapot: 'afvinken' | 'personen' | null = null
const taken = require('../lib/agenda/app-taken-server') as typeof import('../lib/agenda/app-taken-server')
nep['@/lib/agenda/app-taken-server'] = {
  ...taken,
  sluitAppTaak: async (...a: Parameters<typeof taken.sluitAppTaak>) => { if (kapot === 'afvinken') throw new Error(STORING); return taken.sluitAppTaak(...a) },
  appPersonen: async (...a: Parameters<typeof taken.appPersonen>) => { if (kapot === 'personen') throw new Error(STORING); return taken.appPersonen(...a) },
}

const bel = require('../lib/bellijsten/server') as typeof import('../lib/bellijsten/server')
const { controleerLead, brusselDag } = require('../lib/bellijsten/model') as typeof import('../lib/bellijsten/model')
const { belMailContext, verstuurBelMail } = require('../lib/bellijsten/mail-server') as typeof import('../lib/bellijsten/mail-server')
const { vraagAan, AfspraakFout } = require('../lib/bellijsten/afspraak-server') as typeof import('../lib/bellijsten/afspraak-server')
const { aanvraagKandidaten } = require('../lib/bellijsten/mail') as typeof import('../lib/bellijsten/mail')

const admin = createAdminSupabaseClient() as any
const ik = { userId: IK, email: adres('an'), naam: 'An Voorbeeld', persoonId: PERSOON }
const lijst = { id: LIJST, naam: 'Proeflijst', bedrijf: 'nextgenmedia', created_by: null, created_at: '2026-12-15T08:00:00Z' } as any
const overDagen = (n: number) => brusselDag(new Date(Date.now() + n * 86_400_000))
const leadRij = (over: Rij = {}): Rij => ({
  id: LEAD, lijst_id: LIJST, naam: 'Bakkerij Voorbeeld', bedrijf: 'nextgenmedia', website: 'bakkerij.test', geen_dubbel: [], gebeld_aantal: 0, verwijderd_op: null,
  afspraak_op: null, afspraak_door: null, meeting_id: null, client_id: null, opdracht_id: null, geen_interesse_op: null, gearchiveerd_op: null, terugbel_taak_id: null, opvolgen_op: null, ...over,
})
const lead = (): Promise<any> => bel.laadLead(admin, LEAD, null)
const [notities, items, kaarten] = ['abm_notities', 'ag_items', 'opdrachten'].map((t) => () => rijen(t))
const bewaart = (veld: string) => (v: Vraag) => v.soort === 'wijzig' && v.tabel === 'abm_bedrijven' && veld in v.rij

beforeEach(() => {
  opnieuw(); mails.length = 0; kapot = null; console.warn = () => {}; console.error = () => {}
  rijen('abm_lijsten').push({ ...lijst, verwijderd_op: null })
  rijen('abm_bedrijven').push(leadRij())
  rijen('ag_personen').push({ id: PERSOON, user_id: IK, naam: 'An Voorbeeld', email: adres('an'), actief: true })
})

test('importeren: na een fout halverwege nog eens klikken voegt geen enkele lead een tweede keer toe', async () => {
  const uitBestand = [{ naam: 'Een BV', uitkomst: 'niet_opgenomen' }, { naam: 'Twee BV', uitkomst: 'geen_interesse' }].map((l, i) => controleerLead({ ...l, sleutel: `s1:${i}` })!)
  const importeer = () => bel.importeer(admin, lijst, uitBestand, ik, false)
  hapering.bij = eenKeer((v) => v.soort === 'nieuw' && v.tabel === 'abm_notities')
  await assert.rejects(importeer())
  // Eén keer om af te werken wat ontbrak, en nog eens alsof enkel het antwoord verloren ging.
  for (let i = 0; i < 2; i++) {
    await importeer()
    assert.deepEqual([rijen('abm_bedrijven').length, notities().length], [1 + 2, 2])
  }
  // Een ander bestand, of hetzelfde na een nieuwe controle: gewoon nieuwe leads.
  await bel.importeer(admin, lijst, uitBestand.map((l) => ({ ...l, sleutel: `${l.sleutel}b` })), ik, false)
  assert.equal(rijen('abm_bedrijven').length, 1 + 4)
})

test('importeren: is niet te lezen wie belde of waar de lijst eindigt, dan komt er niets in de lijst', async () => {
  const importeer = () => bel.importeer(admin, lijst, [controleerLead({ naam: 'Een BV', uitkomst: 'niet_opgenomen', door: 'An' })!], ik, false)
  hapering.bij = eenKeer((v) => v.soort === 'lees' && v.zoek.includes('select=volgorde'))
  await assert.rejects(importeer())
  kapot = 'personen'
  await assert.rejects(importeer())
  assert.equal(rijen('abm_bedrijven').length, 1)
  kapot = null
  await importeer()
  assert.equal(rijen('abm_bedrijven')[1].laatst_gebeld_door, 'An Voorbeeld')
})

test('importeren met terugbellen: lukt de taak niet, dan zet het vangnet ze bij de juiste persoon, en nooit een tweede', async () => {
  rijen('abm_bedrijven').length = 0
  const importeer = (wie = ik as any) => bel.importeer(admin, lijst, [controleerLead({ naam: 'Drie BV', uitkomst: 'terugbellen', terugbellen_op: overDagen(2), sleutel: 's2:0' })!], wie, false)
  // Niet gelezen wie je bent in de agenda: geen taak die bij niemand staat.
  await importeer({ ...ik, persoonId: null })
  assert.equal(items().length, 0)
  await bel.zorgVoorTerugbelTaken(admin)
  assert.deepEqual([items().length, rijen('ag_toegewezen').map((t) => t.persoon_id)], [1, [PERSOON]])
  // Nog eens dezelfde import: de taak van het vangnet telt.
  await importeer()
  assert.equal(items().length, 1)
})

test('importeren met terugbellen: onthield de lead zijn taak niet, dan zet het vangnet er geen tweede naast', async () => {
  rijen('abm_bedrijven').length = 0
  hapering.bij = eenKeer(bewaart('terugbel_taak_id'))
  await bel.importeer(admin, lijst, [controleerLead({ naam: 'Drie BV', uitkomst: 'terugbellen', terugbellen_op: overDagen(2) })!], ik, false)
  assert.deepEqual([items().length, rijen('abm_bedrijven')[0].terugbel_taak_id ?? null], [1, null])
  await bel.zorgVoorTerugbelTaken(admin)
  assert.deepEqual([items().length, rijen('abm_bedrijven')[0].terugbel_taak_id], [1, items()[0].id])
})

test('een belletje dat niet bewaard raakt, telt na een tweede klik maar één keer', async () => {
  for (const doe of [
    async () => bel.nietOpgenomen(admin, await lead(), ik),
    async () => bel.geenInteresse(admin, await lead(), 'Geen budget', ik),
    async () => bel.terugbellen(admin, await lead(), { datum: overDagen(1), uur: null, notitie: 'Na de feestdagen' }, ik),
  ]) {
    rijen('abm_bedrijven').splice(0, 1, leadRij()); notities().length = 0
    hapering.bij = eenKeer(bewaart('gebeld_aantal'))
    await assert.rejects(doe())
    assert.equal(notities().length, 0)
    await doe()
    assert.deepEqual([notities().length, rijen('abm_bedrijven')[0].gebeld_aantal], [1, 1])
  }
})

test('geen interesse of terugbellen: raakt de open terugbeltaak niet afgevinkt, dan verandert er niets aan de lead', async () => {
  const start = leadRij({ terugbel_taak_id: TAAK, opvolgen_op: overDagen(0) })
  for (const doe of [
    async () => bel.geenInteresse(admin, await lead(), null, ik),
    async () => bel.terugbellen(admin, await lead(), { datum: overDagen(3), uur: null, notitie: null }, ik),
    async () => bel.afspraakAndereWeg(admin, LEAD, ik, null, 'nextgenmedia', false, null),
  ]) {
    rijen('abm_bedrijven').splice(0, 1, { ...start }); items().splice(0, 9, { id: TAAK, status: 'open', bron_ref: `bellijst:${LEAD}:x` })
    kapot = 'afvinken'
    await assert.rejects(doe())
    const na = rijen('abm_bedrijven')[0]
    assert.deepEqual([na.terugbel_taak_id, na.opvolgen_op, na.geen_interesse_op, na.afspraak_op, notities().length], [TAAK, start.opvolgen_op, null, null, 0])
    kapot = null
    await doe()
    assert.equal(items()[0].status, 'klaar')
    notities().length = 0
  }
})

test('terugbellen terwijl niet te lezen is wie je bent: geen taak bij niemand, het vangnet zet ze bij jou', async () => {
  const r = await bel.terugbellen(admin, await lead(), { datum: overDagen(1), uur: null, notitie: null }, { ...ik, persoonId: null })
  assert.deepEqual([r.taakId, items().length], [null, 0])
  assert.match(String(r.taakFout), /binnen het kwartier/)
  await bel.zorgVoorTerugbelTaken(admin)
  assert.deepEqual([items().length, rijen('ag_toegewezen').map((t) => t.persoon_id)], [1, [PERSOON]])
})

test('een taak die er staat, wordt niet als mislukt gemeld als de lead ze niet onthield', async () => {
  hapering.bij = eenKeer((v) => bewaart('terugbel_taak_id')(v) && v.rij.terugbel_taak_id !== null)
  const r = await bel.terugbellen(admin, await lead(), { datum: overDagen(1), uur: null, notitie: null }, ik)
  assert.deepEqual([r.taakId, r.taakFout, items().length], [items()[0].id, null, 1])
  // Kan het vangnet niet nakijken of er al een taak staat, dan wacht het tot de volgende ronde.
  hapering.bij = (v) => v.soort === 'lees' && v.tabel === 'ag_items' && v.zoek.includes('bron_ref=like')
  assert.deepEqual(await bel.zorgVoorTerugbelTaken(admin), { gemaakt: 0, mislukt: 1 })
  hapering.bij = null
  await bel.zorgVoorTerugbelTaken(admin)
  assert.deepEqual([items().length, rijen('abm_bedrijven')[0].terugbel_taak_id], [1, items()[0].id])
})

test('een lijst weghalen kan enkel als zeker is dat ze leeg is', async () => {
  hapering.bij = (v) => v.soort === 'tel'
  await assert.rejects(bel.verwijderLijst(admin, LIJST))
  assert.equal(rijen('abm_lijsten')[0].verwijderd_op, null)
  hapering.bij = null
  await assert.rejects(bel.verwijderLijst(admin, LIJST), /nog leads/)
  rijen('abm_bedrijven').length = 0
  await bel.verwijderLijst(admin, LIJST)
  assert.ok(rijen('abm_lijsten')[0].verwijderd_op)
})

test('het bedrijf van een lijst wijzigen: volgen de leads niet, dan is dat een fout', async () => {
  hapering.bij = eenKeer(bewaart('bedrijf'))
  await assert.rejects(bel.wijzigLijst(admin, LIJST, 'Proeflijst', 'nextgensolutions'))
  await bel.wijzigLijst(admin, LIJST, 'Proeflijst', 'nextgensolutions')
  assert.equal(rijen('abm_bedrijven')[0].bedrijf, 'nextgensolutions')
})

test('afspraak via een andere weg: een poging die bleef steken zegt dat, en na een minuut lukt ze alsnog', async () => {
  const doe = () => bel.afspraakAndereWeg(admin, LEAD, ik, null, 'nextgenmedia', true, 'via WhatsApp')
  // De lead bewaren lukt niet, en hem terugzetten ook niet.
  hapering.bij = (v) => bewaart('gebeld_aantal')(v) || (bewaart('afspraak_op')(v) && v.rij.afspraak_op === null)
  await assert.rejects(doe(), /lukte maar half/)
  hapering.bij = null
  await assert.rejects(doe(), /over een minuut/)
  rijen('abm_bedrijven')[0].afspraak_op = new Date(Date.now() - 120_000).toISOString()
  const r = await doe()
  const na = rijen('abm_bedrijven')[0]
  assert.deepEqual([r.al, na.afspraak_door, kaarten().length, notities().length, na.opdracht_id], [false, 'An Voorbeeld', 1, 1, kaarten()[0].id])
  assert.equal((await doe()).al, true, 'daarna staat hij gewoon op Afspraak')
})

test('afspraak zetten kijkt vers welke kaarten er lopen: nooit een tweede kaart voor dezelfde zaak', async () => {
  await bel.controleerImport(admin, LIJST, [{ naam: 'Iets', website: null, telefoon: null, email: null, btw_nummer: null }], null) // vult het geheugen
  kaarten().push({ id: id(50), client_id: null, klant_vrij: 'Bakkerij Voorbeeld', omschrijving: 'Website: bakkerij.test', status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', created_at: '2026-12-25T08:00:00Z' })
  const r = await bel.afspraakAndereWeg(admin, LEAD, ik, null, 'nextgenmedia', true, null)
  assert.deepEqual([r.opdrachtId, r.nieuweKaart, kaarten().length], [id(50), false, 1])
})

test('na het inplannen: hangt de meeting niet aan de kaart, dan is dat een fout en komt er bij de volgende poging geen kaart bij', async () => {
  rijen('klant_meetings').push({ id: MEETING, titel: 'Kennismaking', starts_at: '2027-01-12T09:00:00Z', project_id: null, client_id: null, bedrijf: 'nextgenmedia' })
  hapering.bij = eenKeer((v) => v.soort === 'wijzig' && v.tabel === 'klant_meetings')
  const doe = () => bel.naAfspraak(admin, LEAD, MEETING, ik, null, 'nextgenmedia')
  await assert.rejects(doe())
  assert.equal(notities().length, 0)
  // De meeting staat vast: een terugbeltaak die niet afgevinkt raakt, houdt de rest niet tegen.
  rijen('abm_bedrijven')[0].terugbel_taak_id = TAAK; kapot = 'afvinken'
  await doe()
  assert.deepEqual([kaarten().length, rijen('klant_meetings')[0].project_id, notities().length], [1, kaarten()[0].id, 1])
})

test('aangevraagde afspraak bevestigen: blijft de aanvraag open staan, dan is dat een fout, en al de rest staat er één keer', async () => {
  rijen('klant_meetings').push({ id: MEETING, titel: 'Kennismaking', starts_at: '2027-01-12T09:00:00Z', project_id: null, client_id: null, bedrijf: 'nextgenmedia' })
  const aanvraag: Rij = { id: id(90), link_id: LINK, lead_id: LEAD, status: 'aangevraagd', meeting_id: null }
  rijen('bel_afspraak_aanvragen').push(aanvraag)
  const doe = () => bel.naAfspraak(admin, LEAD, MEETING, ik, null, 'nextgenmedia')
  const bevestigt = (v: Vraag) => v.soort === 'wijzig' && v.tabel === 'bel_afspraak_aanvragen'
  hapering.bij = bevestigt
  // Na het inplannen doet de server het, en daarna vraagt het scherm het nog eens.
  for (let i = 0; i < 2; i++) await assert.rejects(doe(), { message: /staat nog open/, status: 503 })
  assert.deepEqual([kaarten().length, notities().length, rijen('abm_bedrijven')[0].meeting_id, aanvraag.status], [1, 1, MEETING, 'aangevraagd'])
  hapering.bij = eenKeer(bevestigt)
  assert.equal((await doe()).al, true)
  assert.deepEqual([aanvraag.status, aanvraag.meeting_id, kaarten().length, notities().length], ['bevestigd', MEETING, 1, 1])
  // Bestaat de tabel nog niet (vóór de migratie), dan is er niets te bevestigen.
  db.weiger = (t) => (t === 'bel_afspraak_aanvragen' ? { code: 'PGRST205', message: "Could not find the table 'public.bel_afspraak_aanvragen' in the schema cache" } : null)
  assert.equal((await doe()).al, true)
})

test('belklok: niet te lezen is een fout, nooit "je klok loopt niet"', async () => {
  rijen('bel_klok').push({ id: id(60), user_id: IK, start_op: new Date(Date.now() - 600_000).toISOString(), eind_op: null, lijst_id: null })
  hapering.bij = (v) => v.soort === 'lees' && v.tabel === 'bel_klok'
  await assert.rejects(bel.klokStop(admin, ik, null), (e: Error) => !/loopt niet/.test(e.message))
  await assert.rejects(bel.klokStand(admin, IK))
  hapering.bij = null
  assert.ok((await bel.klokStop(admin, ik, null)).seconden >= 599)
})

test('ongedaan maken: blijft het belletje staan, dan verandert er niets aan de lead', async () => {
  const { notitieId } = await bel.geenInteresse(admin, await lead(), 'Geen budget', ik)
  hapering.bij = eenKeer((v) => v.soort === 'weg')
  await assert.rejects(bel.ongedaan(admin, await lead(), notitieId!, ik))
  assert.deepEqual([rijen('abm_bedrijven')[0].gebeld_aantal, rijen('abm_bedrijven')[0].geen_interesse_reden, notities().length], [1, 'Geen budget', 1])
  await bel.ongedaan(admin, await lead(), notitieId!, ik)
  assert.deepEqual([rijen('abm_bedrijven')[0].gebeld_aantal, rijen('abm_bedrijven')[0].geen_interesse_op, notities().length], [0, null, 0])
})

test('mail uit de bellijst: is de agenda niet te lezen, dan vertrekt de mail niet zonder zijn knop', async () => {
  rijen('sales_calendar_connections').push({ id: AGENDA, name: 'An', status: 'connected', active: true, provider: 'google', signature_email: null })
  rijen('sales_pipelines').push({ key: 'nextgenmedia', default_calendar_id: AGENDA })
  let n = 0
  const stuur = async () => verstuurBelMail(admin, await lead(), ik, { aan: adres('klant'), onderwerp: 'Hallo', tekst: 'Beste', knop: 'Afspraak aanvragen', knop2: '', merk: 'nextgenmedia', soort: 'afspraak', verzend_sleutel: id(70 + n++) }, null)
  for (const tabel of ['sales_calendar_connections', 'sales_pipelines']) {
    hapering.bij = (v) => v.soort === 'lees' && v.tabel === tabel
    await assert.rejects(stuur(), /niets verstuurd/)
    assert.deepEqual([mails.length, rijen('bel_afspraak_links').length], [0, 0])
    assert.equal((await belMailContext(admin, await lead(), ik, null)).agenda.nextgenmedia, undefined, 'het voorbeeld blijft wel openen, zonder te zeggen dat er geen agenda is')
  }
  hapering.bij = null
  await stuur()
  assert.equal(mails.length, 1)
  assert.match(mails[0].html, /\/afspraak\//)
})

test('afspraak aanvragen: niet weten of er al een aanvraag is, of net beslist, bewaart niets en zegt dat', async () => {
  const start = aanvraagKandidaten(new Date())[0]
  const link = { id: LINK, lead_id: LEAD, bedrijf: 'nextgenmedia', agenda_id: AGENDA, verloopt_op: new Date(Date.now() + 86_400_000).toISOString(), afzender_naam: 'An', ontvanger_naam: null, ontvanger_email: adres('klant') } as any
  rijen('sales_calendar_connections').push({ id: AGENDA, name: 'An', status: 'connected', active: true, signature_email: null })
  const vraag = (over: Rij = {}) => ({ id: id(80), link_id: LINK, status: 'aangevraagd', starts_at: '2027-01-04T09:00:00Z', ends_at: '2027-01-04T09:30:00Z', created_at: '2026-12-24T08:00:00Z', meeting_id: null, ...over })
  const stuur = () => vraagAan(admin, link, { start, naam: 'Jan', email: adres('jan') } as any)
  // Al een bevestigde afspraak, en de databank antwoordt even niet: geen tweede aanvraag.
  rijen('bel_afspraak_aanvragen').push(vraag({ status: 'bevestigd', meeting_id: MEETING }))
  rijen('klant_meetings').push({ id: MEETING, status: 'ingepland' })
  hapering.bij = eenKeer((v) => v.soort === 'lees' && v.tabel === 'bel_afspraak_aanvragen')
  await assert.rejects(stuur(), (e: unknown) => e instanceof AfspraakFout && e.status === 500)
  assert.equal(rijen('bel_afspraak_aanvragen').length, 1)
  await assert.rejects(stuur(), /staat al vast/)
  // Wij bevestigen op het moment dat de prospect een ander uur kiest: dat uur is niet bewaard.
  rijen('bel_afspraak_aanvragen').splice(0, 1, vraag())
  hapering.bij = (v) => { if (v.soort === 'wijzig' && v.tabel === 'bel_afspraak_aanvragen') rijen('bel_afspraak_aanvragen')[0].status = 'bevestigd'; return false }
  await assert.rejects(stuur(), /net beslist/)
  assert.equal(rijen('bel_afspraak_aanvragen')[0].starts_at, '2027-01-04T09:00:00Z')
  // Zonder hapering kiest de prospect gewoon een ander uur.
  rijen('bel_afspraak_aanvragen').splice(0, 1, vraag()); hapering.bij = null
  await stuur()
  assert.deepEqual([rijen('bel_afspraak_aanvragen').length, rijen('bel_afspraak_aanvragen')[0].starts_at], [1, start])
})

test('geen interesse, dan Ongedaan maken: moest je hem terugbellen, dan staat dat er weer, met de taak in je agenda', async () => {
  const terugbellen = { opvolgen_op: overDagen(3), opvolgen_uur: '10:00', opvolgen_notitie: 'Belt na nieuwjaar, wil een offerte.', opvolgen_door: 'An Voorbeeld', opvolgen_door_id: IK, terugbel_taak_id: TAAK }
  Object.assign(rijen('abm_bedrijven')[0], { gebeld_aantal: 1, ...terugbellen })
  items().push({ id: TAAK, titel: 'Bakkerij Voorbeeld terugbellen', status: 'open', afgerond_op: null, verwijderd_op: null })
  const stand = () => { const l = rijen('abm_bedrijven')[0]; return { terugbellen: Object.fromEntries(Object.keys(terugbellen).map((k) => [k, l[k]])), gebeld: l.gebeld_aantal, weg: !!l.geen_interesse_op, taak: items()[0].status, notities: notities().length } }
  const voor = stand()
  const klik = async () => (await bel.geenInteresse(admin, await lead(), 'Vergist', ik)).notitieId!
  let notitie = await klik()
  assert.deepEqual([stand().weg, stand().taak, stand().terugbellen.opvolgen_op], [true, 'klaar', null])
  await bel.ongedaan(admin, await lead(), notitie, ik)
  assert.deepEqual(stand(), voor)

  // Hapert de databank halverwege, dan maakt nog een klik het af: één belletje minder, nooit twee.
  for (const bij of [(v: Vraag) => v.soort === 'wijzig' && v.tabel === 'abm_bedrijven', (v: Vraag) => v.soort === 'wijzig' && v.tabel === 'ag_items' && v.rij.status === 'open', (v: Vraag) => v.soort === 'weg' && v.tabel === 'abm_notities']) {
    notitie = await klik()
    hapering.bij = eenKeer(bij)
    await assert.rejects(bel.ongedaan(admin, await lead(), notitie, ik))
    await bel.ongedaan(admin, await lead(), notitie, ik)
    assert.deepEqual(stand(), voor)
  }

  // Had iemand de taak zelf al afgevinkt, dan blijft ze af.
  Object.assign(items()[0], { status: 'klaar', afgerond_op: new Date(Date.now() - 3_600_000).toISOString() })
  notitie = await klik()
  await bel.ongedaan(admin, await lead(), notitie, ik)
  assert.deepEqual(stand(), { ...voor, taak: 'klaar' })

  // Zonder terugbellen, of vóór de nieuwe kolom: gewoon uit de prullenmand.
  const echt = globalThis.fetch
  globalThis.fetch = (async (u: any, i: RequestInit = {}) => (/"vorige"/.test(String(i.body ?? '')) ? Response.json({ code: 'PGRST204', message: "Could not find the 'vorige' column of 'abm_notities' in the schema cache" }, { status: 400 }) : echt(u, i))) as typeof fetch
  try { notitie = await klik() } finally { globalThis.fetch = echt }
  assert.equal(stand().weg, true)
  await bel.ongedaan(admin, await lead(), notitie, ik)
  assert.deepEqual([stand().weg, stand().terugbellen.opvolgen_op, stand().gebeld], [false, null, 1])
})

test('wel een duplicaat, dan Ongedaan maken: de terugbeltaak staat weer open in je agenda', async () => {
  Object.assign(rijen('abm_bedrijven')[0], { opvolgen_op: overDagen(3), opvolgen_uur: '10:00', terugbel_taak_id: TAAK, verwijderd_op: null })
  items().push({ id: TAAK, titel: 'Bakkerij Voorbeeld terugbellen', status: 'open', afgerond_op: null, verwijderd_op: null })
  const weg = () => rijen('abm_bedrijven')[0]
  const terug = async () => bel.herstel(admin, weg() as any)
  await bel.welDubbel(admin, await lead(), ik)
  assert.deepEqual([!!weg().verwijderd_op, items()[0].status], [true, 'klaar'])
  hapering.bij = eenKeer((v) => v.soort === 'lees' && v.tabel === 'ag_items')
  await assert.rejects(terug())
  assert.ok(weg().verwijderd_op, 'lukt het niet, dan staat hij nog bij weggehaald: nog een klik doet het')
  await terug()
  assert.deepEqual([weg().verwijderd_op, items()[0].status, items()[0].afgerond_op], [null, 'open', null])
  // Was de taak al af voor je de lead weghaalde, dan blijft ze af.
  Object.assign(items()[0], { status: 'klaar', afgerond_op: new Date(Date.now() - 3_600_000).toISOString() })
  await bel.welDubbel(admin, await lead(), ik)
  await terug()
  assert.deepEqual([weg().verwijderd_op, items()[0].status], [null, 'klaar'])
})

test('verkoopstatistieken: is een lijst even niet te lezen, dan een fout en nooit een closing rate van 0%', async () => {
  Object.assign(rijen('abm_bedrijven')[0], { opdracht_id: 'k1', afspraak_op: '2027-01-12T10:00:00Z', afspraak_door: 'An Voorbeeld' })
  notities().push({ id: 'n1', abm_id: LEAD, uitkomst: 'afspraak', door: 'An Voorbeeld', door_id: IK, created_at: '2027-01-12T10:00:00Z', tekst: null })
  kaarten().push({ id: 'k1', status: 'voorstel_voorgelegd', client_id: 'kl', klant_vrij: null, titel: 'Site', verantwoordelijke: 'Bram', created_at: '2027-01-12T10:00:00Z', merk: 'nextgenmedia', bedrijf: null, diensten: ['webdesign'], contract_id: 'c1' })
  rijen('contracts').push({ id: 'c1', title: 'Site', client_id: 'kl', status: 'signed', signed_at: '2027-01-20T10:00:00Z', bedrijf: 'nextgenmedia', contract_waarde_excl: 1000 })
  const cijfers = () => bel.statistieken(admin, { jaar: 2027, maand: 0, persoon: null, vast: null, metGeld: true, detail: true })
  assert.equal((await cijfers()).totaal.gewonnen, 1)
  for (const [tabel, veld] of [['abm_lijsten', 'naam'], ['opdrachten', 'klant_vrij'], ['contracts', 'client_id,signed_at,bedrijf'], ['opdrachten', 'contract_id,verantwoordelijke'], ['abm_bedrijven', 'opvolgen_notitie']]) {
    let geraakt = 0
    hapering.bij = (v) => v.soort === 'lees' && v.tabel === tabel && v.zoek.includes(veld) && ++geraakt > 0
    await assert.rejects(cijfers(), `${tabel} ${veld}`)
    assert.ok(geraakt, `${tabel} ${veld}`)
  }
  hapering.bij = null
  assert.equal((await cijfers()).totaal.gewonnen, 1)
})
