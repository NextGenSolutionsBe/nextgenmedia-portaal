// Schermen van de agenda die telkens de hele lijst bewaren of vervangen (Mijn agenda delen, Beschikbaarheid, Abonnement):
// kon die niet geladen worden, dan valt er niets te bewaren en zegt het scherm waarom. Ook het veld Pipeline bij een taak
// en een meeting. En verplaatst of teruggezet is het pas als de server dat zegt.
// Uitvoeren: npx tsx --test tests/agenda-schermen-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const leeg = () => null
/** Ongedaan maken in de laatste melding. */
let ongedaan: (() => unknown) | undefined
Object.assign(nep, {
  sonner: { toast: {
    success: (t: string, o?: { action?: { onClick: () => unknown } }) => { meldingen.push(t); ongedaan = o?.action?.onClick },
    error: (t: string) => meldingen.push(`fout: ${t}`), warning: (t: string) => meldingen.push(`let op: ${t}`),
  } },
  '@/app/admin/materiaal/dialogen': { Modal: (p: { children: React.ReactNode; voet?: React.ReactNode }) => React.createElement('div', null, p.children, p.voet) },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: leeg },
  './pipeline-keuze': { PipelineVeld: leeg }, '@/app/admin/agenda/pipeline-keuze': { PipelineVeld: leeg }, './bijlagen': {}, './herhaal-keuze': { HerhaalKeuze: leeg }, '@/components/admin/adres-invoer': {},
  'next/dynamic': { __esModule: true, default: () => leeg }, 'react-dom': { createPortal: (kind: unknown) => kind }, '@/app/admin/bellijsten/verstuurde-mails': {}, '@/components/admin/deadline-verschuiven': { DeadlineVerschuiven: leeg },
  '@/components/admin/mail-composer': {}, '@/components/admin/sparrapport': {}, '@/app/admin/instellingen/ui': {}, '@/app/admin/sales/appointments/calendar': {}, '@/app/admin/sales/appointments/edit-appointment': {},
  '@/app/admin/sales/appointments/agenda-dialog': {}, '@/app/admin/sales/appointments/busy-calendars': {}, '@/app/admin/sales/appointments/availability-panel': {},
})
const venster = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, { window: { ...venster, matchMedia: () => ({ matches: false, ...venster }) }, document: { ...venster, body: { style: {} } } })
const { ItemVenster } = require('../app/admin/agenda/item-venster') as typeof import('../app/admin/agenda/item-venster')
const { InstellingenPaneel } = require('../app/admin/agenda/extra') as typeof import('../app/admin/agenda/extra')
const { WeekPlannen } = require('../app/admin/agenda/week-plannen') as typeof import('../app/admin/agenda/week-plannen')
const { NaarVandaag } = require('../app/admin/agenda/naar-vandaag') as typeof import('../app/admin/agenda/naar-vandaag')
const { DetailVenster } = require('../app/admin/meetings/meetings-client') as typeof import('../app/admin/meetings/meetings-client')
const { VerplaatsVenster } = require('../app/admin/meetings/calendar') as typeof import('../app/admin/meetings/calendar')

const IK = 'p-ik', persoon = (id: string, naam: string) => ({ id, naam, actief: true, user_id: `u-${id}` })
const boom = (x: object = {}): any => ({ ik: IK, isAdmin: false, personen: [persoon(IK, 'Ann'), persoon('p-bas', 'Bas'), persoon('p-cis', 'Cis')], zaakvoerders: [], zieIkVan: [], deelIkMet: ['p-bas'], rechten: {}, labels: [], klanten: [], klantKleuren: {}, ...x })
const paneel = (b: any, startTab?: 'beschikbaarheid' | 'abonnement') => open(React.createElement(InstellingenPaneel, { boom: b, startTab, onSluit() {}, onVernieuw() {} } as any))
beforeEach(() => { vragen.length = 0; meldingen.length = 0; ongedaan = undefined; server.antwoord = () => ({ ok: true }) })

test('mijn agenda delen: iemand erbij houdt wie er al was; niet geladen = niets om aan te tikken', async () => {
  const s = await paneel(boom())
  await s.klik('Cis')
  assert.deepEqual(vragen.map((v) => v.body), [{ actie: 'delen', kijkers: ['p-bas', 'p-cis'] }])
  const stuk = await paneel(boom({ deelIkMet: null }))
  assert.match(stuk.tekst(), /kon niet geladen worden/)
  assert.ok(!stuk.knoppen().some((k) => k === 'Bas' || k === 'Cis'))
})

