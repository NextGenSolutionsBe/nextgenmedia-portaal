/**
 * Een venster of pagina die al even openstond in Instellingen, Personeel, Mijn werk, Verkoop, Pipeline, NextGenSolutions,
 * Projecten, Werkopdrachten en Ritme: Bewaren past enkel aan wat je zelf veranderde, wat een collega intussen deed blijft staan.
 * De echte schermen, routes en servercode, met een nagebootste databank.
 * Draaien: npx tsx --test tests/oud-venster-mensen.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server } from './hulp-scherm'
import { nepDatabank } from './hulp-databank'
import { beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const h = React.createElement, niets = () => {}, leeg = () => null
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [IK, KLANT, DEAL, PROJECT, STORY, CARE, KAART, WO, AN, JAN, LIEN, TAAK, LIJST] = Array.from({ length: 13 }, (_, i) => U(i + 1))
const START = Date.now() + 72 * 3600e3, UUR = 3600e3
let t: Record<string, any[]> = {}, db: any = null, gemeld: any[] = []

/** De opgemaakte editor, als een gewoon tekstvak. */
const Editor = (p: any) => {
  const [tekst, zet] = React.useState(p.markdown)
  return h('textarea', { 'aria-label': 'Briefing', value: tekst, onChange: (e: any) => { zet(e.target.value); p.onWijzig(doc(e.target.value), e.target.value) } })
}
const doc = (tekst: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: tekst }] }] })
Object.assign(nep, {
  'server-only': {}, react: { ...React, cache: (f: unknown) => f }, 'next/cache': { revalidatePath: niets }, '@vercel/functions': { waitUntil: niets },
  'next/dynamic': { __esModule: true, default: () => Editor },
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, requireStaff: async () => ({ id: IK, email: null }), requireAdmin: async () => ({ id: IK, email: null }),
    getSessionUser: async () => ({ id: IK, email: null }), getUserRole: async () => 'admin', getStaffRow: async () => null,
  },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => ({ role: 'admin', naam: 'Jan Voorbeeld', email: null, modules: [] }) },
  '@/lib/uitvoering/rechten-server': { weigerActie: async () => null },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null, magKlantKoppelen: async () => true, magRijZien: async () => true, magKaartZien: async () => true },
  '@/lib/sales/deal-kaarten-server': { zorgVoorDealKaart: async () => null },
  '@/lib/personeel/server': {
    BUCKET: 'personeel', meld: async (_: unknown, m: unknown) => { gemeld.push(m) }, audit: async () => {}, ruimNieuwOp: async () => {}, magGevoelig: async () => true,
    eisPersoneel: async () => ({ ok: true, admin: db, persoon: { userId: IK, email: null, naam: 'An Voorbeeld', isAdmin: true } }),
    eisTeamLid: async () => ({ ok: true, admin: db, lid: { id: JAN, voornaam: 'Jan', achternaam: null, email: null, auth_user_id: AN } }),
  },
  '@/lib/sales/pipelines': { listPipelines: async () => (t.sales_pipelines ?? []).map((r) => ({ ...r })), defaultFromFor: () => null, defaultPipelineId: async () => null },
  '@/lib/sales/service': { getOrCreateSalesOrg: async () => ({ id: 'org', name: 'Verkoop', timezone: 'Europe/Brussels', max_per_day: 0 }), listOwners: async () => [{ id: 'agenda', name: 'Jan', status: 'connected', pipeline_id: null, account_email: null }], logLeadEvent: async () => null, moveLeadToPipeline: async () => null, loadCalendar: async () => ({}) },
  '@/lib/sales/google-calendar': { createEvent: async () => null, moveEvent: async () => null, werkEventBij: async () => null, deleteEvent: async () => null },
  '@/lib/sales/afspraak-sync': { maakClickupTaak: async () => null, werkClickupTaakBij: async () => null, sluitClickupTaak: async () => null, stuurInterneMelding: async () => null },
  '@/lib/sales/afscherming-server': { vasteVerkoop: async () => ({ vast: false, pipelineId: null }), magAfspraak: () => true, magLeadRij: async () => true },
  '@/lib/meetings/server': { afspraakHerinneringBijwerken: async () => true }, '@/lib/meetings/kalender-server': { controleerVrij: async () => ({ vrij: true }) },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: leeg, useTeamFotos: () => ({}) },
  '@/components/admin/clickup-taken': { ClickupTaken: leeg, NieuweTaak: leeg },
  './kaart-activiteit': { KaartActiviteit: leeg, KaartTaken: leeg, useKaartTaken: () => ({ taken: [], setTaken: niets, statusFout: null, laad: niets }) },
  ...Object.fromEntries(['./klant-koppelen', './mail-opvolging', './voorstel-voorbereiden', './dubbel-blok', '@/components/admin/offertes-bij', '@/components/werkopdrachten/bij-project', '@/components/admin/doorgeven-knop', '@/components/admin/doorverwezen-door', '@/components/admin/btw-opzoeken'].map((m) => [m, new Proxy({}, { get: () => leeg })])),
})
Object.assign(globalThis, { window: { addEventListener: niets, removeEventListener: niets }, document: { addEventListener: niets, removeEventListener: niets } })
const { opNieuwste, tekstGekend, TEKST_BOTSING } = require('../lib/op-nieuwste') as typeof import('../lib/op-nieuwste')
const AANGEPAST = 'Dit werd intussen aangepast. Herlaad de pagina.'
const team = { soort: 'team', userId: IK, naam: 'Jan' } as const

/** Een vraag aan een echte route. */
const vraag = async (route: any, methode: string, body: unknown): Promise<{ status: number; body: any }> => {
  const { NextRequest } = require('next/server') as typeof import('next/server')
  const r = await route[methode](new NextRequest('https://app.test/x', { method: methode, body: JSON.stringify(body) }))
  return { status: r.status, body: await r.json() }
}
/** Een route met het id in het adres. */
const vraagId = (route: any, methode: string, id: string, body: unknown) => vraag({ [methode]: (r: unknown) => route[methode](r, { params: Promise.resolve({ id }) }) }, methode, body)
const ofFout = (r: { status: number; body: any }) => (r.status === 200 ? r.body : new Error(r.body.error))
const leesDossier = async (route: any) => { const { NextRequest } = require('next/server'); return (await route.GET(new NextRequest(`https://app.test/x?deel=dossier&personeel=${JAN}`))).json() }

beforeEach(() => { t = {}; db = nepDatabank(t); meldingen.length = 0; gemeld = []; server.zoek = ''; console.warn = niets; console.error = niets })

test('een lijst of object als geheel: enkel wat jij veranderde komt op wat er nu staat', () => {
  const gezien = { doel: 5, wie: 'An', rijen: [{ id: 'a', n: 1 }, { id: 'b', n: 1 }, { id: 'c', n: 1 }], tags: ['x', 'y'] }
  // Een collega: ander doel, rij b aangepast, rij c weg, rij d en label z erbij.
  const nu = { doel: 8, wie: 'An', rijen: [{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'd', n: 1 }], tags: ['x', 'y', 'z'] }
  // Jij: iemand anders, rij a aangepast, rij e erbij, label x weg.
  const mijn = { doel: 5, wie: 'Jan', rijen: [{ id: 'a', n: 9 }, { id: 'b', n: 1 }, { id: 'c', n: 1 }, { id: 'e', n: 1 }], tags: ['y'] }
  assert.deepEqual(opNieuwste(mijn, gezien, nu), { doel: 8, wie: 'Jan', rijen: [{ id: 'a', n: 9 }, { id: 'b', n: 2 }, { id: 'e', n: 1 }, { id: 'd', n: 1 }], tags: ['y', 'z'] })
  assert.deepEqual(opNieuwste(gezien, gezien, nu), nu) // niets veranderd
  assert.deepEqual(opNieuwste(mijn, nu, nu), mijn) // niemand anders kwam ertussen
  assert.deepEqual(opNieuwste(mijn, undefined, nu), mijn) // een tabblad van voor deze versie
  assert.deepEqual(opNieuwste(['c', 'a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']), ['c', 'd', 'a', 'b']) // zelf verplaatst
  assert.deepEqual(['oud', 'verstuurd', 'nieuw', 'van een collega'].map((nuTekst) => tekstGekend(['oud', 'verstuurd'], 'nieuw', nuTekst)), [true, true, true, false])
})

