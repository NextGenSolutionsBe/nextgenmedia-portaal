// Pipeline — taken bij een lead: een gewone taak in de Agenda van de app (sinds
// versie 3, 28 nov 2026: ClickUp is weg), in de lijst van NextGenMedia of
// NextGenSolutions, met een link naar de lead. Echte code
// (lib/sales/lead-taken*.ts, lib/agenda/app-taken-server.ts) tegen een
// nagebootste databank; er gaat niets meer naar ClickUp.
//
//   npx tsx tests/lead-taken.test.ts

import { tabellen, nepDb, clickup, dbStoring, agendaKlaarzetten, appTaak, wieOp, AG } from './hulp-meetings-nep'
import assert from 'node:assert/strict'
import { valideerLeadTaak, leadLink, leadTaakNaam, leadTaakOmschrijving, leadTaakMarker, statusToon } from '../lib/sales/lead-taken'
import { maakLeadTaak, leadTaakOpnieuw, leadTaken, leadTaakOpties, LeadTaakFout, type LeadTaakRij } from '../lib/sales/lead-taken-server'
import { agendaBezetVoor } from '../lib/agenda/bezet-server'
import { zoneNaarIso } from '../lib/meetings/model'

let n = 0
const test = async (naam: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log(`  ✓ ${naam}`) }
const db = nepDb as never
process.env.NEXT_PUBLIC_SITE_URL = 'https://app.nextgenmedia.be'

const LEAD = 'b0000000-0000-4000-8000-000000000001'
tabellen.sales_leads = [{ id: LEAD, sales_companies: { name: 'Bakkerij Peeters' }, sales_contacts: { name: 'Ann Peeters' } }]
tabellen.sales_lead_taken = []
tabellen.sales_pipelines.push(
  { id: 'p-ngm', key: 'nextgenmedia', name: 'NextGenMedia', clickup_list_id: 'L-NGM', ag_lijst_id: AG.LIJST_NGM },
  { id: 'p-ngs', key: 'nextgensolutions', name: 'NextGenSolutions', clickup_list_id: 'L-NGS', ag_lijst_id: AG.LIJST_NGS },
)
agendaKlaarzetten()
const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const overDagen = (d: number) => new Date(Date.now() + d * 86400e3).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const door = { userId: null, email: 'bram@nextgenmedia.be' }
const invoer = (extra: Record<string, unknown> = {}) => ({ aanvraag_sleutel: crypto.randomUUID(), omschrijving: 'Offerte opmaken voor de website', deadline: overDagen(3), notitie: 'Ze willen vooral een webshop.\nBudget rond 5000 euro.', assignee_id: AG.MARCO, merk: 'nextgensolutions', ...extra })
const ONBEKEND = 'f0000000-0000-4000-8000-0000000000ff'

