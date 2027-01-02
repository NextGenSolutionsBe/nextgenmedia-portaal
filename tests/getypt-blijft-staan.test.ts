// Wat iemand op een scherm typt, blijft staan: de komma in een getal, de notities van het weekoverleg en wat
// de server weigert (een reactie, een reden, een link, een fase).
// Uitvoeren: npx tsx --test tests/getypt-blijft-staan.test.ts
import { meldingen, nep, open, paden, server, vragen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, useState } from 'react'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
Object.assign(nep, {
  '@/components/admin/clickup-taken': { NieuweTaak: (p: any) => h('button', { onClick: p.onKlaar }, 'Taak bewaren') },
  '@/components/admin/deadline-verschuiven': { DeadlineVerschuiven: (p: any) => h('button', { onClick: p.onKlaar }, 'Deadline verschuiven') },
  '@/components/werkopdrachten/briefing': { Briefing: () => null },
  './prijs-toevoegen': { TeBeoordelen: () => null, PrijsToevoegen: (p: any) => h('button', { onClick: p.onUitgebreid }, 'Uitgebreid') },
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
const { ArtikelVenster } = require('../app/admin/invoices/artikel-venster') as typeof import('../app/admin/invoices/artikel-venster')
const { VestingClient } = require('../app/admin/vesting/vesting-client') as typeof import('../app/admin/vesting/vesting-client')
const { OnboardingVenster } = require('../app/admin/instellingen/medewerkers-fase4') as typeof import('../app/admin/instellingen/medewerkers-fase4')
const { Fases } = require('../components/werkopdrachten/onderdelen') as typeof import('../components/werkopdrachten/onderdelen')
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
import { CIJFERS, leesScorecard, maandagVan, OVERLEG_AGENDA, weken } from '../lib/ritme/model'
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

test('achter een ingevulde 0 typen geeft het getypte bedrag, op een factuur en in een factuurvoorstel', async () => {
  const afspraken = { dienst: 'Social media', klant: 'Test', start: '2027-01-01', frequentie: 'maandelijks', duurMaanden: 1, bedrag: 100, btwPct: 21, moment: 'eerste' }
  server.antwoord = (v) => v.body ? { aangemaakt: 1, bestaand: {} } : { contract: { id: 'c', title: null, start_date: null, end_date: null, signed_at: null, waarde: null }, klant: null, velden: {}, afspraken, bron: {}, bestaand: {}, aiBeschikbaar: false }
  for (const [getypt, getal] of [['1.250', 1250], ['12.500', 12500], ['1.250,50', 1250.5], ['86,88', 86.88], [',5', 0.5]] as const) {
    let regel: any
    const artikel = await open(h(ArtikelVenster, { regel: null, btw: 21, artikelen: [], onArtikel: niets, onBewaar: (r: any) => { regel = r }, onSluit: niets }))
    await artikel.typ('Naam van het artikel', 'Shoot')
    assert.equal(await artikel.typErachter('Prijs per eenheid excl. btw', getypt), `0${getypt}`)
    await artikel.klik('Toevoegen')
    assert.equal(regel.prijs_excl, getal, getypt)

    const s = await open(h(FactuurVoorstellen, { contractId: 'c', waarde: null, onSluit: niets, onBevestigd: niets }))
    await s.klik('Voorstellen maken')
    await s.klik('Voorstel verwijderen')
    await s.klik('Voorstel toevoegen')
    await s.typErachter('Bedrag excl.', getypt)
    await s.klik('1 voorstel bevestigen')
    assert.deepEqual(gestuurd('bevestigen').voorstellen.map((x: any) => x.bedrag_excl), [getal], getypt)
  }
})

test('vesting: het venster rekent met een bedrag zoals de server het leest', async () => {
  const s = await open(h(VestingClient, { instellingenRij: null, contractRijen: [], wamRijen: [], kostRijen: [], oudeRegistraties: [] }))
  await s.klik('Prijs toevoegen')
  await s.klik('Uitgebreid')
  const toont = (totaal: number, netto: number) => s.tekst().includes(`Totaal${formatEuro(totaal)}Netto kwalificerend${formatEuro(netto)}`)
  await s.typ('Duur (maanden)', '12')
  await s.typ('Maandbedrag', '4.950')
  await s.typErachter('Uitgesloten kosten (€)', '2.000') // er staat al een 0
  assert.ok(toont(59400, 57400))
  for (const [maand, kosten, totaal, netto] of [['4950', '2000', 59400, 57400], ['4.950,50', '2.000,50', 59406, 57405.5], ['979,5', '12,5', 11754, 11741.5]] as const) {
    await s.typ('Maandbedrag', maand)
    await s.typ('Uitgesloten kosten (€)', kosten)
    assert.ok(toont(totaal, netto), `${maand} en ${kosten}`)
  }
  await s.klik('Eenmalig project')
  await s.typ('Totaalwaarde', '12.500')
  assert.ok(s.tekst().includes(`Totaal${formatEuro(12500)}`))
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

const ander = OVERLEG_AGENDA.find((a) => a.key === 'problemen')!
const DEZE = maandagVan(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }))
const [VOLGENDE, DAARNA] = [7, 14].map((n) => new Date(Date.parse(DEZE) + n * 86_400_000).toISOString().slice(0, 10))
/** Notities per week, met bij elke keer bewaren een later tijdstip. Terwijl `traag` aan staat, blijft een geladen week onderweg tot haar antwoord uit `onderweg` losgelaten wordt. */
function perWeek() {
  const srv = { weken: {} as Record<string, { notities: Record<string, string>; updated_at: string }>, traag: false, onderweg: [] as (() => void)[], bewaar }
  let tik = 0
  function bewaar(week: string, notities: object) { srv.weken[week] = { notities: { ...srv.weken[week]?.notities, ...notities }, updated_at: `2026-12-25T10:00:${String(++tik).padStart(2, '0')}+00:00` } }
  server.antwoord = ({ url, body }) => {
    const week = body?.week ?? new URL(url, 'https://app.test').searchParams.get('week')
    if (body?.notities) bewaar(week, body.notities)
    const overleg = { week, notities: srv.weken[week]?.notities ?? {}, updated_at: srv.weken[week]?.updated_at ?? null, acties: [], aanwezig: [], afgesloten_op: null, bijgewerkt_door: null }
    const antwoord = { overleg, vorige: null, metTaak: [], moment: { dag: 1, van: '09:00', duur_min: 60, reeks_id: null }, weken: [], rijen: [], beslissingen: [], mensen: [], lijst: [] }
    return srv.traag && url.includes('deel=overleg') ? new Promise((klaar) => srv.onderweg.push(() => klaar(antwoord))) : antwoord
  }
  return srv
}

test('weekoverleg: getypte notities staan er nog na een andere week en een ander tabblad, elk bij hun eigen week', async () => {
  const srv = perWeek()
  srv.bewaar(VOLGENDE, { [punt.key]: 'Bewaard' })
  const s = await open(h(RitmeClient, { start: 'overleg' }))
  await s.typ(punt.label, 'Van deze week')
  await s.klik('Volgende week')
  assert.equal(s.waarde(punt.label), 'Bewaard')
  await s.typErachter(punt.label, ' en meer')
  await s.klik('Vorige week')
  assert.equal(s.waarde(punt.label), 'Van deze week')
  srv.bewaar(DEZE, { [ander.key]: 'Van een collega' })
  await s.klik('Scorecard')
  await s.klik('Weekoverleg')
  assert.deepEqual([s.waarde(punt.label), s.waarde(ander.label)], ['Van deze week', 'Van een collega'])
  await s.klik('Notities bewaren')
  assert.deepEqual([srv.weken[DEZE].notities, srv.weken[VOLGENDE].notities], [{ [punt.key]: 'Van deze week', [ander.key]: 'Van een collega' }, { [punt.key]: 'Bewaard' }])
  await s.klik('Volgende week')
  assert.equal(s.waarde(punt.label), 'Bewaard en meer')
  await s.klik('Notities bewaren')
  assert.equal(srv.weken[VOLGENDE].notities[punt.key], 'Bewaard en meer')
})

test('weekoverleg: bewaren terwijl een andere week nog laadt, gaat naar de week die op het scherm staat', async () => {
  const srv = perWeek()
  srv.bewaar(VOLGENDE, { [punt.key]: 'Van volgende week' })
  const s = await open(h(RitmeClient, { start: 'overleg' }))
  await s.typ(punt.label, 'Van deze week')
  srv.traag = true
  await s.klik('Volgende week')
  await s.klik('Notities bewaren')
  assert.deepEqual([srv.weken[DEZE]?.notities, srv.weken[VOLGENDE].notities], [{ [punt.key]: 'Van deze week' }, { [punt.key]: 'Van volgende week' }])
  srv.onderweg[0]()
  await s.rust()
  assert.equal(s.waarde(punt.label), 'Van volgende week')
})

test('weekoverleg: komen de antwoorden in een andere volgorde, dan staat de gekozen week op het scherm', async () => {
  const srv = perWeek()
  srv.bewaar(VOLGENDE, { [punt.key]: 'Volgende week' })
  srv.bewaar(DAARNA, { [punt.key]: 'De week daarna' })
  const s = await open(h(RitmeClient, { start: 'overleg' }))
  srv.traag = true
  await s.klik('Volgende week')
  await s.klik('Volgende week')
  for (const laatKomen of srv.onderweg.reverse()) { laatKomen(); await s.rust() }
  assert.equal(s.waarde(punt.label), 'De week daarna')
})

test('weekoverleg: een antwoord van voor het bewaren haalt de bewaarde notities niet weg', async () => {
  const srv = perWeek()
  const s = await open(h(RitmeClient, { start: 'overleg' }))
  await s.typ(punt.label, 'Net bewaard')
  srv.traag = true
  await s.klik('Vast moment instellen') // laadt het overleg opnieuw
  await s.klik('Notities bewaren')
  srv.onderweg[0]()
  await s.rust()
  assert.equal(s.waarde(punt.label), 'Net bewaard')
  await assert.rejects(s.klik('Notities bewaren'), /staat uit/) // er is niets meer te bewaren
})

test('weekoverleg: raakt een andere week niet geladen, dan blijft de week op het scherm staan en gaat alles daarheen', async () => {
  const srv = perWeek()
  srv.bewaar(VOLGENDE, { [punt.key]: 'Van volgende week' })
  const s = await open(h(RitmeClient, { start: 'overleg' }))
  const gewoon = server.antwoord, kop = () => /Week van \d+ \S+/.exec(s.tekst())?.[0]
  const deze = kop()
  server.antwoord = (v) => (v.url.includes(`week=${VOLGENDE}`) ? new Error('Even niet bereikbaar.') : gewoon(v))
  await s.klik('Volgende week')
  assert.deepEqual([kop(), meldingen], [deze, ['fout: Even niet bereikbaar.']])
  await s.typ(punt.label, 'Van deze week')
  await s.klik('Notities bewaren')
  assert.deepEqual([srv.weken[DEZE].notities, srv.weken[VOLGENDE].notities], [{ [punt.key]: 'Van deze week' }, { [punt.key]: 'Van volgende week' }])
  // Daarna gaat Volgende week gewoon naar volgende week.
  server.antwoord = gewoon
  await s.klik('Volgende week')
  assert.notEqual(kop(), deze)
  assert.equal(s.waarde(punt.label), 'Van volgende week')
})

test('weekoverleg: twee keer op Toevoegen of Plaatsen klikken geeft één afspraak en één reactie', async () => {
  const { s } = await weekoverleg()
  const gewoon = server.antwoord, onderweg: (() => void)[] = []
  server.antwoord = (v) => (v.body ? new Promise((klaar) => onderweg.push(() => klaar(gewoon(v)))) : gewoon(v))
  const verstuurd = (actie: string) => vragen.filter((v) => v.body?.actie === actie).length
  await s.typ('Wat', 'Klant bellen')
  await s.klik('Toevoegen')
  await assert.rejects(s.klik('Toevoegen'), /staat uit/)
  assert.equal(verstuurd('overleg.actie'), 1)
  onderweg.shift()!()
  await s.rust()
  assert.equal(s.waarde('Wat'), '')
  await s.typ('Wat', 'Offerte nakijken')
  await s.klik('Toevoegen')
  assert.equal(verstuurd('overleg.actie'), 2)

  const b = { id: 'b', titel: 'Nieuwe camera', toelichting: null, uitleg: 'Stuk', bedrijf: null, voorgesteld_door: 'An', status: 'open', beslist_op: null, created_at: '2026-12-01', domein: 'media', eigenaar: 'An', stemmen: [], reacties: [] }
  server.antwoord = (v) => (v.body ? new Promise((klaar) => onderweg.push(() => klaar({ ok: true }))) : { beslissingen: [b], ik: 'Bo', domeinen: {}, drempel: 1000 })
  const t = await open(h(RitmeClient, { start: 'beslissingen' }))
  await t.typ('Reageren', 'Goed plan')
  await t.enter('Reageren')
  await t.enter('Reageren')
  assert.equal(verstuurd('beslissing.reactie'), 1)
})

test('kwartaaldoelen: onder een kwartaal staan nooit de doelen van een ander', async () => {
  const doel = (kwartaal: string) => ({ id: kwartaal, kwartaal, titel: `Doel van ${kwartaal}`, bedrijf: null, eigenaar: 'An', status: 'op_schema', notitie: null })
  let weiger = false
  server.antwoord = ({ url }) => (weiger ? new Error('Even niet bereikbaar.') : { doelen: [doel(new URL(url, 'https://app.test').searchParams.get('kwartaal')!)] })
  const s = await open(h(RitmeClient, { start: 'doelen' }))
  const nu = /Doel van \S+?-Q\d/.exec(s.tekst())![0]
  weiger = true
  await s.klik('Volgend kwartaal')
  assert.equal(meldingen.at(-1), 'fout: Even niet bereikbaar.')
  assert.ok(!s.tekst().includes(nu))
  await s.klik('Vorig kwartaal')
  assert.ok(s.tekst().includes(nu))
})

// ── Vesting: snel bewerken ───────────────────────────────────────────────────

/** Het rekenblad met twee contracten: elke bewaring blijft onderweg tot `door`, en daarna komen de rijen opnieuw van de server. */
async function rekenblad() {
  const rij = (id: string, klant: string) => ({ id, nr: id.toUpperCase(), klant, ondertekend_op: '2026-11-20', facturatiemodel: 'eenmalig', handmatige_totaalwaarde: 5000, uitgesloten_kosten: 0, status: 'actief', betalingen_op_schema: true, appointment_door_marco: true, closed_door_marco: false, toerekening_pct: null, notitie: null, contract_id: null })
  const bank: any[] = [rij('c1', 'Klant A'), rij('c2', 'Klant B')], onderweg: (() => void)[] = []
  let ververs = niets
  const pagina = nep['next/navigation'] as any, gewoon = pagina.useRouter
  pagina.useRouter = () => ({ ...gewoon(), refresh: () => ververs() })
  server.antwoord = ({ body: { resource: _r, id, ...velden } }) => new Promise((klaar) => onderweg.push(() => { Object.assign(bank.find((r) => r.id === id), velden); klaar({ ok: true }) }))
  function Pagina() {
    const [rijen, setRijen] = useState(() => structuredClone(bank))
    ververs = () => setRijen(structuredClone(bank))
    return h(VestingClient, { instellingenRij: null, contractRijen: rijen, wamRijen: [], kostRijen: [], oudeRegistraties: [] })
  }
  const s = await open(h(Pagina))
  await s.klik('Contracten (2)')
  const kies = async (klant: string) => { s.velden().find((v) => v.type === 'tr' && v.props.onClick && v.tekst.includes(klant))!.props.onClick({}); await s.rust() }
  await kies('Klant A')
  return {
    s, bank, kies,
    /** Typen en in het veld blijven. */
    typt: async (naam: string, value: string) => { s.velden().find((v) => v.props['aria-label'] === naam)!.props.onChange({ target: { value } }); await s.rust() },
    door: async () => { while (onderweg.length) { onderweg.shift()!(); await s.rust() } },
  }
}

test('vesting: een ander contract openen toont en bewaart enkel zijn eigen gegevens', async () => {
  const { s, bank, kies, door } = await rekenblad()
  await s.typ('Uitgesloten kosten', '1250')
  await kies('Klant B')
  assert.equal(s.waarde('Uitgesloten kosten'), '0')
  await s.typErachter('Uitgesloten kosten', '') // enkel in en uit het veld
  await door()
  assert.deepEqual(bank.map((r) => r.uitgesloten_kosten), [1250, 0])
})

test('vesting: wat je typt terwijl een ander veld bewaart, blijft staan', async () => {
  const { s, bank, typt, door } = await rekenblad()
  await s.typ('Uitgesloten kosten', '500')
  await typt('Notitie', 'Hosting, zie factuur van juni')
  await door()
  assert.deepEqual([s.waarde('Uitgesloten kosten'), s.waarde('Notitie'), bank[0].uitgesloten_kosten], ['500', 'Hosting, zie factuur van juni', 500])
  // Ook in het veld dat net bewaard werd.
  await s.typ('Uitgesloten kosten', '600')
  await typt('Uitgesloten kosten', '650')
  await door()
  assert.equal(s.waarde('Uitgesloten kosten'), '650')
})

test('vesting: twee velden vlak na elkaar worden allebei bewaard', async () => {
  const { s, bank, door } = await rekenblad()
  await s.typ('Eigen percentage', '40')
  await s.typ('Uitgesloten kosten', '500')
  await door()
  assert.deepEqual([bank[0].toerekening_pct, bank[0].uitgesloten_kosten, s.waarde('Uitgesloten kosten')], [40, 500, '500'])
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

test('werkopdracht: een geweigerde link of fase staat er weer, een bewaarde maakt het veld leeg', async () => {
  const velden = ['Plak een link: YouTube, Drive, WeTransfer, Figma …', 'Titel (mag leeg)', 'Nieuwe fase, bv. Concept, Uitwerking, Oplevering', 'Deadline van de fase']
  const [LINK, TITEL, FASE, DEADLINE] = velden
  const wo = { id: 'o', titel: 'Video', status: 'bezig', prioriteit: 'normaal', briefing: null, briefing_json: null, doel: null, deliverables: null, werkwijze: null, start_op: null, deadline_op: null, geschatte_uren: null, interne_notitie: null, aangemaakt_door: null, opgeleverd_op: null, opgeleverd_door: null, oplever_notitie: null, afgerond_op: null, verwijderd_op: null, links: [] }
  let weiger = true
  server.antwoord = (v) => (v.body && weiger ? new Error('Even niet bereikbaar.') : { wo, klant: null, project: null, contract: null, mensen: [], fases: [], taken: [], bestanden: [], uren: [], events: [], medewerkers: [], updates: [] })
  const s = await open(h(Detail, { id: 'o', magAanpassen: true }))
  await s.typ(LINK, 'https://voorbeeld.test/map')
  await s.typ(TITEL, 'Ruwe beelden')
  await s.klik('Link')
  await s.typ(FASE, 'Montage')
  await s.typ(DEADLINE, '2027-01-15')
  await s.enter(FASE)
  assert.deepEqual([velden.map(s.waarde), meldingen], [['https://voorbeeld.test/map', 'Ruwe beelden', 'Montage', '2027-01-15'], Array(2).fill('fout: Even niet bereikbaar.')])
  weiger = false
  await s.enter(TITEL)
  await s.enter(FASE)
  assert.deepEqual(velden.map(s.waarde), ['', '', '', ''])
  assert.deepEqual(gestuurd('links').links, [{ url: 'https://voorbeeld.test/map', titel: 'Ruwe beelden' }])
  assert.deepEqual([gestuurd('fase').naam, gestuurd('fase').deadline], ['Montage', '2027-01-15'])
})

test('werkopdracht: wat je al typt terwijl de vorige fase nog bewaart, blijft staan en krijgt haar deadline niet', async () => {
  const [FASE, DEADLINE] = ['Nieuwe fase, bv. Concept, Uitwerking, Oplevering', 'Deadline van de fase']
  let antwoord: (x: unknown) => void = niets
  server.antwoord = () => new Promise((klaar) => { antwoord = klaar })
  const s = await open(h(Fases, { woId: 'o', api: { post: (b: any) => fetch('/x', { method: 'POST', body: JSON.stringify(b) }).then((r) => { if (!r.ok) throw new Error('Mislukt') }) } as any, fases: [], taken: [], team: true, onVeranderd: niets }))
  await s.typ(FASE, 'Montage')
  await s.typ(DEADLINE, '2027-01-15')
  await s.enter(FASE)
  assert.deepEqual([FASE, DEADLINE].map(s.waarde), ['', ''])
  await s.typ(FASE, 'Oplevering')
  antwoord(new Error('Even niet bereikbaar.'))
  await s.rust()
  assert.deepEqual([FASE, DEADLINE].map(s.waarde), ['Oplevering', ''])
})

test('onboarding: een geweigerde stap staat er weer, een bewaarde maakt het veld leeg', async () => {
  let weiger = true
  server.antwoord = (v) => (v.body && weiger ? new Error('Even niet bereikbaar.') : { stappen: [], sjablonen: [] })
  const s = await open(h(OnboardingVenster, { m: { id: 'm', voornaam: 'Test' } as any, onSluit: niets, onVeranderd: niets }))
  await s.typ('Stap toevoegen', 'Sleutel geven')
  await s.enter('Stap toevoegen')
  assert.deepEqual([s.waarde('Stap toevoegen'), meldingen], ['Sleutel geven', ['fout: Even niet bereikbaar.']])
  weiger = false
  await s.enter('Stap toevoegen')
  assert.deepEqual([s.waarde('Stap toevoegen'), gestuurd('erbij').titel], ['', 'Sleutel geven'])
})
