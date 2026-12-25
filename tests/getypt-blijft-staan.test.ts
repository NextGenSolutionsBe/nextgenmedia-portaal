// Wat iemand op een scherm typt, blijft staan: de komma in een getal, de notities van het weekoverleg en een
// reactie of reden die de server weigert.
// Uitvoeren: npx tsx --test tests/getypt-blijft-staan.test.ts
import { meldingen, nep, open, paden, server, vragen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
Object.assign(nep, {
  '@/components/admin/clickup-taken': { NieuweTaak: (p: any) => h('button', { onClick: p.onKlaar }, 'Taak bewaren') },
  '@/components/admin/deadline-verschuiven': { DeadlineVerschuiven: (p: any) => h('button', { onClick: p.onKlaar }, 'Deadline verschuiven') },
  '@/components/werkopdrachten/briefing': { Briefing: () => null },
  // De blokken rond de gegevens in het kaartvenster van de Pipeline.
  './kaart-activiteit': { KaartActiviteit: () => null, KaartTaken: () => null, useKaartTaken: () => ({ taken: [], setTaken: () => {}, statusFout: null, laad: () => {} }) },
  ...Object.fromEntries(['./klant-koppelen', './mail-opvolging', './voorstel-voorbereiden', '@/components/admin/offertes-bij', '@/components/werkopdrachten/bij-project', '@/components/admin/doorgeven-knop', '@/components/admin/doorverwezen-door', '@/components/admin/btw-opzoeken', '@/components/admin/klant-kiezer', '@/components/admin/persoon-foto'].map((m) => [m, new Proxy({}, { get: () => () => null })])),
})
Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {} } })
const { RitmeClient } = require('../app/admin/ritme/ritme-client') as typeof import('../app/admin/ritme/ritme-client')
const { RapportVenster } = require('../app/admin/nextgensolutions/rapport') as typeof import('../app/admin/nextgensolutions/rapport')
const { FactuurVoorstellen } = require('../app/admin/contracts/[id]/factuur-voorstellen') as typeof import('../app/admin/contracts/[id]/factuur-voorstellen')
const { DossierClient } = require('../app/admin/personeel/[id]/dossier-client') as typeof import('../app/admin/personeel/[id]/dossier-client')
const { Detail } = require('../app/admin/werkopdrachten/[id]/detail') as typeof import('../app/admin/werkopdrachten/[id]/detail')
const { OpdrachtVenster } = require('../app/admin/opdrachten/opdracht-venster') as typeof import('../app/admin/opdrachten/opdracht-venster')
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
import { CIJFERS, leesScorecard, OVERLEG_AGENDA, weken } from '../lib/ritme/model'
import { formatEuro } from '../lib/utils'

const niets = () => {}
/** De laatste vraag aan de server met deze actie. */
const gestuurd = (actie: string) => vragen.findLast((v) => v.body?.actie === actie || v.body?.action === actie)?.body
const GETALLEN = [['1,5', 1.5], ['0,5', 0.5], ['86,88', 86.88], ['1250,50', 1250.5], ['1.250,50', 1250.5], ['12.5', 12.5]] as const

beforeEach(() => { meldingen.length = 0; paden.length = 0; vragen.length = 0; server.zoek = ''; server.antwoord = () => ({}) })

// ── Een kommagetal typen ─────────────────────────────────────────────────────

test('auditrapport: uren per week', async () => {
  const deal = { id: 'd', bedrijf: 'Test', rapport_afgerond_op: null, audit_notities: null, briefing_notities: null }
  const proces = { id: 'p', naam: 'Offertes', betrokkenen: [{ naam: 'Verkoper', uren: 4 }], uren_per_week: 4, notitie: null, workflow_id: 'w', volgorde: 0 }
  server.antwoord = () => ({ deal, processen: [proces], workflows: [], prijzen: STANDAARD_WERKING.prijzen })
  const s = await open(h(RapportVenster, { dealId: 'd', onSluit: niets }))
  for (const [getypt, getal] of GETALLEN) {
    assert.equal(await s.typ('Uren per week', getypt), getypt)
    await s.klik('Bewaren')
    assert.deepEqual(gestuurd('proces.wijzig').betrokkenen, [{ naam: 'Verkoper', uren: getal }], getypt)
  }
})