async function main() {
  console.log('\nPipeline — taken bij een lead\n')

  await test('1. Omschrijving, deadline (niet in het verleden), persoon uit de agenda en bedrijf zijn verplicht; notitie optioneel', () => {
    assert.equal(valideerLeadTaak({}, vandaag).ok, false)
    assert.match((valideerLeadTaak({ omschrijving: 'X y', deadline: '2020-01-01', assignee_id: AG.BRAM, merk: 'nextgenmedia' }, vandaag) as { fout: string }).fout, /verleden/)
    assert.match((valideerLeadTaak({ omschrijving: 'Bellen', deadline: vandaag, merk: 'nextgenmedia' }, vandaag) as { fout: string }).fout, /Kies wie de taak doet/)
    assert.match((valideerLeadTaak({ omschrijving: 'Bellen', deadline: vandaag, assignee_id: 5, merk: 'nextgenmedia' }, vandaag) as { fout: string }).fout, /Kies wie de taak doet/, 'een oud ClickUp-lid (getal) is geen persoon uit de agenda')
    assert.match((valideerLeadTaak({ omschrijving: 'Bellen', deadline: vandaag, assignee_id: AG.BRAM, merk: 'ander' }, vandaag) as { fout: string }).fout, /NextGenMedia of NextGenSolutions/)
    const v = valideerLeadTaak({ omschrijving: '  Bellen   terug ', deadline: vandaag, assignee_id: ` ${AG.BRAM} `, merk: 'nextgenmedia' }, vandaag)
    assert.deepEqual(v, { ok: true, waarde: { omschrijving: 'Bellen terug', deadline: vandaag, notitie: null, assigneeId: AG.BRAM, merk: 'nextgenmedia' } })
  })

  await test('2. Omschrijving van de taak: klikbare link naar de lead, contact, notitie en referentie', () => {
    const link = leadLink('https://app.nextgenmedia.be/', LEAD)
    assert.equal(link, `https://app.nextgenmedia.be/admin/sales/pipeline?lead=${LEAD}`)
    const o = leadTaakOmschrijving({ link, bedrijf: 'Bakkerij [Peeters]', contact: 'Ann', notitie: 'Let op *dit*', door: 'bram@nextgenmedia.be', marker: 'ngm-leadtaak:x' })
    assert.match(o.tekst, new RegExp(`^Lead in de pipeline: ${link.replace(/[?.]/g, '\\$&')}$`, 'm'))
    assert.ok(o.markdown.includes(`[Bakkerij \\[Peeters\\]](${link})`))
    assert.ok(o.markdown.includes('Let op \\*dit\\*'))
    assert.ok(o.tekst.includes('Ref: ngm-leadtaak:x'))
    assert.equal(leadTaakNaam('Offerte opmaken', 'Bakkerij Peeters'), 'Offerte opmaken (Bakkerij Peeters)')
    assert.equal(leadTaakNaam('Bakkerij Peeters terugbellen', 'Bakkerij Peeters'), 'Bakkerij Peeters terugbellen')
  })

  await test('3. Keuzes: de personen van de agenda, beide lijsten, en wie ingelogd is staat al geselecteerd', async () => {
    const o = await leadTaakOpties(db, 'Bram@NextGenMedia.be')
    assert.equal(o.ingesteld, true)
    assert.deepEqual(o.leden.map((l) => l.naam), ['Bram Reinquin', 'Chiara Walmagh', 'Marco Castermans'])
    assert.deepEqual(o.lijsten.map((l) => [l.merk, l.ok]), [['nextgenmedia', true], ['nextgensolutions', true]])
    assert.equal(o.ik, AG.BRAM)
    assert.equal(o.standaard, AG.BRAM, 'zonder verantwoordelijke: wie het venster open heeft')
    // Wie geen account heeft (of niet meer actief is) staat er niet bij.
    tabellen.ag_personen.push({ id: ONBEKEND, user_id: null, naam: 'Oud ClickUp-lid', email: null, actief: true }, { id: crypto.randomUUID(), user_id: 'u-weg', naam: 'Vertrokken', email: null, actief: false })
    assert.deepEqual((await leadTaakOpties(db)).leden.map((l) => l.naam), ['Bram Reinquin', 'Chiara Walmagh', 'Marco Castermans'])
    tabellen.ag_personen = tabellen.ag_personen.filter((p) => [AG.BRAM, AG.MARCO, AG.CHIARA].includes(p.id))
  })

  let eerste: LeadTaakRij
  await test('4. Taak aanmaken: gewone taak in de lijst van NextGenSolutions, toegewezen, deadline om 17:00 zonder werkblok, link naar de lead', async () => {
    const { taak } = await maakLeadTaak(db, LEAD, invoer(), door)
    eerste = taak
    assert.equal(taak.sync_status, 'ok')
    const item = appTaak(leadTaakMarker(taak.id))!
    assert.ok(item, 'de taak staat in de agenda met een vaste terugverwijzing')
    assert.equal(taak.ag_item_id, item.id)
    assert.equal(item.soort, 'taak')
    assert.equal(item.status, 'open')
    assert.equal(item.lijst_id, AG.LIJST_NGS)
    assert.equal(item.titel, 'Offerte opmaken voor de website (Bakkerij Peeters)')
    assert.deepEqual(wieOp(item.id), [AG.MARCO])
    assert.equal(item.eigenaar_id, AG.MARCO)
    assert.equal(item.deadline_op, zoneNaarIso(overDagen(3), '17:00'), 'deadline om 17:00 Belgische tijd')
    assert.equal(item.start_op, null, 'geen werkblok: niet in het rooster')
    assert.equal(item.eind_op, null)
    assert.equal(item.gemaakt_door, 'bram@nextgenmedia.be')
    assert.ok(String(item.beschrijving).includes(`(https://app.nextgenmedia.be/admin/sales/pipeline?lead=${LEAD})`))
    assert.ok(String(item.beschrijving).includes('Budget rond 5000 euro.'))
    assert.doesNotMatch(String(item.beschrijving), /Ref: /, 'de referentie zit in bron_ref, niet in de tekst')
    assert.equal(taak.clickup_url, `/admin/agenda?item=${item.id}`)
    assert.equal(taak.clickup_status, 'open')
    assert.equal(taak.persoon_id, AG.MARCO)
    assert.equal(taak.clickup_assignee_naam, 'Marco Castermans')
    assert.equal(taak.clickup_task_id ?? null, null, 'geen ClickUp-taak')
    // Een taak met enkel een deadline houdt niemand bezet (Calendar, klantboeking).
    assert.deepEqual(await agendaBezetVoor(db, AG.MARCO, Date.now(), Date.now() + 10 * 86400e3), [])
    assert.equal(clickup.verzoeken, 0, 'niets naar ClickUp')
  })

  await test('5. Dubbele klik: zelfde aanvraag geeft dezelfde taak, geen tweede in de agenda', async () => {
    const voor = tabellen.ag_items.length
    const r = await maakLeadTaak(db, LEAD, { ...invoer(), aanvraag_sleutel: eerste.aanvraag_sleutel }, door)
    assert.equal(r.herhaald, true)
    assert.equal(r.taak.id, eerste.id)
    assert.equal(tabellen.ag_items.length, voor)
  })

  await test('6. Onbekende persoon (niet in de agenda): geweigerd, niets aangemaakt', async () => {
    const items = tabellen.ag_items.length, rijen = tabellen.sales_lead_taken.length
    await assert.rejects(maakLeadTaak(db, LEAD, invoer({ assignee_id: ONBEKEND }), door), (e: unknown) => e instanceof LeadTaakFout && /niet \(meer\) in de agenda/.test(e.publiek))
    assert.equal(tabellen.ag_items.length, items)
    assert.equal(tabellen.sales_lead_taken.length, rijen)
  })

  await test('7. Antwoord van de agenda verloren: taak gemarkeerd, opnieuw proberen vindt dezelfde taak terug (geen dubbel)', async () => {
    dbStoring.verliesAntwoord.add('ag_items')
    const voor = tabellen.ag_items.length
    const { taak } = await maakLeadTaak(db, LEAD, invoer({ merk: 'nextgenmedia', omschrijving: 'Terugbellen na de demo' }), door)
    assert.equal(taak.sync_status, 'fout')
    assert.equal(taak.ag_item_id ?? null, null)
    assert.equal(tabellen.ag_items.length, voor + 1, 'de taak kwam wel in de agenda')
    const x = await leadTaakOpnieuw(db, LEAD, taak.id)
    assert.equal(x.sync_status, 'ok')
    assert.equal(tabellen.ag_items.length, voor + 1, 'teruggevonden op de terugverwijzing, niet opnieuw aangemaakt')
    assert.equal(x.ag_item_id, appTaak(leadTaakMarker(taak.id))!.id)
    assert.equal(appTaak(leadTaakMarker(taak.id))!.lijst_id, AG.LIJST_NGM)
    assert.equal((await leadTaakOpnieuw(db, LEAD, taak.id)).ag_item_id, x.ag_item_id, 'al in orde: niets meer te doen')
  })

  await test('8. Lijst: ingesteld per bedrijf, anders de lijst met de naam van het bedrijf in diens map; niets gevonden = het venster zegt het', async () => {
    const ngs = tabellen.sales_pipelines.find((p) => p.key === 'nextgensolutions')!
    const EIGEN = crypto.randomUUID()
    tabellen.ag_lijsten.push({ id: EIGEN, naam: 'Opvolging Solutions', map_id: AG.MAP_NGS, volgorde: 5, verwijderd_op: null })
    ngs.ag_lijst_id = EIGEN
    const a = await maakLeadTaak(db, LEAD, invoer({ omschrijving: 'Contract nalezen' }), door)
    assert.equal(appTaak(leadTaakMarker(a.taak.id))!.lijst_id, EIGEN, 'de ingestelde lijst')
    // Ingestelde lijst in de prullenbak (of niet ingesteld): de lijst "NextGenSolutions" in de map NextGenSolutions.
    tabellen.ag_lijsten.find((l) => l.id === EIGEN)!.verwijderd_op = new Date().toISOString()
    const b = await maakLeadTaak(db, LEAD, invoer({ omschrijving: 'Demo voorbereiden' }), door)
    assert.equal(appTaak(leadTaakMarker(b.taak.id))!.lijst_id, AG.LIJST_NGS)
    // Geen lijst en geen map: het venster weet het vooraf, met wat er moet gebeuren.
    ngs.ag_lijst_id = null
    const map = tabellen.ag_mappen.find((m) => m.id === AG.MAP_NGS)!
    map.verwijderd_op = new Date().toISOString()
    const o = await leadTaakOpties(db)
    const l = o.lijsten.find((x) => x.merk === 'nextgensolutions')!
    assert.equal(l.ok, false)
    assert.match(String(l.probleem), /geen lijst in de Agenda voor NextGenSolutions.*Projecten → Instellingen/)
    assert.equal(o.lijsten.find((x) => x.merk === 'nextgenmedia')!.ok, true)
    map.verwijderd_op = null
    ngs.ag_lijst_id = AG.LIJST_NGS
    assert.equal((await leadTaakOpties(db)).lijsten.find((x) => x.merk === 'nextgensolutions')!.ok, true)
    assert.equal(clickup.verzoeken, 0)
  })

  await test('9. Leadfiche toont de stand zoals de agenda ze nu heeft (afgevinkt, verwijderd)', async () => {
    const item = tabellen.ag_items.find((i) => i.id === eerste.ag_item_id)!
    item.status = 'klaar'; item.afgerond_op = new Date().toISOString()
    let { taken, statusFout } = await leadTaken(db, LEAD)
    assert.equal(statusFout, null)
    const t = taken.find((x) => x.id === eerste.id)!
    assert.equal(t.clickup_status, 'klaar')
    assert.equal(t.clickup_status_type, 'closed')
    assert.ok(t.afgerond_op, 'afgevinkt in de agenda = ook hier af')
    assert.deepEqual(statusToon(t), { label: 'klaar', toon: 'ok' })
    assert.ok(tabellen.sales_lead_taken.find((r) => r.id === eerste.id)!.afgerond_op, 'ook bewaard')
    item.verwijderd_op = new Date().toISOString()
    ;({ taken } = await leadTaken(db, LEAD))
    assert.equal(statusToon(taken.find((x) => x.id === eerste.id)!).label, 'Verwijderd in de agenda')
    assert.equal(taken.length, 4)
  })

  await test('10. Andere lead ziet deze taken niet; opnieuw proberen op een andere lead kan niet', async () => {
    const ander = 'b0000000-0000-4000-8000-000000000002'
    assert.equal((await leadTaken(db, ander)).taken.length, 0)
    await assert.rejects(leadTaakOpnieuw(db, ander, eerste.id), (e: unknown) => e instanceof LeadTaakFout && e.status === 404)
  })

  await test('11. Taak van vóór versie 3 (in ClickUp gemaakt): vindt haar kopie in de agenda op het ClickUp-id', async () => {
    const LEAD2 = 'b0000000-0000-4000-8000-000000000003'
    tabellen.sales_leads.push({ id: LEAD2, sales_companies: { name: 'Garage Janssens' }, sales_contacts: null })
    const kopie = { id: crypto.randomUUID(), titel: 'Bellen (Garage Janssens)', status: 'open', clickup_id: 'cu-oud', verwijderd_op: null, afgerond_op: null, deadline_op: zoneNaarIso(overDagen(5), '12:00') }
    tabellen.ag_items.push(kopie)
    tabellen.ag_toegewezen.push({ item_id: kopie.id, persoon_id: AG.CHIARA })
    tabellen.sales_lead_taken.push({ id: crypto.randomUUID(), lead_id: LEAD2, aanvraag_sleutel: crypto.randomUUID(), omschrijving: 'Bellen', merk: 'nextgenmedia', deadline: overDagen(4),
      clickup_task_id: 'cu-oud', clickup_url: 'https://app.clickup.com/t/cu-oud', clickup_status: 'open', clickup_status_type: 'open', sync_status: 'ok', ag_item_id: null, created_at: new Date().toISOString() })
    const [t] = (await leadTaken(db, LEAD2)).taken
    assert.equal(t.ag_item_id, kopie.id)
    assert.equal(t.clickup_url, `/admin/agenda?item=${kopie.id}`)
    assert.equal(t.clickup_assignee_naam, 'Chiara Walmagh', 'wie in de agenda op de taak staat')
    assert.equal(t.deadline, overDagen(5), 'de deadline uit de agenda')
    assert.equal(tabellen.sales_lead_taken.find((r) => r.lead_id === LEAD2)!.ag_item_id, kopie.id, 'koppeling bewaard')
    assert.equal(clickup.verzoeken, 0)
  })

  console.log(`\n${n} tests geslaagd\n`)
}

main().catch((e) => { console.error(e); process.exit(1) })