test('beschikbaarheid: niet geladen = de reden en geen leeg formulier om te bewaren', async () => {
  server.antwoord = () => new Error('De beschikbaarheid kon niet gelezen worden. Probeer het opnieuw.')
  const stuk = await paneel(boom(), 'beschikbaarheid')
  assert.match(stuk.tekst(), /kon niet gelezen worden/)
  assert.ok(!stuk.knoppen().includes('Bewaren'))
  server.antwoord = () => ({ beschikbaarheid: [{ persoon_id: IK, weekdag: 1, van: '09:00', tot: '17:00' }] })
  const s = await paneel(boom(), 'beschikbaarheid')
  assert.deepEqual([s.waarde('ma van'), s.waarde('ma tot'), s.waarde('di van')], ['09:00', '17:00', ''])
  assert.ok(s.knoppen().includes('Bewaren'))
})

test('abonnement: niet geladen = geen "Link maken" (die maakt de link die je al had ongeldig)', async () => {
  server.antwoord = () => new Error('Je links konden niet gelezen worden. Probeer het opnieuw.')
  const stuk = await paneel(boom(), 'abonnement')
  assert.match(stuk.tekst(), /konden niet gelezen worden/)
  assert.ok(!stuk.knoppen().includes('Link maken'))
  server.antwoord = () => ({ links: [{ team: false, created_at: '2026-12-01T10:00:00Z', laatst_gebruikt_op: null }] })
  assert.deepEqual((await paneel(boom(), 'abonnement')).knoppen().slice(-3), ['Nieuwe link', 'Intrekken', 'Link maken'])
})

test('taakvenster: niet gelezen bij welke kaart de taak hoort = geen veld Pipeline (dat bood een tweede kaart aan)', async () => {
  for (const [id, antwoord, staat] of [['t-1', { pipeline: null }, true], ['t-2', {}, false]] as const) {
    server.antwoord = () => ({ item: { id, bron: 'ag', titel: 'Bellen', soort: 'taak', status: 'open', toegewezen: [IK], labels: [], lijst_id: null, client_id: null }, subtaken: [], ouder: null, gemaakt_door: 'Ann', gemaakt_op: '2026-12-20T10:00:00Z', bijlagen: [], docs: [], ...antwoord })
    const s = await open(React.createElement(ItemVenster, { id, boom: boom({ spaces: [], mappen: [], lijsten: [], pipeline: { nieuw: true } }), onSluit() {}, onDoc() {}, onGewijzigd() {}, onVerwijderd() {}, onOpen() {} } as any))
    assert.match(s.tekst(), /Bellen|Deadline/)
    assert.equal(s.tekst().includes('Pipeline'), staat, id)
  }
})

const taak = (id: string, x: object = {}) => ({ id, bron: 'ag', titel: 'Bellen', soort: 'taak', status: 'open', toegewezen: [IK], labels: [], lijst_id: null, client_id: null, start_op: null, eind_op: null, heel_dag: true, deadline_op: null, ...x })
/** Zoveel taken verplaatste de server de volgende keren (de rest sloeg hij over). */
const verplaatst = (items: object[], ...keren: number[]) => {
  server.antwoord = (v) => (v.body?.actie === 'item.verplaats' ? { ok: true, verplaatst: keren[0], overgeslagen: v.body.wijzigingen.length - keren.shift()! } : { items })
}

test('taken herschikken: wat de server niet verplaatste, blijft staan waar het stond en je hoort het', async () => {
  verplaatst([taak('t-1')], 0, 1, 0)
  const s = await open(React.createElement(WeekPlannen, { boom: boom({ lijsten: [], mappen: [], spaces: [] }), onSluit() {}, onVernieuw() {} } as any))
  await s.klik('Volgende week')
  await s.klik('ma')
  assert.deepEqual(meldingen.splice(0), ['fout: Verplaatsen lukte niet. Probeer het opnieuw.'])
  assert.match(s.tekst(), /Nog geen dag · 1/)
  await s.klik('ma')
  assert.match(meldingen.splice(0)[0], /^Bellen → /)
  assert.match(s.tekst(), /Al in deze week · 1/)
  await ongedaan!(); await s.rust()
  assert.deepEqual(meldingen, ['fout: Terugzetten mislukt'])
})