test('Instellingen: twee mensen in hetzelfde onderdeel, elk hun eigen veld', async () => {
  const route = require('../app/api/admin/instellingen/route') as typeof import('../app/api/admin/instellingen/route')
  const { InstellingenClient } = require('../app/admin/instellingen/instellingen-client') as typeof import('../app/admin/instellingen/instellingen-client')
  t.app_settings = [{ key: 'organisatie', value: { handelsnaam: 'Voorbeeld', telefoon: '011 11 11 11', website: 'https://oud.test' } }]
  server.antwoord = async (v) => ofFout(v.body ? await vraag(route, 'PUT', v.body) : { status: 200, body: await (await route.GET()).json() })
  const pagina = () => open(h(InstellingenClient, { tab: 'bedrijf', verborgen: null, isAdmin: true }))
  const bewaard = () => { const w = t.app_settings[0].value; return [w.handelsnaam, w.telefoon, w.website] }

  const oud = await pagina(), collega = await pagina()
  await collega.typ('Telefoon', '011 22 22 22'); await collega.klik('Wijzigingen opslaan')
  await oud.typ('Website', 'https://nieuw.test'); await oud.klik('Wijzigingen opslaan')
  assert.deepEqual(bewaard(), ['Voorbeeld', '011 22 22 22', 'https://nieuw.test'])
  // Het scherm toont daarna wat er bewaard staat, en je eigen veld terugzetten gaat gewoon mee.
  assert.equal(oud.waarde('Telefoon'), '011 22 22 22')
  await oud.typ('Website', 'https://oud.test'); await oud.klik('Wijzigingen opslaan')
  assert.deepEqual(bewaard(), ['Voorbeeld', '011 22 22 22', 'https://oud.test'])
})

test('Gebruikersrechten: wat je introk, komt niet half terug door wat een collega er intussen bij zette', async () => {
  const route = require('../app/api/admin/instellingen/route') as typeof import('../app/api/admin/instellingen/route')
  const { standaardRechten } = require('../lib/instellingen/model') as typeof import('../lib/instellingen/model')
  const met = (projecten: string[], info: string[]) => { const r = standaardRechten() as any; Object.assign(r.medewerker, { projecten, info }); return r }
  const gezien = met(['bekijken'], ['bekijken'])
  t.app_settings = [{ key: 'rechten', value: met(['bekijken', 'aanpassen'], ['bekijken']) }]
  assert.equal((await vraag(route, 'PUT', { sleutel: 'rechten', waarde: met([], ['bekijken', 'toevoegen']), gezien })).status, 200)
  const { projecten, info } = t.app_settings[0].value.medewerker
  assert.deepEqual([projecten, info], [[], ['bekijken', 'toevoegen']])
})

test('Personeel: het dossier blijft open na het bewaren; een mislukte poging gaat de volgende keer weer mee', async () => {
  const { DossierClient } = require('../app/admin/personeel/[id]/dossier-client') as typeof import('../app/admin/personeel/[id]/dossier-client')
  const rij: any = { id: JAN, voornaam: 'Jan', achternaam: 'Voorbeeld', type: 'student', actief: true, account_status: 'geen', telefoon: '011 11 11 11', functie: 'Editor', afdeling: null, standaard_werkdagen: [1, 2] }
  let kapot = false
  const gingMee: string[][] = []
  server.antwoord = ({ url, body }) => {
    if (!body) return url.endsWith(JAN) ? { medewerker: { ...rij }, gevoelig: null, documenten: [], verborgenDocumenten: 0, tarieven: [], logboek: [], magFinancieel: false, magGevoelig: false, historiek: {}, intern: { gekoppeld: null, kandidaat: null } } : {}
    if (kapot) return new Error('Even niet')
    gingMee.push(Object.keys(body)); Object.assign(rij, body)
    return { ok: true }
  }
  const s = await open(h(DossierClient, { id: JAN }))
  rij.telefoon = '011 22 22 22' // een collega
  await s.typ('Functie', 'Regisseur'); await s.klik('Bewaren')
  assert.deepEqual([rij.functie, rij.telefoon, gingMee.at(-1)], ['Regisseur', '011 22 22 22', ['functie']])

  kapot = true
  await s.typ('Afdeling', 'Media'); await s.klik('Bewaren')
  assert.equal(meldingen.at(-1), 'fout: Even niet')
  kapot = false
  await s.klik('Bewaren')
  assert.deepEqual([rij.afdeling, gingMee.at(-1)], ['Media', ['afdeling']])

  // Terug naar wat er bij het openen stond, is ook een wijziging.
  await s.typ('Functie', 'Editor'); await s.klik('Bewaren')
  assert.deepEqual([rij.functie, rij.telefoon], ['Editor', '011 22 22 22'])
})

test('Personeel: een werkdag of expertise die een collega intussen aanduidde, blijft aan', async () => {
  const route = require('../app/api/admin/personeel/[id]/route') as typeof import('../app/api/admin/personeel/[id]/route')
  const { DossierClient } = require('../app/admin/personeel/[id]/dossier-client') as typeof import('../app/admin/personeel/[id]/dossier-client')
  t.personeel = [{ id: JAN, voornaam: 'Jan', type: 'student', actief: true, account_status: 'geen', standaard_werkdagen: [1, 4], expertises: ['ai'] }]
  const [rij] = t.personeel
  server.antwoord = async ({ url, body }) => (body ? ofFout(await vraagId(route, 'PATCH', JAN, body)) : url.endsWith(JAN) ? { medewerker: { ...rij }, gevoelig: null, documenten: [], verborgenDocumenten: 0, tarieven: [], logboek: [], magFinancieel: false, magGevoelig: false, historiek: {}, intern: { gekoppeld: null, kandidaat: null } } : {})
  const s = await open(h(DossierClient, { id: JAN }))
  const bewaar = async (welke: number) => { s.velden().filter((v) => v.type === 'button' && v.tekst === 'Bewaren').at(welke)!.props.onClick(); await s.rust() }
  Object.assign(rij, { standaard_werkdagen: [1, 2, 4], expertises: ['ai', 'seo'] })
  await s.klik('wo'); await s.klik('ma'); await bewaar(0)
  await s.klik('Marketing'); await bewaar(-1)
  assert.deepEqual([rij.standaard_werkdagen, rij.expertises.sort()], [[2, 3, 4], ['ai', 'marketing', 'seo']])
  await s.klik('AI'); await bewaar(-1) // het dossier bleef open
  assert.deepEqual([rij.expertises.sort(), meldingen.filter((m) => m.startsWith('fout'))], [['marketing', 'seo'], []])
})

