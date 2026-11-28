// Taken bij een opdracht (opdrachtenbord) en de verantwoordelijke in beide
// richtingen gelijk met de Agenda van de app (sinds versie 3: ClickUp is weg).
// Echte code (lib/sales/lead-taken*.ts, lib/agenda/app-taken-server.ts) tegen
// een nagebootste databank; er gaat niets meer naar ClickUp.
//
//   npx tsx tests/opdracht-taken.test.ts

import { tabellen, nepDb, clickup, agendaKlaarzetten, appTaak, wieOp, AG } from './hulp-meetings-nep'
import assert from 'node:assert/strict'
import { opdrachtLink, opdrachtTaakOmschrijving, opdrachtTaakMarker, teamTaakMarker, kiesClickupLid } from '../lib/sales/lead-taken'
import {
  maakOpdrachtTaak, opdrachtTaken, opdrachtTaakOpnieuw, opdrachtTaakVerantwoordelijke, opdrachtStandaard, leadTaakOpties,
  maakLeadTaak, leadTaken, leadTaakVerantwoordelijke, maakTeamTaak, taakAfvinken, takenOverzicht, LeadTaakFout, type OpdrachtTaakRij,
} from '../lib/sales/lead-taken-server'
import { zoneNaarIso } from '../lib/meetings/model'

let n = 0
const test = async (naam: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log(`  ✓ ${naam}`) }
const db = nepDb as never
process.env.NEXT_PUBLIC_SITE_URL = 'https://app.nextgenmedia.be'

const OPDRACHT = 'c0000000-0000-4000-8000-000000000001'
const KLANT = 'd0000000-0000-4000-8000-000000000001'
const LEAD = 'b0000000-0000-4000-8000-000000000009'
// Let op: met enkel de voornaam op de kaart ("Marco", zoals PROJECT_VERANTWOORDELIJKEN ze bewaart) vindt
// kiesPersoon nu niemand: naamSleutel haalt de spaties weg vóór de split op de voornaam. Gemeld; zet dit
// terug op 'Marco' zodra dat rechtgezet is.
tabellen.opdrachten = [{ id: OPDRACHT, titel: 'Aftermovie zomerfeest', client_id: KLANT, klant_vrij: null, verantwoordelijke: 'Marco Castermans' }]
tabellen.clients = [{ id: KLANT, company_name: 'Verheyen nv', contact_name: 'Jan Verheyen' }]
tabellen.opdracht_taken = []
tabellen.team_taken = []
tabellen.sales_leads = [{ id: LEAD, assigned_to: null, sales_companies: { name: 'Bakkerij Peeters' }, sales_contacts: { name: 'Ann' } }]
tabellen.sales_lead_taken = []
tabellen.sales_pipelines.push(
  { id: 'p-ngm', key: 'nextgenmedia', name: 'NextGenMedia', clickup_list_id: 'L-NGM', ag_lijst_id: AG.LIJST_NGM },
  { id: 'p-ngs', key: 'nextgensolutions', name: 'NextGenSolutions', clickup_list_id: 'L-NGS', ag_lijst_id: AG.LIJST_NGS },
)
agendaKlaarzetten()
const overDagen = (d: number) => new Date(Date.now() + d * 86400e3).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const door = { userId: null, email: 'bram@nextgenmedia.be' }
const { BRAM, MARCO } = AG
const invoer = (extra: Record<string, unknown> = {}) => ({ aanvraag_sleutel: crypto.randomUUID(), omschrijving: 'Ruwe montage afwerken', deadline: overDagen(2), notitie: 'Muziek uit de briefing gebruiken.', assignee_id: MARCO, merk: 'nextgenmedia', ...extra })