test('auditrapport: het scherm rekent met prijs en uren zoals getypt, en stuurt de tekst zelf', async () => {
  const deal = { id: 'd', bedrijf: 'Test', rapport_afgerond_op: null, audit_notities: null, briefing_notities: null }
  const workflow = { id: 'w', naam: 'Portaal', oplossing: null, soort: 'tijd', geschatte_uren: null, marktcheck: null, interface_of_logboek: true, maat: 'klein', prijs: null, prijs_reden: null, volgorde: 0 }
  const toon = (x: object) => { server.antwoord = () => ({ deal, processen: [], workflows: [{ ...workflow, ...x }], prijzen: { ...STANDAARD_WERKING.prijzen, andere_uurprijs: 100 } }); return open(h(RapportVenster, { dealId: 'd', onSluit: niets })) }
  const klein = await toon({})
  await klein.typ('Vaste prijs (excl. btw)', '3.000')
  assert.doesNotMatch(klein.tekst(), /Waarom buiten de vork/)
  await klein.typ('Vaste prijs (excl. btw)', '12.500,50')
  assert.match(klein.tekst(), /Waarom buiten de vork/)
  await klein.typ('Waarom buiten de vork', 'Afgesproken met de klant')
  await klein.klik('Bewaren')
  assert.equal(gestuurd('workflow.wijzig').prijs, '12.500,50')

  const project = await toon({ soort: 'andere_waarde', maat: null })
  await project.typ('Geschatte uren werk', '12,5')
  assert.match(project.tekst(), /12,5 u × €\s?100 = €\s?1\.250/)
  await project.klik('Bewaren')
  assert.equal(gestuurd('workflow.wijzig').geschatte_uren, '12,5')
})

test('factuurvoorstellen: bedrag en btw, in de afspraken en per factuur', async () => {
  const afspraken = { dienst: 'Social media', klant: 'Test', start: '2027-01-01', frequentie: 'eenmalig', duurMaanden: null, bedrag: 100, btwPct: 21, moment: 'eerste' }
  server.antwoord = (v) => v.body ? { aangemaakt: 1, bestaand: {} } : { contract: { id: 'c', title: null, start_date: null, end_date: null, signed_at: null, waarde: null }, klant: null, velden: {}, afspraken, bron: {}, bestaand: {}, aiBeschikbaar: false }
  for (const [getypt, getal] of GETALLEN) {
    const s = await open(h(FactuurVoorstellen, { contractId: 'c', waarde: null, onSluit: niets, onBevestigd: niets }))
    assert.equal(await s.typ('Bedrag excl. btw', getypt), getypt)
    await s.klik('Voorstellen maken')
    assert.equal(s.waarde('Bedrag excl.').replace(',', '.'), String(getal))
    assert.equal(await s.typ('Btw %', '5,5'), '5,5')
    await s.klik('1 voorstel bevestigen')
    const [rij] = gestuurd('bevestigen').voorstellen
    assert.deepEqual([rij.bedrag_excl, rij.btw_pct], [getal, 5.5], getypt)
  }
})

test('personeel: bijkomende kosten bij een tarief', async () => {
  server.zoek = 'tab=tarief'
  const medewerker = { id: 'm', voornaam: 'Test', achternaam: null, type: 'student', actief: true, account_status: 'geen' }
  server.antwoord = () => ({ medewerker, gevoelig: null, documenten: [], verborgenDocumenten: 0, tarieven: [], logboek: [], magFinancieel: true, magGevoelig: false, intern: { gekoppeld: null, kandidaat: null } })
  for (const [getypt, getal] of GETALLEN) {
    const s = await open(h(DossierClient, { id: 'm' }))
    await s.typ('Bedrag per uur (€)', '14')
    await s.klik('+ Werkgeversbijdragen')
    assert.equal(await s.typ('Waarde', getypt), getypt)
    await s.klik('Tarief bewaren')
    const { body } = vragen.findLast((v) => v.url.endsWith('/tarieven') && v.body)!
    assert.deepEqual([body.basis_uur, body.lijnen.map((l: any) => l.waarde)], [14, [getal]], getypt)
  }
})