test('Team in de klantapp: elke klik geldt op wat er nu staat, en na snelle klikken toont het scherm wat bewaard is', async () => {
  const route = require('../app/api/admin/instellingen/team/route') as typeof import('../app/api/admin/instellingen/team/route')
  const { SectieTeam } = require('../app/admin/instellingen/sectie-team') as typeof import('../app/admin/instellingen/sectie-team')
  t.personeel = [{ id: JAN, voornaam: 'Jan', achternaam: null, actief: true, expert_zichtbaar: false, meeting_zichtbaar: true, klantapp_bedrijven: null }]
  const [rij] = t.personeel
  let wacht = Promise.resolve()
  server.antwoord = async (v) => { if (!v.body) return (await route.GET()).json(); await wacht; return ofFout(await vraag(route, 'PATCH', v.body)) }
  const s = await open(h(SectieTeam))
  /** Klikken terwijl het bewaren van de vorige nog loopt; dan wat bewaard is en wat het scherm toont. */
  const na = async (...knoppen: string[]) => {
    let door = niets
    wacht = new Promise((klaar) => { door = klaar })
    for (const k of knoppen) await s.klik(k)
    door(); await s.rust()
    const aan = s.velden().filter((v) => v.type === 'button' && (v.props['aria-pressed'] || v.props['aria-checked'])).map((v) => v.tekst)
    return [[...rij.klantapp_bedrijven].sort(), rij.expert_zichtbaar, ['NextGenMedia', 'NextGenSolutions', 'Kies jouw expert'].filter((k) => aan.some((x) => x.startsWith(k)))]
  }
  rij.klantapp_bedrijven = ['nextgenmedia'] // een collega
  assert.deepEqual(await na('NextGenSolutions', 'Kies jouw expert'), [['nextgenmedia', 'nextgensolutions'], true, ['NextGenMedia', 'NextGenSolutions', 'Kies jouw expert']])
  assert.deepEqual([await na('NextGenMedia', 'NextGenSolutions'), meldingen], [[[], true, ['Kies jouw expert']], []])
})

test('vast 1-op-1-gesprek: het venster toont wat ingesteld is, en een ander uur laat de dag, het ritme en de duur staan', async () => {
  const route = require('../app/api/admin/medewerkers/route') as typeof import('../app/api/admin/medewerkers/route')
  const { EenOpEenTab } = require('../app/admin/personeel/[id]/een-op-een') as typeof import('../app/admin/personeel/[id]/een-op-een')
  t.personeel = [{ id: JAN, voornaam: 'Jan', auth_user_id: AN, een_op_een_door: IK, een_op_een_reeks_id: LIJST, created_at: '2026-11-02T08:00:00Z' }]
  t.ag_personen = [{ id: U(91), user_id: AN, naam: 'Jan Voorbeeld', actief: true }, { id: U(92), user_id: IK, naam: 'An Voorbeeld', actief: true }]
  t.ag_reeksen = [{ id: LIJST, soort: 'afspraak', dagen: [2], van: '10:00', tot: '10:45', interval_weken: 4, start_datum: '2026-11-03', eind_datum: null, verwijderd_op: null }]
  const [blok] = t.ag_reeksen
  server.antwoord = async (v) => (v.url.includes('een-op-een') ? { gesprekken: [] } : v.body ? ofFout(await vraag(route, 'POST', v.body)) : leesDossier(route))
  const s = await open(h(EenOpEenTab, { id: JAN }))
  await s.klik('Aanpassen')
  blok.dagen = [4] // een collega
  await s.typ('Uur', '11:00'); await s.klik('In de agenda zetten')
  assert.deepEqual([blok.dagen, blok.van, blok.tot, blok.interval_weken, meldingen.at(-1)], [[4], '11:00', '11:45', 4, 'Het vaste gesprek is aangepast.'])
  // De start blijft die van toen: de vorige gesprekken blijven in de agenda en het ritme verspringt niet.
  assert.equal(blok.start_datum, '2026-11-03')
  // Nog geen gesprek: het voorstel uit Werking gaat volledig mee.
  Object.assign(t.personeel[0], { een_op_een_reeks_id: null })
  const n = await open(h(EenOpEenTab, { id: JAN }))
  await n.klik('Vast gesprek instellen'); await n.klik('In de agenda zetten')
  const { dagen, van, tot, interval_weken } = t.ag_reeksen[1]
  assert.deepEqual([dagen, van, tot, interval_weken], [[2], '10:00', '10:30', 2])
})

test('1-op-1: ga je tijdens het aanpassen naar een ander gesprek, dan staat dat gesprek in het formulier', async () => {
  const route = require('../app/api/admin/personeel/[id]/een-op-een/route') as typeof import('../app/api/admin/personeel/[id]/een-op-een/route')
  const { EenOpEenTab } = require('../app/admin/personeel/[id]/een-op-een') as typeof import('../app/admin/personeel/[id]/een-op-een')
  t.personeel = [{ id: JAN, auth_user_id: AN }]
  t.een_op_een = [['2026-12-10', 'Eerste'], ['2026-12-03', 'Tweede']].map(([datum, notities], i) => ({ id: U(80 + i), personeel_id: JAN, datum, notities, afspraken: [], met_naam: 'An', met_user_id: IK, medewerker_user_id: AN, verwijderd_op: null }))
  server.antwoord = async (v) => (!v.url.endsWith('/een-op-een') ? new Error() : v.body ? ofFout(await vraagId(route, 'POST', JAN, v.body)) : { gesprekken: t.een_op_een.map((g) => ({ ...g })) })
  const s = await open(h(EenOpEenTab, { id: JAN }))
  const aanpassen = async (i: number) => { s.velden().filter((v) => v.type === 'button' && v.tekst === 'Aanpassen')[i].props.onClick(); await s.rust() }
  await aanpassen(0); await aanpassen(1)
  assert.deepEqual([s.waarde('Datum'), s.waarde('Notities')], ['2026-12-03', 'Tweede'])
  await s.typ('Notities', 'Tweede, aangevuld'); await s.klik('Bewaren')
  assert.deepEqual(t.een_op_een.map((g) => [g.datum, g.notities]), [['2026-12-10', 'Eerste'], ['2026-12-03', 'Tweede, aangevuld']])
})

test('Mijn beschikbaarheid: een ander blok aanklikken toont de uren van dat blok, en Opslaan zonder iets te kiezen verandert niets', async () => {
  const route = require('../app/api/team/beschikbaarheid/[id]/route') as typeof import('../app/api/team/beschikbaarheid/[id]/route')
  const { default: Pagina } = require('../app/team/beschikbaarheid/page') as typeof import('../app/team/beschikbaarheid/page')
  const { maandagVan, plusDagen } = require('../components/personeel/week-kalender') as typeof import('../components/personeel/week-kalender')
  const { vandaagBE } = require('../components/personeel/ui') as typeof import('../components/personeel/ui')
  const maandag = maandagVan(vandaagBE())
  t.personeel_beschikbaarheid = [['09:00', '12:00'], ['13:00', '17:00']].map(([start_tijd, eind_tijd], i) => ({ id: U(70 + i), personeel_id: JAN, datum: plusDagen(maandag, i), start_tijd, eind_tijd, status: 'ingediend' }))
  server.antwoord = async (v) => (v.body ? ofFout(await vraagId(route, 'PATCH', v.url.split('/').at(-1)!, v.body)) : { beschikbaarheid: t.personeel_beschikbaarheid.map((b) => ({ ...b })), planning: [] })
  const s = await open(h(Pagina))
  const blok = async (i: number) => { s.velden().filter((v) => v.props.onClick && v.tekst.includes('Beschikbaar') && v.type !== 'form')[i].props.onClick({ stopPropagation: niets }); await s.rust() }
  const uren = () => t.personeel_beschikbaarheid.map((b) => `${b.start_tijd}-${b.eind_tijd}`)
  await blok(0); await blok(1)
  await s.klik('Opslaan')
  assert.deepEqual([uren(), meldingen], [['09:00-12:00', '13:00-17:00'], ['Aangepast.']])
})