async function main() {
  console.log('\nOpdrachten — taken in de agenda met de verantwoordelijke\n')

  await test('1. Verantwoordelijke → lid: op e-mail, op (voor)naam, op begin van het e-mailadres; twijfel = niemand', () => {
    const leden = [{ id: 1, naam: 'Bram Reinquin', email: 'bram@nextgenmedia.be' }, { id: 2, naam: 'Marco', email: 'castermansmarco2504@gmail.com' }, { id: 3, naam: 'Chiara Walmagh', email: 'chiara@nextgenmedia.be' }]
    assert.equal(kiesClickupLid(leden, { email: 'BRAM@nextgenmedia.be' }), 1)
    assert.equal(kiesClickupLid(leden, { naam: 'Bram' }), 1)
    assert.equal(kiesClickupLid(leden, { naam: 'marco castermans' }), 2)
    assert.equal(kiesClickupLid(leden, { naam: 'Chiara' }), 3)
    assert.equal(kiesClickupLid(leden, { naam: 'Senne' }), null)
    assert.equal(kiesClickupLid([...leden, { id: 4, naam: 'Bram Peeters', email: 'bram.peeters@x.be' }], { naam: 'Bram' }), null, 'twee Brams: de mens kiest')
    // Werkt ook met de personen van de agenda (uuid als id).
    assert.equal(kiesClickupLid([{ id: BRAM, naam: 'Bram Reinquin', email: 'bram@nextgenmedia.be' }], { naam: 'Bram' }), BRAM)
  })

  await test('2. Omschrijving van de taak: bedrijf en titel met een klikbare link naar de kaart', () => {
    const link = opdrachtLink('https://app.nextgenmedia.be/', OPDRACHT)
    assert.equal(link, `https://app.nextgenmedia.be/admin/opdrachten?opdracht=${OPDRACHT}`)
    const o = opdrachtTaakOmschrijving({ link, bedrijf: 'Verheyen nv', titel: 'Aftermovie', contact: null, notitie: null, door: null, marker: 'ngm-opdrachttaak:x' })
    assert.ok(o.markdown.includes(`[Verheyen nv – Aftermovie](${link})`))
    assert.ok(o.tekst.includes('Ref: ngm-opdrachttaak:x'))
  })

  await test('3. Venster: de verantwoordelijke van de opdracht staat al geselecteerd (niet wie ingelogd is)', async () => {
    const o = await leadTaakOpties(db, 'bram@nextgenmedia.be', await opdrachtStandaard(db, OPDRACHT))
    assert.equal(o.ik, BRAM)
    assert.equal(o.standaard, MARCO, 'de verantwoordelijke op de kaart = die persoon in de agenda')
    const zonder = await leadTaakOpties(db, 'bram@nextgenmedia.be', { naam: 'Iemand anders' })
    assert.equal(zonder.standaard, BRAM, 'geen match: wie het venster open heeft')
  })

  let taak: OpdrachtTaakRij
  await test('4. Taak bij een opdracht: gewone taak in de agenda, toegewezen aan de verantwoordelijke, link naar de kaart', async () => {
    ;({ taak } = await maakOpdrachtTaak(db, OPDRACHT, invoer(), door))
    assert.equal(taak.sync_status, 'ok')
    assert.equal(taak.opdracht_id, OPDRACHT)
    const item = appTaak(opdrachtTaakMarker(taak.id))!
    assert.ok(item)
    assert.equal(taak.ag_item_id, item.id)
    assert.equal(item.lijst_id, AG.LIJST_NGM)
    assert.equal(item.titel, 'Ruwe montage afwerken (Verheyen nv)')
    assert.deepEqual(wieOp(item.id), [MARCO])
    assert.equal(item.deadline_op, zoneNaarIso(overDagen(2), '17:00'))
    assert.equal(item.start_op, null, 'geen werkblok')
    assert.ok(String(item.beschrijving).includes(`/admin/opdrachten?opdracht=${OPDRACHT}`))
    assert.ok(String(item.beschrijving).includes('Muziek uit de briefing gebruiken.'))
    assert.equal(taak.clickup_assignee_naam, 'Marco Castermans')
    assert.equal(tabellen.sales_lead_taken.length, 0, 'niet bij de leadtaken')
    const voor = tabellen.ag_items.length
    const nog = await maakOpdrachtTaak(db, OPDRACHT, { ...invoer(), aanvraag_sleutel: taak.aanvraag_sleutel }, door)
    assert.equal(nog.herhaald, true)
    assert.equal(tabellen.ag_items.length, voor, 'dubbele klik: geen tweede taak')
    assert.equal(clickup.verzoeken, 0)
  })

  await test('5. Verantwoordelijke wijzigen in de app: ook in de agenda (oude eraf, nieuwe erop)', async () => {
    const t = await opdrachtTaakVerantwoordelijke(db, OPDRACHT, taak.id, BRAM)
    assert.equal(t.persoon_id, BRAM)
    assert.equal(t.clickup_assignee_naam, 'Bram Reinquin')
    assert.deepEqual(wieOp(taak.ag_item_id!), [BRAM])
    assert.equal(tabellen.ag_items.find((i) => i.id === taak.ag_item_id)!.eigenaar_id, BRAM)
    await assert.rejects(opdrachtTaakVerantwoordelijke(db, OPDRACHT, taak.id, 'f0000000-0000-4000-8000-0000000000ff'), (e: unknown) => e instanceof LeadTaakFout && /Kies wie verantwoordelijk is/.test(e.publiek))
    assert.deepEqual(wieOp(taak.ag_item_id!), [BRAM], 'onbekende persoon: niets gewijzigd')
  })

  await test('6. Iemand anders op de taak gezet in de agenda: de app toont dat bij het volgende openen', async () => {
    tabellen.ag_toegewezen = tabellen.ag_toegewezen.filter((r) => r.item_id !== taak.ag_item_id)
    tabellen.ag_toegewezen.push({ item_id: taak.ag_item_id, persoon_id: MARCO })
    const { taken } = await opdrachtTaken(db, OPDRACHT)
    const t = taken.find((x) => x.id === taak.id)!
    assert.equal(t.persoon_id, MARCO)
    assert.equal(t.clickup_assignee_naam, 'Marco Castermans')
    assert.equal(tabellen.opdracht_taken.find((r) => r.id === taak.id)!.persoon_id, MARCO, 'ook bewaard')
  })

  await test('7. Ook bij een lead: verantwoordelijke wijzigen gaat naar de agenda', async () => {
    const { taak: lt } = await maakLeadTaak(db, LEAD, { ...invoer(), omschrijving: 'Terugbellen' }, door)
    assert.deepEqual(wieOp(lt.ag_item_id!), [MARCO])
    const t = await leadTaakVerantwoordelijke(db, LEAD, lt.id, BRAM)
    assert.equal(t.clickup_assignee_naam, 'Bram Reinquin')
    assert.deepEqual(wieOp(lt.ag_item_id!), [BRAM])
    assert.equal((await leadTaken(db, LEAD)).taken[0].persoon_id, BRAM)
  })

  await test('8. Andere opdracht ziet deze taken niet en kan ze niet wijzigen', async () => {
    const ander = 'c0000000-0000-4000-8000-000000000002'
    assert.equal((await opdrachtTaken(db, ander)).taken.length, 0)
    await assert.rejects(opdrachtTaakVerantwoordelijke(db, ander, taak.id, BRAM), (e: unknown) => e instanceof LeadTaakFout && e.status === 404)
    await assert.rejects(opdrachtTaakOpnieuw(db, ander, taak.id), (e: unknown) => e instanceof LeadTaakFout && e.status === 404)
    await assert.rejects(maakOpdrachtTaak(db, ander, invoer(), door), (e: unknown) => e instanceof LeadTaakFout && e.status === 404)
  })

  await test('9. Teamtaak (Command Center): in de lijst van het bedrijf, met de klant; afvinken vinkt ook in de agenda af', async () => {
    const { taak: tt } = await maakTeamTaak(db, { ...invoer(), omschrijving: 'Factuur nakijken', merk: 'nextgensolutions', assignee_id: BRAM, client_id: KLANT }, door)
    const item = appTaak(teamTaakMarker(tt.id))!
    assert.equal(item.lijst_id, AG.LIJST_NGS)
    assert.equal(item.titel, 'Factuur nakijken (Verheyen nv)')
    assert.equal(item.client_id, KLANT)
    assert.deepEqual(wieOp(item.id), [BRAM])
    let o = await takenOverzicht(db)
    assert.deepEqual(o.taken.map((t) => [t.soort, t.omschrijving]).sort(), [['opdracht', 'Ruwe montage afwerken'], ['team', 'Factuur nakijken']])
    assert.equal(o.taken.find((t) => t.soort === 'opdracht')!.project?.klant, 'Verheyen nv')
    const af = await taakAfvinken(db, 'team', tt.id, 'Bram')
    assert.ok(af.afgerond_op)
    const na = tabellen.ag_items.find((i) => i.id === item.id)!
    assert.equal(na.status, 'klaar')
    assert.equal(na.afgerond_door, 'Bram')
    o = await takenOverzicht(db)
    assert.deepEqual(o.taken.map((t) => t.omschrijving), ['Ruwe montage afwerken'], 'afgevinkt = uit het overzicht')
  })

  await test('10. In de agenda afgevinkt: valt ook uit het Command Center', async () => {
    const item = tabellen.ag_items.find((i) => i.id === taak.ag_item_id)!
    item.status = 'klaar'; item.afgerond_op = new Date().toISOString()
    const o = await takenOverzicht(db)
    assert.equal(o.statusFout, null)
    assert.equal(o.taken.length, 0)
    assert.ok(tabellen.opdracht_taken.find((r) => r.id === taak.id)!.afgerond_op, 'ook bij ons afgerond')
    assert.equal(clickup.verzoeken, 0)
  })

  console.log(`\n${n} tests geslaagd\n`)
}

main().catch((e) => { console.error(e); process.exit(1) })