test('scorecard: het doel van een cijfer, ook weer leeg te maken', async () => {
  server.antwoord = () => ({ weken: weken('2026-12-25', 13), rijen: [], instellingen: leesScorecard({}) })
  const s = await open(h(RitmeClient, { start: 'scorecard' }))
  const cijfer = CIJFERS.find((c) => c.key === 'gefactureerd')!
  for (const [getypt, getal] of [...GETALLEN, ['', null]] as const) {
    await s.klik('Eigenaars en doelen')
    assert.equal(await s.typ(`Doel ${cijfer.label}`, getypt), getypt)
    await s.klik('Bewaren')
    assert.equal(gestuurd('scorecard.instellingen').instellingen.gefactureerd.doel, getal, getypt)
  }
})

test('kaartvenster: de samenvatting toont het bedrag zoals getypt, de server krijgt de tekst zelf', async () => {
  const o = { id: 'k', titel: 'Website', client_id: null, klant_vrij: 'Test', status: 'open', merk: 'nextgenmedia', diensten: [], verantwoordelijke: 'Bram', bedrag_excl: null, waarde: null, created_at: '2026-12-01' }
  const props: any = { o, nieuwKolom: 'opvolging', klanten: [], contracten: [], facturen: [], namen: [], ik: null, onClose: niets, onOpgeslagen: niets, onVerplaats: niets, onStap: niets, onVerwijder: niets, onKlantNieuw: niets }
  const s = await open(h(OpdrachtVenster, props))
  for (const [getypt, bedrag] of [['4.950', 4950], ['4.950,50', 4950.5], ['12.50', 12.5]] as const) {
    await s.klik('Gegevens') // open
    assert.equal(await s.typ('Waarde excl. btw', getypt), getypt)
    await s.klik('Gegevens') // dicht: één regel met wat erin staat
    assert.ok(s.knoppen().includes(`Gegevens${formatEuro(bedrag)}`), getypt)
    await s.klik('Bewaren')
    assert.equal(vragen.findLast((v) => v.url === '/api/admin/opdrachten')!.body.bedrag_excl, getypt)
  }
})

// ── Beslissing: groot of klein ───────────────────────────────────────────────

test('nieuwe beslissing: het venster zegt groot bij 5.000 en voorspelt niets bij een onleesbaar bedrag', async () => {
  server.antwoord = () => ({ beslissingen: [], ik: 'An', domeinen: { media: 'An' }, drempel: 1000 })
  const s = await open(h(RitmeClient, { start: 'beslissingen' }))
  await s.klik('Beslissing')
  await s.typ('Domein', 'media')
  for (const [getypt, knop] of [['250,50', 'Beslissen'], ['5.000', 'Voorleggen aan de drie'], ['5.000,00', 'Voorleggen aan de drie'], ['12 500', 'Voorleggen aan de drie'], ['', 'Beslissen']]) {
    await s.typ('Bedrag', getypt)
    assert.ok(s.knoppen().includes(knop), `"${getypt}": ${s.knoppen().at(-1)}`)
  }
  await s.typ('Bedrag', '5.000 euro')
  assert.match(s.tekst(), /Dat bedrag begrijpen we niet/)
  assert.doesNotMatch(s.tekst(), /Klein en jouw domein|Groot: jullie/)
  assert.ok(s.knoppen().includes('Voorleggen'))
  await s.klik('Voorleggen')
  assert.equal(gestuurd('beslissing.nieuw').bedrag, '5.000 euro') // de server weigert het
})

// ── Notities van het weekoverleg ─────────────────────────────────────────────

const actie = { id: 'a', tekst: 'Offerte nabellen', wie: 'An', aan_wie: null, tegen: null, klaar: false }
const punt = OVERLEG_AGENDA.find((a) => !a.optioneel && !['scorecard', 'beslissingen'].includes(a.key))!
/** Het weekoverleg met één actiepunt; bewaren zet de notities op de server. */
async function weekoverleg(notities: Record<string, string> = {}) {
  server.antwoord = ({ url, body }) => {
    if (body?.notities) Object.assign(notities, body.notities)
    const week = body?.week ?? new URL(url, 'https://app.test').searchParams.get('week')
    const overleg = { week, notities: { ...notities }, acties: [{ ...actie, tegen: '2099-01-01' }], aanwezig: [], afgesloten_op: null, bijgewerkt_door: null }
    // Ook wat de andere blokken op dit scherm vragen (scorecard, beslissingen, mensen, gebroken afspraken).
    return { overleg, vorige: null, metTaak: [], moment: { dag: 1, van: '09:00', duur_min: 60, reeks_id: null }, weken: [], rijen: [], beslissingen: [], mensen: [], lijst: [] }
  }
  return { s: await open(h(RitmeClient, { start: 'overleg' })), notities }
}