test('Mijn planning: enkel een andere status meldt nog altijd wat er al in het verslag staat', async () => {
  const route = require('../app/api/team/planning/[id]/route') as typeof import('../app/api/team/planning/[id]/route')
  t.personeel_planning = [{ id: TAAK, personeel_id: JAN, werkstatus: 'bezig', voortgang: 'Eerste versie is af', status: 'bevestigd', datum: '2026-12-24', taak: 'Montage' }]
  const meldt = async (body: object) => { await vraagId(route, 'PATCH', TAAK, body); return gemeld.at(-1).tekst }
  assert.equal(await meldt({ werkstatus: 'klaar_voor_controle' }), 'Montage (24/12/2026). Eerste versie is af')
  assert.equal(await meldt({ werkstatus: 'geblokkeerd', voortgang: 'Wacht op de muziek' }), 'Montage (24/12/2026). Wacht op de muziek')
  assert.equal(await meldt({ werkstatus: 'klaar_voor_controle', voortgang: '' }), 'Montage (24/12/2026).')
})

test('Personeel, document vervangen: het blijft in de map waar een collega het intussen zette', async () => {
  const route = require('../app/api/admin/personeel/[id]/documenten/route') as typeof import('../app/api/admin/personeel/[id]/documenten/route')
  t.personeel = [{ id: JAN }]
  t.personeel_documenten = [{ id: TAAK, personeel_id: JAN, naam: 'Kaart.pdf', map: 'identiteit', pad: 'oud.pdf', vervalt_op: null }]
  db.storage = { from: () => ({ download: async () => ({ data: { size: 10 }, error: null }), remove: async () => ({ error: null }) }) }
  // Het scherm toonde het nog bij Overig.
  const r = await vraagId(route, 'POST', JAN, { vervang: TAAK, map: 'overig', pad: `${JAN}/overig/${U(99)}-nieuw.pdf`, naam: 'Nieuw.pdf', mime: 'application/pdf' })
  const [doc] = t.personeel_documenten
  assert.deepEqual([r.status, doc.naam, doc.map], [200, 'Nieuw.pdf', 'identiteit'])
})

test('NextGenSolutions, deal: de waarde van een collega blijft, en de verantwoordelijke die de app voorstelde gaat mee', async () => {
  const route = require('../app/api/admin/nextgensolutions/route') as typeof import('../app/api/admin/nextgensolutions/route')
  const { DealVenster } = require('../app/admin/nextgensolutions/deal-venster') as typeof import('../app/admin/nextgensolutions/deal-venster')
  const { STANDAARD_WERKING } = require('../lib/werking/instellingen') as typeof import('../lib/werking/instellingen')
  t.ngs_deals = [{ id: DEAL, bedrijf: 'Bakkerij Voorbeeld', fase: 'afspraak', contactpersoon: null, telefoon: '011 11 11 11', diensten: [], waarde_eenmalig: 1000, verantwoordelijke: null, bron: null, verwijderd_op: null, created_at: '2026-12-01T09:00:00Z' }]
  server.antwoord = async (v) => (v.body && v.url === '/api/admin/nextgensolutions' ? ofFout(await vraag(route, 'POST', v.body)) : {})
  const [rij] = t.ngs_deals
  const props: any = { deal: { ...rij }, ik: 'Jan', namen: [], verkoop: STANDAARD_WERKING.verkoop, onSluit: niets, onVernieuw: niets, onKlaar: (m: string) => meldingen.push(m), onVerplaats: niets }
  const s = await open(h(DealVenster, props))
  Object.assign(rij, { waarde_eenmalig: 5000, telefoon: '011 22 22 22' })
  await s.typ('Contactpersoon', 'An'); await s.klik('Wijzigingen bewaren')
  assert.equal(meldingen.at(-1), 'Deal bewaard.')
  assert.deepEqual([rij.contactpersoon, rij.waarde_eenmalig, rij.telefoon, rij.verantwoordelijke], ['An', 5000, '011 22 22 22', 'Jan'])
  assert.deepEqual((t.ngs_deal_notities ?? []).filter((n) => /Waarde aangepast/.test(n.tekst)), [])
})

test('User story: afvinken, uren bijtellen en een ander veld uit een ouder venster', async () => {
  const { wijzigStory } = require('../lib/ngs/levering-server') as typeof import('../lib/ngs/levering-server')
  t.ngs_projecten = [{ id: PROJECT, deal_id: null, client_id: KLANT, titel: 'Project', fase: 'in_bouw', briefing: {}, gearchiveerd_op: null }]
  t.ngs_user_stories = [{ id: STORY, project_id: PROJECT, nummer: 1, titel: 'Offertes', als: 'zaakvoerder', wil: '', zodat: '', acceptatiecriteria: ['Klopt'], schatting_uren: 4, bestede_uren: 5, status: 'in_bouw', dod: [{ titel: 'Getest', gedaan: true }, { titel: 'Uitgelegd', gedaan: false }], verwijderd_op: null }]
  const gezien = [{ titel: 'Getest', gedaan: false }, { titel: 'Uitgelegd', gedaan: false }] // Getest vinkte een collega af, hij telde ook 3 uren bij
  const doe = (b: object) => wijzigStory(db, PROJECT, STORY, b as any, 'Jan')
  await doe({ dod: [gezien[0], { titel: 'Uitgelegd', gedaan: true }], dod_gezien: gezien })
  await doe({ uren_erbij: 1.5 })
  await doe({ velden: { titel: 'Offertes maken' } })
  const [r] = t.ngs_user_stories
  assert.deepEqual([r.dod.map((x: any) => x.gedaan), r.bestede_uren, r.titel, r.als, r.schatting_uren], [[true, true], 6.5, 'Offertes maken', 'zaakvoerder', 4])
})

test('Care: nieuw gaat volledig mee, aanpassen enkel wat je veranderde, en uit het archief is uit het archief', async () => {
  const { CareLijst } = require('../app/admin/nextgensolutions/levering/care') as typeof import('../app/admin/nextgensolutions/levering/care')
  const { bewaarCare } = require('../lib/ngs/levering-server') as typeof import('../lib/ngs/levering-server')
  server.antwoord = async ({ body }) => { try { return { id: await bewaarCare(db, body, 'Jan') } } catch (e) { return new Error((e as Error).message) } }
  const nieuw = await open(h(CareLijst, { items: [], onVernieuw: niets, nieuw: { client_id: KLANT } }))
  await nieuw.klik('In Care opnemen'); await nieuw.typ('Automatisatie of systeem', 'Offertes uit de mailbox'); await nieuw.klik('Bewaren')
  const [rij] = t.ngs_care
  assert.deepEqual([rij.naam, rij.client_id, rij.status, rij.controle_elke_dagen], ['Offertes uit de mailbox', KLANT, 'actief', 30])

  Object.assign(rij, { id: CARE, controle_elke_dagen: null, notitie: null })
  const oud = await open(h(CareLijst, { items: [{ ...rij }], onVernieuw: niets }))
  await oud.klik('Aanpassen')
  Object.assign(rij, { maandbedrag: 149, care_contract: true, systemen: ['Make'] }) // een collega
  await oud.typ('Notitie', 'Belt elke maand'); await oud.klik('Bewaren')
  // De 30 dagen die het venster voorstelt, stonden nog nergens: die gaan mee.
  assert.deepEqual([rij.notitie, rij.maandbedrag, rij.care_contract, rij.systemen, rij.controle_elke_dagen], ['Belt elke maand', 149, true, ['Make'], 30])

  await oud.klik('Aanpassen')
  rij.gearchiveerd_op = '2026-12-24T10:00:00Z'
  await oud.typ('Notitie', 'Nog iets'); await oud.klik('Bewaren')
  assert.equal(meldingen.at(-1), 'fout: Care niet gevonden.')
})