test('naar vandaag, ongedaan maken: "teruggezet" enkel als alles terug staat', async () => {
  const gisteren = new Date(Date.now() - 86_400_000).toISOString()
  for (const [terug, melding] of [[2, 'Teruggezet.'], [1, 'fout: 1 taak kon niet teruggezet worden.'], [0, 'fout: 2 taken konden niet teruggezet worden.']] as const) {
    verplaatst([taak('t-1', { eind_op: gisteren }), taak('t-2', { eind_op: gisteren })], 2, terug)
    const s = await open(React.createElement(NaarVandaag, { boom: boom(), onVernieuw() {} }))
    await s.klik('Naar vandaag')
    await s.klik('Alles naar vandaag')
    assert.deepEqual(meldingen.splice(0), ['2 taken naar vandaag.'])
    await ongedaan!()
    assert.deepEqual(meldingen.splice(0), [melding])
  }
})

test('meetingvenster: niet gelezen aan welke kaart de meeting hangt = geen veld Pipeline (dat bood een tweede kaart aan)', async () => {
  const uur = (n: number) => new Date(Date.now() + n * 3600e3).toISOString()
  const meeting = { id: 'm-1', client_id: null, klant_naam: 'Ann', titel: 'Kennismaking', beschrijving: null, starts_at: uur(48), ends_at: uur(49), created_at: uur(-1), tijdzone: 'Europe/Brussels', status: 'ingepland', agenda_id: null, organisator_naam: null, klant_ontvangers: [], deelnemers: [], herinnering_aan: false, google_status: 'ok', google_fout: null, meet_url: null, clickup_status: 'ok', project_id: 'k-1', herinnering: null }
  const opties = { klanten: [], contacten: [], projecten: [], agendas: [], standaardAgenda: null, ik: { naam: 'Ann', email: '' }, rechten: { toevoegen: true, aanpassen: true } }
  for (const [antwoord, staat] of [[{ kaart: null }, true], [{ kaart: { id: 'k-1', naam: 'Website', fase: 'Afspraak', bedrijf: 'nextgenmedia', verantwoordelijke: null } }, true], [{}, false]] as const) {
    server.antwoord = () => ({ meeting, herinneringen: [], antwoorden: null, antwoordenFout: null, klant: null, project: { id: 'k-1', titel: 'Website' }, mails: [], agLijst: null, belLead: null, ...antwoord })
    const s = await open(React.createElement(DetailVenster, { id: 'm-1', opties, boom: boom({ pipeline: { nieuw: true } }), onSluit() {}, onWijzig() {}, onAnnuleer() {}, onVeranderd() {} } as any))
    assert.match(s.tekst(), /Koppelingen/)
    assert.equal(s.tekst().includes('Pipeline'), staat, JSON.stringify(antwoord))
  }
})

test('meeting verslepen: lukte Google, de mail of de herinnering niet, dan zegt het scherm dat en niet dat alles bijgewerkt is', async () => {
  const start = Date.now() + 72 * 3600e3, eind = start + 1800e3
  const item = (bron: string) => ({ key: `${bron}:1`, bron, id: 'x-1', titel: 'Overleg', start: new Date(start - 86_400_000).toISOString(), eind: new Date(eind - 86_400_000).toISOString(), tijdzone: null })
  const goed = 'Verplaatst. Google Agenda, de agenda van de app, de uitnodiging en de herinneringen zijn bijgewerkt.'
  for (const [bron, antwoord, melding] of [
    ['meeting', { meeting: {}, googleFout: null, herinneringFout: null }, goed],
    ['meeting', { meeting: {}, googleFout: 'Google Agenda is NIET bijgewerkt' }, 'let op: Google Agenda is NIET bijgewerkt'],
    ['meeting', { meeting: { uitnodiging_via: 'app', uitnodiging_fout: 'geweigerd' } }, 'let op: Verplaatst, maar de mail naar de genodigden is niet vertrokken: geweigerd'],
    ['meeting', { meeting: {}, herinneringFout: 'geweigerd' }, 'let op: Verplaatst, maar de herinnering is niet opnieuw gepland: geweigerd'],
    ['afspraak', { ok: true, waarschuwing: null }, goed],
    ['afspraak', { ok: true, waarschuwing: 'De herinneringsmail kon niet bijgewerkt worden.' }, 'let op: De herinneringsmail kon niet bijgewerkt worden.'],
  ] as const) {
    server.antwoord = () => antwoord
    let klaar = 0
    const s = await open(React.createElement(VerplaatsVenster, { item: item(bron), start, eind, segmenten: [{ start, end: eind }], beschikbaar: true, items: [], onSluit() {}, onKlaar() { klaar++ } } as any))
    await s.klik('Verplaatsen')
    assert.deepEqual([meldingen.splice(0), klaar], [[melding], 1])
  }
})