test('weekoverleg: een taak, een deadline of het vaste moment laat de getypte notities staan', async () => {
  for (const stappen of [['Taak', 'Taak bewaren'], ['Deadline verschuiven'], ['Vast moment instellen']]) {
    const { s, notities } = await weekoverleg()
    await s.typ(punt.label, 'Nieuwe klant: starten in maart')
    const geladen = vragen.length
    for (const knop of stappen) await s.klik(knop)
    assert.ok(vragen.slice(geladen).some((v) => v.url.includes('deel=overleg')), 'het overleg is opnieuw geladen')
    assert.equal(s.waarde(punt.label), 'Nieuwe klant: starten in maart', stappen[0])
    // Nog niet bewaard: de knop blijft werken.
    await s.klik('Notities bewaren')
    assert.equal(notities[punt.key], 'Nieuwe klant: starten in maart')
  }
})

test('weekoverleg: een andere week toont haar eigen notities', async () => {
  const { s, notities } = await weekoverleg()
  await s.typ(punt.label, 'Van deze week')
  notities[punt.key] = 'Van vorige week'
  await s.klik('Vorige week')
  assert.equal(s.waarde(punt.label), 'Van vorige week')
})

// ── De server weigert ────────────────────────────────────────────────────────

test('beslissingen: een geweigerde reactie blijft staan, een geplaatste gaat weg', async () => {
  const b = { id: 'b', titel: 'Nieuwe camera', toelichting: null, uitleg: 'Stuk', bedrijf: null, voorgesteld_door: 'An', status: 'open', beslist_op: null, created_at: '2026-12-01', domein: 'media', eigenaar: 'An', stemmen: [], reacties: [] }
  let weiger = true
  server.antwoord = (v) => (v.body && weiger ? new Error('Even niet bereikbaar.') : { beslissingen: [b], ik: 'Bo', domeinen: {}, drempel: 1000 })
  const s = await open(h(RitmeClient, { start: 'beslissingen' }))
  await s.typ('Reageren', 'Eerst twee offertes vragen')
  await s.klik('Plaatsen')
  assert.deepEqual([s.waarde('Reageren'), meldingen.at(-1)], ['Eerst twee offertes vragen', 'fout: Even niet bereikbaar.'])
  weiger = false
  await s.klik('Plaatsen')
  assert.deepEqual([s.waarde('Reageren'), gestuurd('beslissing.reactie').tekst], ['', 'Eerst twee offertes vragen'])
})

test('werkopdracht: een geweigerde reden blijft staan en je gaat pas weg als het archiveren lukte', async () => {
  const veld = 'Nog niet goed? Zeg wat er nog moet gebeuren…'
  const wo = { id: 'o', titel: 'Video', status: 'opgeleverd', prioriteit: 'normaal', briefing: null, briefing_json: null, doel: null, deliverables: null, werkwijze: null, start_op: null, deadline_op: null, geschatte_uren: null, interne_notitie: null, aangemaakt_door: null, opgeleverd_op: '2026-12-01T10:00:00Z', opgeleverd_door: null, oplever_notitie: null, afgerond_op: null, verwijderd_op: null, links: [] }
  let weiger = true
  server.antwoord = (v) => (v.body && weiger ? new Error('Deze opdracht staat niet meer op opgeleverd.') : { wo, klant: null, project: null, contract: null, mensen: [], fases: [], taken: [], bestanden: [], uren: [], events: [], medewerkers: [], updates: [] })
  const s = await open(h(Detail, { id: 'o', magAanpassen: true }))
  await s.typ(veld, 'Het logo ontbreekt nog')
  await s.klik('Terugsturen')
  await s.klik('Archiveren')
  assert.deepEqual([s.waarde(veld), paden, meldingen], ['Het logo ontbreekt nog', [], Array(2).fill('fout: Deze opdracht staat niet meer op opgeleverd.')])
  weiger = false
  await s.klik('Terugsturen')
  assert.deepEqual([s.waarde(veld), gestuurd('terugsturen').reden, paden], ['', 'Het logo ontbreekt nog', []])
  await s.klik('Archiveren')
  assert.deepEqual(paden, ['/admin/werkopdrachten'])
})