test('briefing: ze bewaart vanzelf, maar nooit over wat een collega er intussen in schreef', async () => {
  const { Briefing } = require('../components/werkopdrachten/briefing') as typeof import('../components/werkopdrachten/briefing')
  const { bewaarBriefing } = require('../lib/uitvoering/werk-server') as typeof import('../lib/uitvoering/werk-server')
  const wo = require('../lib/werkopdrachten/server') as typeof import('../lib/werkopdrachten/server')
  mock.timers.enable({ apis: ['setTimeout'] })
  for (const [tabel, id, bewaar] of [
    ['uitvoering_kaarten', KAART, (json: any, tekst: string, gezien: string[]) => bewaarBriefing(db, KAART, json, tekst, gezien)],
    ['werkopdrachten', WO, (json: any, _tekst: string, gezien: string[]) => wo.wijzig(db, WO, { briefing_json: json, briefing_gezien: gezien }, team)],
  ] as const) {
    t[tabel] = [{ id, titel: 'Video', status: 'concept', versie: 1, briefing: 'Begin', briefing_json: null, links: [], verwijderd_op: null }]
    const [rij] = t[tabel]
    const s = await open(h(Briefing, { woId: id, json: null, tekst: rij.briefing, mag: true, onBewaar: bewaar }))
    const typ = async (tekst: string) => { s.velden().find((v) => v.props.onPaste)!.props.onKeyDown(); await s.typ('Briefing', tekst); mock.timers.tick(900); await s.rust() }
    for (const tekst of ['Eerste zin', 'Eerste en tweede zin']) { await typ(tekst); assert.equal(rij.briefing, tekst) }

    rij.briefing = 'Van een collega'
    await typ('Derde zin')
    assert.deepEqual([rij.briefing, s.waarde('Briefing')], ['Van een collega', 'Derde zin'])
    assert.ok(s.tekst().includes(TEKST_BOTSING))
    await typ('Vierde zin') // blijft staan, zonder nog te bewaren
    assert.deepEqual([rij.briefing, s.waarde('Briefing')], ['Van een collega', 'Vierde zin'])
  }
  mock.timers.reset()
})

test('werkopdracht: een veld verlaten zonder te typen bewaart niets; mensen, links en taken van een collega blijven', async () => {
  const wo = require('../lib/werkopdrachten/server') as typeof import('../lib/werkopdrachten/server')
  const { Detail } = require('../app/admin/werkopdrachten/[id]/detail') as typeof import('../app/admin/werkopdrachten/[id]/detail')
  t.werkopdrachten = [{ id: WO, titel: 'Video', status: 'concept', prioriteit: 'normaal', versie: 1, briefing: null, briefing_json: null, doel: null, deliverables: null, werkwijze: null, start_op: null, deadline_op: null, geschatte_uren: null, links: [], verwijderd_op: null }]
  t.personeel = [[AN, 'An'], [JAN, 'Jan'], [LIEN, 'Lien']].map(([id, voornaam]) => ({ id, voornaam, achternaam: null, functie: null, profielfoto_pad: null, actief: true, auth_user_id: `u-${id}` }))
  t.werkopdracht_mensen = [{ id: 'm1', werkopdracht_id: WO, personeel_id: AN, status: 'aangeboden' }]
  t.werkopdracht_taken = [{ id: TAAK, werkopdracht_id: WO, titel: 'Monteren', beschrijving: 'Drie versies', status: 'te_doen', deadline: null, geschatte_min: 90, verwijderd_op: null }]
  const [rij] = t.werkopdrachten
  const medewerkers = t.personeel.map((p) => ({ ...p, foto: null }))
  let geteld = 0
  server.antwoord = async ({ body }) => {
    if (!body) return { wo: { ...rij }, klant: null, project: null, contract: null, mensen: t.werkopdracht_mensen.map((m) => ({ ...m, info: medewerkers.find((x) => x.id === m.personeel_id) })), fases: [], taken: [], bestanden: [], uren: [], events: [], medewerkers, updates: [] }
    geteld++
    if (body.actie === 'mensen') await wo.zetMensen(db, WO, body.personeel_ids, team, body.gezien)
    else if (body.actie === 'links') await wo.zetLinks(db, WO, body.links, team, body.gezien)
    else await wo.wijzig(db, WO, body, team)
    return { ok: true }
  }
  const s = await open(h(Detail, { id: WO, magAanpassen: true }))
  const verlaat = async (label: string, value: string) => { const alles = s.velden(), i = alles.findIndex((v) => v.type === 'label' && v.tekst.startsWith(label)); await alles.slice(i).find((v) => v.props.onBlur)!.props.onBlur({ target: { value } }); await s.rust() }
  rij.doel = 'Meer klanten' // een collega; het vak in dit scherm is nog leeg
  await verlaat('Werkwijze', 'Rustig aan')
  await verlaat('Doel', '')
  assert.deepEqual([rij.doel, rij.werkwijze, geteld], ['Meer klanten', 'Rustig aan', 1])

  t.werkopdracht_mensen.push({ id: 'm2', werkopdracht_id: WO, personeel_id: JAN, status: 'aangeboden' })
  await wo.zetMensen(db, WO, [], team, [AN]) // An eraf in een venster waar Jan nog niet bij stond
  assert.deepEqual(t.werkopdracht_mensen.map((m) => m.personeel_id), [JAN])
  rij.links = [{ url: 'https://voorbeeld.test/een', titel: 'Een' }]
  await wo.zetLinks(db, WO, [{ url: 'https://voorbeeld.test/twee', titel: 'Twee' }], team, [])
  assert.deepEqual(rij.links.map((l: any) => l.titel).sort(), ['Een', 'Twee'])
  await wo.taak(db, WO, { taak_actie: 'wijzig', taak_id: TAAK, titel: 'Montage' }, team)
  const [taak] = t.werkopdracht_taken
  assert.deepEqual([taak.titel, taak.beschrijving, taak.geschatte_min], ['Montage', 'Drie versies', 90])
})

test('werkopdracht, deadline: dag en uur zijn twee vakken; de helft die je niet aanraakte, is wat er nu staat', async () => {
  const wo = require('../lib/werkopdrachten/server') as typeof import('../lib/werkopdrachten/server')
  const { Detail } = require('../app/admin/werkopdrachten/[id]/detail') as typeof import('../app/admin/werkopdrachten/[id]/detail')
  const { brusselNaarIso: op, dagBrussel, uurBrussel } = require('../lib/personeel/tijd') as typeof import('../lib/personeel/tijd')
  t.werkopdrachten = [{ id: WO, titel: 'Video', status: 'concept', prioriteit: 'normaal', versie: 1, start_op: null, deadline_op: op('2027-01-15', '17:00'), links: [], verwijderd_op: null }]
  const [rij] = t.werkopdrachten, staat = () => (rij.deadline_op ? [dagBrussel(rij.deadline_op), uurBrussel(rij.deadline_op)] : null)
  let ertussen: null | (() => void) = null
  db = nepDatabank(t, { ervoor: () => { ertussen?.(); ertussen = null } })
  server.antwoord = async ({ body }) => {
    if (body) try { await wo.wijzig(db, WO, body, team); return { ok: true } } catch (e) { return e }
    return { wo: { ...rij }, klant: null, project: null, contract: null, mensen: [], fases: [], taken: [], bestanden: [], uren: [], events: [], medewerkers: [], updates: [] }
  }
  const scherm = async () => {
    const s = await open(h(Detail, { id: WO, magAanpassen: true }))
    const vak = (label: string) => { const alles = s.velden(), i = alles.findIndex((v) => v.type === 'label' && v.tekst === label); return alles.slice(i).find((v) => v.props.onBlur)!.props }
    return { waarde: (label: string) => vak(label).defaultValue, verlaat: async (label: string, value: string) => { await vak(label).onBlur({ target: { value } }); await s.rust() } }
  }
  const [een, twee] = [await scherm(), await scherm()]
  rij.deadline_op = op('2027-01-15', '12:00') // een collega: ander uur
  await een.verlaat('Deadline', '2027-01-18')
  assert.deepEqual([staat(), een.waarde('Om')], [['2027-01-18', '12:00'], '12:00'])
  await twee.verlaat('Om', '10:00') // daar staat nog 15 januari
  assert.deepEqual(staat(), ['2027-01-18', '10:00'])
  // Net ertussen: het uur van een collega telt mee, maar kozen jullie allebei een dag, dan hoor je het.
  ertussen = () => Object.assign(rij, { versie: 90, deadline_op: op('2027-01-18', '09:30') })
  await een.verlaat('Deadline', '2027-01-19')
  assert.deepEqual([staat(), meldingen], [['2027-01-19', '09:30'], []])
  ertussen = () => Object.assign(rij, { versie: 95, deadline_op: op('2027-01-25', '09:30') })
  await een.verlaat('Deadline', '2027-01-20')
  assert.deepEqual([staat(), meldingen], [['2027-01-25', '09:30'], [`fout: ${TEKST_BOTSING}`]])
  // Weghalen, een ander uur als een collega ze intussen weghaalde, een nieuwe, en een tabblad van voor deze versie.
  await een.verlaat('Deadline', '')
  assert.equal(staat(), null)
  await twee.verlaat('Om', '11:00')
  assert.equal(staat(), null)
  await een.verlaat('Deadline', '2027-02-01')
  assert.deepEqual(staat(), ['2027-02-01', '17:00'])
  await wo.wijzig(db, WO, { deadline_op: op('2027-02-02', '08:00') }, team)
  assert.deepEqual(staat(), ['2027-02-02', '08:00'])
  await assert.rejects(wo.wijzig(db, WO, { deadline_dag: '20270-02-02' }, team), { message: 'De deadline klopt niet.' })
})

test('project: wie een collega toevoegde blijft; fases die iemand anders intussen aanpaste, geven een melding', async () => {
  const { wijzigKaart, bewaarFases } = require('../lib/uitvoering/server') as typeof import('../lib/uitvoering/server')
  const { fasesVan } = require('../lib/uitvoering/model') as typeof import('../lib/uitvoering/model')
  t.uitvoering_kaarten = [{ id: KAART, bedrijf: 'nextgensolutions', soort: 'audit', fase: fasesVan({}, 'audit')[0].key, titel: 'Audit', wie: ['An Voorbeeld', 'Jan Voorbeeld'], deadline: null, omschrijving: null }]
  await wijzigKaart(db, KAART, { wie: ['Lien Voorbeeld'], wie_gezien: ['An Voorbeeld'] }, 'Lien')
  assert.deepEqual(t.uitvoering_kaarten[0].wie.sort(), ['Jan Voorbeeld', 'Lien Voorbeeld'])

  const gezien = fasesVan({}, 'audit')
  const eerst = await bewaarFases(db, 'audit', [...gezien, { label: 'Nabespreken' }], gezien)
  await assert.rejects(bewaarFases(db, 'audit', gezien.slice(1), gezien), { message: AANGEPAST, status: 409 })
  assert.deepEqual(await bewaarFases(db, 'audit', eerst.slice(1), eerst), eerst.slice(1))
})

test('Pipeline, kaarten aanvullen: de dienst uit de titel komt enkel op een kaart die er nog geen heeft', async () => {
  const route = require('../app/api/admin/opdrachten/aanvullen/route') as typeof import('../app/api/admin/opdrachten/aanvullen/route')
  const { AanvullenDialoog } = require('../app/admin/opdrachten/aanvullen-dialoog') as typeof import('../app/admin/opdrachten/aanvullen-dialoog')
  const kaart = (id: string) => ({ id, titel: 'Website', status: 'open', diensten: [], verantwoordelijke: null, client_id: null, btw_nummer: null })
  t.opdrachten = [kaart(KAART), kaart(DEAL)]
  server.antwoord = async (v) => ofFout(await vraag(route, 'POST', v.body))
  const s = await open(h(AanvullenDialoog, { kaarten: t.opdrachten.map((o) => ({ ...o })) as any, onClose: niets, onKlaar: niets }))
  t.opdrachten[0].diensten = ['grafisch'] // een collega
  await s.klik('Bewaren')
  assert.deepEqual([t.opdrachten.map((o) => o.diensten), meldingen], [[['grafisch'], ['webdesign']], ['1 kaart aangevuld.']])
})

test('Pipeline, kaartvenster en verplaatsvraag: een dienst die een collega intussen aanduidde, blijft op de kaart', async () => {
  const route = require('../app/api/admin/opdrachten/route') as typeof import('../app/api/admin/opdrachten/route')
  const { OpdrachtVenster } = require('../app/admin/opdrachten/opdracht-venster') as typeof import('../app/admin/opdrachten/opdracht-venster')
  const { VerplaatsDialoog } = require('../app/admin/opdrachten/verplaats-dialoog') as typeof import('../app/admin/opdrachten/verplaats-dialoog')
  t.opdrachten = [{ id: KAART, titel: 'Voorbeeld', status: 'open', diensten: ['webdesign'], verantwoordelijke: 'Bram', client_id: null, klant_vrij: 'Voorbeeld', contract_id: null, invoice_id: null }]
  const [rij] = t.opdrachten
  const diensten = () => [...rij.diensten].sort()
  let wacht: Promise<void> | null = null, door = niets
  server.antwoord = async (v) => { if (!v.body) return {}; const r = ofFout(await vraag(route, 'PATCH', v.body)); await wacht; return r }
  /** Zoals het bord: na het bewaren komt de kaart opnieuw van de server. */
  const Bord = () => {
    const [o, zet] = React.useState({ ...rij })
    return h(OpdrachtVenster, { o, nieuwKolom: 'potentieel', klanten: [], contracten: [], facturen: [], namen: ['Bram'], ik: 'Bram', onClose: niets, onVerplaats: niets, onStap: niets, onVerwijder: niets, onKlantNieuw: niets, onOpgeslagen: () => zet({ ...rij }) } as any)
  }
  const s = await open(h(Bord))
  rij.diensten = ['webdesign', 'grafisch']
  wacht = new Promise((klaar) => { door = klaar })
  await s.klik('Gegevens'); await s.klik('Advertising'); await s.klik('Bewaren')
  assert.deepEqual(diensten(), ['advertising', 'grafisch', 'webdesign'])
  await s.klik('Advertising') // toch niet, terwijl het bewaren nog loopt
  door(); await s.rust()
  await s.klik('Bewaren')
  assert.deepEqual([diensten(), meldingen], [['grafisch', 'webdesign'], ['Bewaard.', 'Bewaard.']])

  // Verplaatsen: de vraag staat er enkel op een kaart zonder dienst.
  const o = { ...rij, diensten: [] } as any
  const v = await open(h(VerplaatsDialoog, { o, soort: 'afronden', contracten: [], onClose: niets, onBevestig: async (_, extra) => (await vraag(route, 'PATCH', { id: KAART, ...extra })).status === 200 }))
  await v.klik('Marketing consultancy'); await v.klik('Toch afronden')
  assert.deepEqual(diensten(), ['consultancy', 'grafisch', 'webdesign'])
})

test('verkoopafspraak: een notitie uit een ouder venster zet de afspraak niet terug op het vorige uur', async () => {
  const route = require('../app/api/admin/sales/appointments/route') as typeof import('../app/api/admin/sales/appointments/route')
  const { EditAppointment } = require('../app/admin/sales/appointments/edit-appointment') as typeof import('../app/admin/sales/appointments/edit-appointment')
  const iso = (ms: number) => new Date(ms).toISOString()
  t.sales_appointments = [{ id: DEAL, sales_client_id: 'org', status: 'booked', calendar_id: 'agenda', lead_id: null, starts_at: iso(START), ends_at: iso(START + UUR), pipeline_id: null, attendee_email: null, adres: null, notes: null, meet_url: null }]
  const [rij] = t.sales_appointments
  server.antwoord = async (v) => (v.body ? ofFout(await vraag(route, 'PATCH', v.body)) : {})
  const s = await open(h(EditAppointment, { appt: { ...rij }, pipelines: [], isAdmin: true, onClose: niets, onSaved: () => meldingen.push('bewaard') } as any))
  Object.assign(rij, { starts_at: iso(START + 24 * UUR), ends_at: iso(START + 25 * UUR) }) // een collega verzette ze
  await s.typ('Wat er aan de telefoon gezegd is (intern)', 'Neemt zijn boekhouder mee'); await s.klik('Wijzigingen opslaan')
  assert.equal(meldingen.at(-1), 'bewaard')
  assert.deepEqual([rij.starts_at, rij.ends_at, rij.notes], [iso(START + 24 * UUR), iso(START + 25 * UUR), 'Neemt zijn boekhouder mee'])
})

test('afloop van een verkoopafspraak: het bedrag en de reden van een collega blijven staan', async () => {
  const route = require('../app/api/admin/sales/outcome/route') as typeof import('../app/api/admin/sales/outcome/route')
  const { OutcomePanel } = require('../app/admin/sales/appointments/outcome-panel') as typeof import('../app/admin/sales/appointments/outcome-panel')
  const TOEN = '2026-11-20T10:00:00.000Z'
  t.sales_appointments = [{ id: DEAL, sales_client_id: 'org', setter_id: null, setter_profile_id: 's1', lead_id: null, aanwezigheid: 'gehouden', outcome: 'won', outcome_at: TOEN, outcome_by: AN, outcome_reason: null, deal_value_cents: 300_000, commission_pct: 7, tijdsbelasting: null }]
  t.sales_setters = [{ id: 's1', commission_pct: 10, onbezoldigd: false }] // Intussen kreeg de setter een ander percentage.
  const [rij] = t.sales_appointments
  server.antwoord = async (v) => ofFout(await vraag(route, 'POST', v.body))
  const s = await open(h(OutcomePanel, { appointmentId: DEAL, outcome: 'won', dealValueCents: rij.deal_value_cents, onDone: niets }))
  rij.deal_value_cents = 500_000
  await s.typ('Tijdsbelasting', '3'); await s.klik('Gewonnen vastleggen')
  assert.deepEqual([rij.deal_value_cents, rij.commission_cents, rij.tijdsbelasting], [500_000, 35_000, 3])
  // De commissie blijft in de maand en aan het percentage van toen.
  assert.deepEqual([rij.outcome_at, rij.outcome_by, rij.commission_pct], [TOEN, AN, 7])
  await s.typ('Waarde eerste contract', '4000'); await s.klik('Gewonnen vastleggen')
  assert.deepEqual([rij.deal_value_cents, rij.commission_cents, rij.tijdsbelasting], [400_000, 28_000, 3])
  Object.assign(rij, { outcome: 'lost', outcome_reason: 'Te duur' })
  await s.klik('Verloren'); await s.klik('Verloren vastleggen')
  assert.deepEqual([rij.outcome, rij.outcome_reason, rij.deal_value_cents], ['lost', 'Te duur', null])
  // Terug gewonnen is een nieuwe afloop: de datum van nu en het percentage van nu.
  await s.klik('Gewonnen'); await s.klik('Gewonnen vastleggen')
  assert.deepEqual([rij.outcome, rij.commission_pct, rij.outcome_at !== TOEN], ['won', 10, true])
})

test('nazorgcall weghalen uit een ouder venster haalt nooit een andere call weg', async () => {
  const { workflowActie } = require('../lib/ngs/workflow-levering-server') as typeof import('../lib/ngs/workflow-levering-server')
  const call = (op: string, notitie: string | null = null) => ({ op, notitie })
  t.ngs_workflows = [{ id: STORY, deal_id: DEAL, project_id: PROJECT, naam: 'Orders', fase: 'nazorg', nazorg_calls: [call('2026-12-01'), call('2026-12-08', 'Vragen'), call('2026-12-15')] }]
  const [w] = t.ngs_workflows, weg = (b: object) => workflowActie(db, { actie: 'wf.call_weg', workflow: STORY, ...b }, 'Jan')
  w.nazorg_calls = w.nazorg_calls.slice(1) // Een collega haalde de eerste call weg: alles schoof een plaats op.
  await weg({ index: 1, op: '2026-12-08', notitie: 'Vragen' })
  assert.deepEqual(w.nazorg_calls, [call('2026-12-15')])
  await assert.rejects(weg({ index: 0, op: '2026-12-08', notitie: 'Vragen' }), /Call niet gevonden/)
  await weg({ index: 0, op: '2026-12-15', notitie: null })
  assert.deepEqual(w.nazorg_calls, [])
})

test('Instellingen: een ander logo laat staan wat je typte, en niet gelezen keuzes worden niet overschreven', async (test) => {
  const route = require('../app/api/admin/instellingen/route') as typeof import('../app/api/admin/instellingen/route')
  const voorkeuren = require('../app/api/admin/instellingen/voorkeuren/route') as typeof import('../app/api/admin/instellingen/voorkeuren/route')
  const { InstellingenClient } = require('../app/admin/instellingen/instellingen-client') as typeof import('../app/admin/instellingen/instellingen-client')
  t.app_settings = [{ key: 'documenten', value: { voettekst: 'Oude voet' } }]
  let leesbaar = true
  // Een bestand gaat niet als JSON: het logo bewaart hier zelf.
  const gewoon = globalThis.fetch
  globalThis.fetch = (async (url: string, o?: RequestInit) => {
    if (!(o?.body instanceof FormData)) return gewoon(url, o)
    t.app_settings[0].value = { ...t.app_settings[0].value, logo_path: `logo/${t.app_settings[0].value.logo_path ? 'derde' : 'nieuw'}.png` }
    return Response.json({ ok: true })
  }) as typeof fetch
  test.after(() => { globalThis.fetch = gewoon })
  server.antwoord = async (v) => {
    if (v.url.endsWith('/voorkeuren')) { if (v.body) return ofFout(await vraag(voorkeuren, 'PUT', v.body)); const r = await voorkeuren.GET(); return ofFout({ status: r.status, body: await r.json() }) }
    return ofFout(v.body ? await vraag(route, 'PUT', v.body) : { status: leesbaar ? 200 : 500, body: leesbaar ? await (await route.GET()).json() : { error: 'Even niet' } })
  }
  const s = await open(h(InstellingenClient, { tab: 'documenten', verborgen: null, isAdmin: true }))
  const bestand = () => s.velden().find((v) => v.props.type === 'file')!.props.onChange({ target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } })
  const voet = s.velden().find((v) => v.props.value === 'Oude voet')!
  voet.props.onChange({ target: { value: 'Nieuwe voet' } }); await s.rust()
  await bestand(); await s.rust()
  assert.ok(s.velden().some((v) => v.props.value === 'Nieuwe voet'), 'wat je typte staat er nog')
  assert.ok(s.tekst().includes('Standaardlogo'), 'het nieuwe logo staat er')
  leesbaar = false // Ook als het herladen na het logo niet lukt.
  await bestand(); await s.rust()
  assert.ok(s.velden().some((v) => v.props.value === 'Nieuwe voet') && s.tekst().includes('Instellingen laden mislukt: Even niet'))

  t.gebruikers_voorkeuren = [{ auth_user_id: IK, verborgen_modules: ['projecten', 'info'] }]
  leesbaar = true
  db = nepDatabank(t, { fout: (tabel) => tabel === 'gebruikers_voorkeuren' && 'timeout' })
  const m = await open(h(InstellingenClient, { tab: 'modules', verborgen: null, isAdmin: true }))
  m.velden().find((v) => v.props.title === 'Enkel voor mezelf verbergen')!.props.onClick(); await m.rust()
  assert.deepEqual([t.gebruikers_voorkeuren[0].verborgen_modules, meldingen.at(-1)], [['projecten', 'info'], 'fout: Je eigen keuzes konden niet geladen worden. Herlaad de pagina.'])
})

test('belperiode: een notitie uit een ouder formulier laat de uren staan die een collega rechtzette', async () => {
  const route = require('../app/api/admin/sales/time/route') as typeof import('../app/api/admin/sales/time/route')
  const om = (uur: number) => `2026-12-14T${String(uur).padStart(2, '0')}:00:00.000Z`
  t.sales_time_entries = [{ id: 'b1', setter_id: 's1', started_at: om(8), ended_at: om(10), note: null }]
  const [rij] = t.sales_time_entries, gezien = { startIso: om(8), eindIso: om(12), note: '' }
  assert.equal((await vraag(route, 'PATCH', { id: 'b1', ...gezien, note: 'Bakkers', gezien })).status, 200)
  assert.deepEqual([rij.started_at, rij.ended_at, rij.note], [om(8), om(10), 'Bakkers'])
  // Enkel een ander begin: het geldt samen met het einde dat er nu staat.
  assert.equal((await vraag(route, 'PATCH', { id: 'b1', ...gezien, startIso: om(9), gezien })).status, 200)
  assert.deepEqual([rij.started_at, rij.ended_at, rij.note], [om(9), om(10), 'Bakkers'])
  assert.equal((await vraag(route, 'PATCH', { id: 'b1', ...gezien, startIso: om(11), gezien })).status, 400)
})

test('herinneringsmail: iets anders aanpassen zet de mail niet weer aan, en bewaren zonder wijziging mag', async () => {
  const route = require('../app/api/admin/sales/pipelines/route') as typeof import('../app/api/admin/sales/pipelines/route')
  const { ReminderSettings } = require('../components/admin/projecten/instellingen-per-bedrijf') as typeof import('../components/admin/projecten/instellingen-per-bedrijf')
  t.sales_pipelines = [{ id: 'p1', key: 'nextgenmedia', name: 'NextGenMedia', reminder_enabled: true, reminder_from: null, brochure_url: null }]
  server.antwoord = async (v) => (!v.url.endsWith('/pipelines') ? { lijsten: [] } : v.body ? ofFout(await vraag(route, 'PATCH', v.body)) : { pipelines: t.sales_pipelines.map((r) => ({ ...r })), beheerder: true })
  const s = await open(h(ReminderSettings, { onClose: niets }))
  const [rij] = t.sales_pipelines
  rij.reminder_enabled = false // een collega
  await s.typ('/brochures/Kennismaking.pdf', '/brochures/Nieuw.pdf'); await s.klik('Opslaan')
  assert.deepEqual([rij.brochure_url, rij.reminder_enabled, meldingen.at(-1)], ['/brochures/Nieuw.pdf', false, 'Opgeslagen.'])
  assert.deepEqual(await vraag(route, 'PATCH', { id: 'p1' }), { status: 200, body: { ok: true } })
})

test('scorecard en bellijst: het doel en het bedrijf dat een collega koos, blijven', async () => {
  const { bewaarScorecard } = require('../lib/ritme/server') as typeof import('../lib/ritme/server')
  const { leesScorecard } = require('../lib/ritme/model') as typeof import('../lib/ritme/model')
  const ik = { userId: IK, email: null, naam: 'Jan' } as any, gezien = leesScorecard({})
  await bewaarScorecard(db, { ...gezien, gefactureerd: { ...gezien.gefactureerd, doel: 40000 } }, ik, gezien)
  const na = await bewaarScorecard(db, { ...gezien, contracten_getekend: { ...gezien.contracten_getekend, eigenaar: 'An' } }, ik, gezien)
  assert.deepEqual([na.gefactureerd.doel, na.contracten_getekend.eigenaar], [40000, 'An'])

  const route = require('../app/api/admin/bellijsten/route') as typeof import('../app/api/admin/bellijsten/route')
  const { LijstVenster } = require('../app/admin/bellijsten/lijst-venster') as typeof import('../app/admin/bellijsten/lijst-venster')
  t.abm_lijsten = [{ id: LIJST, naam: 'Bakkers', bedrijf: 'nextgenmedia', verwijderd_op: null }]
  t.abm_bedrijven = [{ id: U(90), lijst_id: LIJST, bedrijf: 'nextgenmedia' }]
  server.antwoord = async (v) => ofFout(await vraag(route, 'POST', v.body))
  const s = await open(h(LijstVenster, { lijst: { ...t.abm_lijsten[0] } as any, vast: null, onSluit: niets, onKlaar: () => meldingen.push('klaar') }))
  t.abm_lijsten[0].bedrijf = t.abm_bedrijven[0].bedrijf = 'nextgensolutions'
  await s.typ('Naam', 'Bakkers Limburg'); await s.klik('Bewaren')
  assert.deepEqual([t.abm_lijsten[0].naam, t.abm_lijsten[0].bedrijf, t.abm_bedrijven[0].bedrijf], ['Bakkers Limburg', 'nextgensolutions', 'nextgensolutions'])
})
