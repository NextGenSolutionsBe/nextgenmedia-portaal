// Uitgaven vennoten: een akkoord geldt voor wat er op het scherm stond. Paste een collega het intussen aan, dan weigert
// de app en kijk je het eerst opnieuw na. De echte schermen en de echte route, met een nagebootste databank.
// Uitvoeren: npx tsx --test tests/vennoot-akkoord-gezien.test.ts
import { meldingen, nep, open, server } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { nepDatabank } from './hulp-databank'
import { extraTekst, terugkerendTekst, uitgaveTekst } from '../lib/vennoot-uitgaven'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
let db: any = null, t: Record<string, any[]> = {}, ik = 'chiara'
Object.assign(nep, {
  'server-only': {},
  'next/cache': { revalidatePath: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireAdmin: async () => ({ id: ik, email: [ik, 'voorbeeld.test'].join('@') }) },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/account-server': { leesProfiel: async () => null },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_soorten: unknown, f: unknown) => f },
  '@/components/admin/persoon-foto': { PersoonFoto: () => null },
})
const route = require('../app/api/admin/vennoten/route') as typeof import('../app/api/admin/vennoten/route')
const { laadVennotenData } = require('../lib/vennoot-uitgaven-server') as typeof import('../lib/vennoot-uitgaven-server')
const { VennotenClient } = require('../app/admin/vennoten/vennoten-client') as typeof import('../app/admin/vennoten/vennoten-client')
const { ExtraBudgetKaart, ExtraVenster, VastBudgetKaart } = require('../app/admin/vennoten/extra-budget') as typeof import('../app/admin/vennoten/extra-budget')
const { TerugkerendKaart } = require('../app/admin/vennoten/terugkerend') as typeof import('../app/admin/vennoten/terugkerend')
const { UitgaveVenster } = require('../app/admin/vennoten/uitgave-venster') as typeof import('../app/admin/vennoten/uitgave-venster')

const AANGEPAST = 'Dit werd intussen aangepast. Herlaad de pagina en kijk het opnieuw na.'
const VANDAAG = '2026-12-25', id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const niets = () => {}
/** Een vraag aan de route, als deze vennoot. */
const vraag = async (wie: string, body: unknown): Promise<{ status: number; body: any }> => {
  ik = wie
  const r = await route.POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify(body) }) as any)
  return { status: r.status, body: await r.json() }
}
let status = 0
/** Een vraag aan de databank die mislukt: "tabel soort". */
let storing = ''
const laad = () => laadVennotenData(db, 'chiara')
const klaar = (m: string) => { meldingen.push(m) }

beforeEach(() => {
  const archief = { gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, bewijs_pad: null, bewijs_naam: null, created_at: '2026-12-20T09:00:00Z', created_by: 'Bram' }
  t = {
    app_settings: [{ key: 'vesting_vennoten', value: { marco: { naam: 'Marco', user_ids: ['marco'] }, bram: { naam: 'Bram', user_ids: ['bram'] }, chiara: { naam: 'Chiara', user_ids: ['chiara'] } } }],
    vennoot_regels: [], vennoot_regels_handtekeningen: [],
    vennoot_uitgaven: [{ id: id(1), vennoot: 'bram', datum: '2026-12-20', omschrijving: 'Lunch', doel: 'Klantbezoek', bedrag: 50, verdeling: null, ...archief }], vennoot_uitgave_akkoorden: [],
    vennoot_budget_extra: [
      { id: id(2), vennoten: ['bram'], maand: '2026-12', bedrag: 100, reden: 'Laptoptas privé betaald', soort: 'eenmalig', ...archief },
      { id: id(3), vennoten: ['bram'], maand: '2027-01', bedrag: 300, reden: 'Afgesproken in het overleg', soort: 'vanaf', ...archief },
    ], vennoot_budget_extra_akkoorden: [],
    vennoot_terugkerend: [{ id: id(4), vennoot: 'bram', omschrijving: 'Fiets', doel: 'Verplaatsingen', bedrag: 80, frequentie: 'maand', start_datum: '2026-12-01', eind_datum: null, ...archief }], vennoot_terugkerend_akkoorden: [],
  }
  storing = ''
  db = nepDatabank(t, { fout: (tabel, soort) => storing === `${tabel} ${soort}` && 'databank bezet' })
  meldingen.length = 0
  server.antwoord = async (v) => { const r = await vraag('chiara', v.body); status = r.status; return r.status === 200 ? r.body : new Error(r.body.error) }
})

type Data = Awaited<ReturnType<typeof laad>>
const extra = (d: Data, n: number) => d.extras.find((e) => e.id === id(n))!
/** Elke knop Akkoord: het scherm, wat een collega intussen aanpast en welke tekst bewaard wordt. */
const KNOPPEN: [string, (d: Data) => any, string, () => string, Record<string, unknown>, string][] = [
  ['uitgave', (d) => h(VennotenClient, { data: { ...d, extras: [], terugkerend: [] }, vandaag: VANDAAG, beginVennoot: null, regelsOpen: false, akkoordFilter: true }), 'vennoot_uitgave_akkoorden', () => uitgaveTekst(t.vennoot_uitgaven[0] as any),
    { actie: 'wijzig', id: id(1), vennoot: 'bram', datum: '2026-12-20', omschrijving: 'Lunch', doel: 'Klantbezoek', bedrag: '500' }, 'akkoord'],
  ['extra budget', (d) => h(ExtraBudgetKaart, { data: d, huidigeMaand: '2026-12', periode: null, label: 'alles', vennoot: null, onNieuw: niets, onBewerk: niets, onKlaar: klaar }), 'vennoot_budget_extra_akkoorden', () => extraTekst(t.vennoot_budget_extra[0] as any),
    { actie: 'extra.wijzig', id: id(2), vennoten: ['bram'], maand: '2026-12', bedrag: '2000', reden: 'Laptoptas privé betaald' }, 'extra.akkoord'],
  ['extra budget, venster', (d) => h(ExtraVenster, { e: extra(d, 2), data: d, huidigeMaand: '2026-12', beginVennoot: null, onSluit: niets, onKlaar: klaar } as any), 'vennoot_budget_extra_akkoorden', () => extraTekst(t.vennoot_budget_extra[0] as any),
    { actie: 'extra.wijzig', id: id(2), vennoten: ['bram'], maand: '2026-12', bedrag: '2000', reden: 'Laptoptas privé betaald' }, 'extra.akkoord'],
  ['budget vanaf een maand', (d) => h(VastBudgetKaart, { data: d, huidigeMaand: '2026-12', vennoot: null, onNieuw: niets, onBewerk: niets, onKlaar: klaar }), 'vennoot_budget_extra_akkoorden', () => extraTekst(t.vennoot_budget_extra[1] as any),
    { actie: 'extra.wijzig', id: id(3), soort: 'vanaf', vennoten: ['bram'], maand: '2027-01', bedrag: '3000', reden: 'Afgesproken in het overleg' }, 'extra.akkoord'],
  ['terugkerende uitgave', (d) => h(TerugkerendKaart, { data: d, vandaag: VANDAAG, vennoot: null, onNieuw: niets, onBewerk: niets, onKlaar: klaar }), 'vennoot_terugkerend_akkoorden', () => terugkerendTekst(t.vennoot_terugkerend[0] as any),
    { actie: 'terugkerend.wijzig', id: id(4), vennoot: 'bram', omschrijving: 'Fiets', doel: 'Verplaatsingen', bedrag: '800', frequentie: 'maand', start_datum: '2026-12-01', eind_datum: '' }, 'terugkerend.akkoord'],
  ['terugkerende uitgave, venster', (d) => h(UitgaveVenster, { t: d.terugkerend[0], beginVennoot: null, data: d, vandaag: VANDAAG, onSluit: niets, onKlaar: klaar }), 'vennoot_terugkerend_akkoorden', () => terugkerendTekst(t.vennoot_terugkerend[0] as any),
    { actie: 'terugkerend.wijzig', id: id(4), vennoot: 'bram', omschrijving: 'Fiets', doel: 'Verplaatsingen', bedrag: '800', frequentie: 'maand', start_datum: '2026-12-01', eind_datum: '' }, 'terugkerend.akkoord'],
]

for (const [naam, scherm, tabel, tekst, wijziging, actie] of KNOPPEN) test(`${naam}: akkoord enkel op wat er op het scherm stond`, async () => {
  const vanChiara = () => t[tabel].filter((a) => a.vennoot === 'chiara').map((a) => a.inhoud_tekst)
  const oud = await open(scherm(await laad()))
  assert.equal((await vraag('bram', { ...wijziging, gezien: tekst() })).status, 200)
  await oud.klik('Akkoord')
  assert.deepEqual([status, meldingen, vanChiara()], [409, [`fout: ${AANGEPAST}`], []])
  // Een tabblad van vóór deze versie stuurt niet mee wat het toonde: zelfde melding.
  assert.deepEqual(await vraag('chiara', { actie, id: wijziging.id }), { status: 409, body: { error: AANGEPAST } })
  if (wijziging.actie !== 'wijzig') assert.equal((await vraag('chiara', wijziging)).status, 409, 'aanpassen is ook akkoord gaan')
  assert.deepEqual(vanChiara(), [])

  meldingen.length = 0
  const nieuw = await open(scherm(await laad()))
  await nieuw.klik('Akkoord')
  assert.deepEqual([status, meldingen, vanChiara()], [200, ['Akkoord gegeven.'], [tekst()]])
})

test('stoppen en aanpassen tellen ook als akkoord: enkel op wat je zag, en wat je typte blijft staan', async () => {
  const d = await laad()
  // Bram zet intussen het bedrag hoger en voegt bij het extra budget een document toe.
  assert.equal((await vraag('bram', { actie: 'terugkerend.wijzig', id: id(4), vennoot: 'bram', omschrijving: 'Fiets', doel: 'Verplaatsingen', bedrag: '800', frequentie: 'maand', start_datum: '2026-12-01', eind_datum: '', gezien: terugkerendTekst(t.vennoot_terugkerend[0] as any) })).status, 200)
  Object.assign(t.vennoot_budget_extra[0], { bewijs_pad: 'x/factuur.pdf', bewijs_naam: 'factuur.pdf' })

  const terug = await open(h(UitgaveVenster, { t: d.terugkerend[0], beginVennoot: null, data: d, vandaag: VANDAAG, onSluit: niets, onKlaar: klaar }))
  await terug.klik('Stoppen')
  await terug.klik('Stoppen')
  assert.deepEqual([meldingen.splice(0), t.vennoot_terugkerend[0].eind_datum, t.vennoot_terugkerend_akkoorden.map((a) => a.vennoot)], [[`fout: ${AANGEPAST}`], null, ['bram']])
  await terug.klik('Wijzigingen bewaren')
  assert.deepEqual([meldingen.splice(0), t.vennoot_terugkerend[0].bedrag], [[`fout: ${AANGEPAST}`], 800])

  const venster = await open(h(ExtraVenster, { e: extra(d, 2), data: d, huidigeMaand: '2026-12', beginVennoot: null, onSluit: niets, onKlaar: klaar } as any))
  const reden = 'bv. Factuur van de fotograaf privé betaald, of: we spraken af dat iedereen in mei € 500 extra mag.'
  await venster.typ(reden, 'Een duidelijkere reden')
  await venster.klik('Wijzigingen bewaren')
  assert.deepEqual([meldingen.splice(0), venster.waarde(reden), t.vennoot_budget_extra[0].reden, t.vennoot_budget_extra_akkoorden.length], [[`fout: ${AANGEPAST}`], 'Een duidelijkere reden', 'Laptoptas privé betaald', 0])

  // Na herladen gaat alles zoals altijd: aangepast of gestopt, en meteen zelf akkoord.
  const nu = await laad()
  const opnieuw = await open(h(ExtraVenster, { e: extra(nu, 2), data: nu, huidigeMaand: '2026-12', beginVennoot: null, onSluit: niets, onKlaar: klaar } as any))
  await opnieuw.typ(reden, 'Een duidelijkere reden')
  await opnieuw.klik('Wijzigingen bewaren')
  assert.deepEqual([meldingen.splice(0), t.vennoot_budget_extra_akkoorden.map((a) => [a.vennoot, a.inhoud_tekst])], [['Extra budget aangepast.'], [['chiara', extraTekst(t.vennoot_budget_extra[0] as any)]]])
  const stop = await open(h(UitgaveVenster, { t: nu.terugkerend[0], beginVennoot: null, data: nu, vandaag: VANDAAG, onSluit: niets, onKlaar: klaar }))
  await stop.klik('Stoppen')
  await stop.klik('Stoppen')
  assert.deepEqual([meldingen.splice(0), t.vennoot_terugkerend[0].eind_datum, t.vennoot_terugkerend_akkoorden.at(-1)?.inhoud_tekst], [['Gestopt. Wat al betaald is, blijft meetellen.'], VANDAAG, terugkerendTekst(t.vennoot_terugkerend[0] as any)])
})

test('een uitgave aanpassen: wat een collega intussen veranderde, blijft staan, en wat je typte ook', async () => {
  const venster = async () => { const d = await laad(); return open(h(UitgaveVenster, { u: d.uitgaven[0], beginVennoot: null, data: d, vandaag: VANDAAG, onSluit: niets, onKlaar: klaar })) }
  const rij = () => t.vennoot_uitgaven[0], body = { actie: 'wijzig', id: id(1), vennoot: 'bram', datum: '2026-12-20', omschrijving: 'Lunch', doel: 'Klantbezoek', bedrag: '80' }
  const oud = await venster()
  // Bram zet het bedrag op 80, het venster van Chiara toont nog 50.
  assert.equal((await vraag('bram', { ...body, gezien: uitgaveTekst(rij()) })).status, 200)
  await oud.typ('Waarvoor dient het', 'Lunch met de klant')
  await oud.klik('Wijzigingen bewaren')
  assert.deepEqual([meldingen.splice(0), rij().bedrag, rij().doel, oud.waarde('Waarvoor dient het')], [[`fout: ${AANGEPAST}`], 80, 'Klantbezoek', 'Lunch met de klant'])
  // Een tabblad van vóór deze versie stuurt niet mee wat het toonde: zelfde melding.
  assert.deepEqual([await vraag('chiara', { ...body, bedrag: '50' }), rij().bedrag], [{ status: 409, body: { error: AANGEPAST } }, 80])
  assert.equal((await vraag('chiara', { ...body, id: id(8), gezien: uitgaveTekst(rij()) })).status, 404)
  // Lukt het nakijken niet, dan verandert er niets.
  storing = 'vennoot_uitgaven select'
  assert.deepEqual([(await vraag('chiara', { ...body, bedrag: '50', gezien: uitgaveTekst(rij()) })).status, rij().bedrag], [500, 80])
  storing = ''
  // Na herladen gaat het zoals altijd.
  const nieuw = await venster()
  await nieuw.typ('Waarvoor dient het', 'Lunch met de klant')
  await nieuw.klik('Wijzigingen bewaren')
  assert.deepEqual([meldingen.splice(0), rij().bedrag, rij().doel], [['Uitgave aangepast.'], 80, 'Lunch met de klant'])
})

test('voorstellen: lukt je eigen akkoord even niet, dan staat het er één keer en geef je het met de knop', async () => {
  for (const [soort, tabel, body, tekst] of [
    ['extra', 'vennoot_budget_extra', { vennoten: ['bram'], maand: '2027-02', bedrag: '100', reden: 'Laptoptas privé betaald' }, extraTekst],
    ['terugkerend', 'vennoot_terugkerend', { vennoot: 'bram', omschrijving: 'Parking', doel: 'Klantbezoek', bedrag: '20', frequentie: 'maand', start_datum: '2026-12-01', eind_datum: '' }, terugkerendTekst],
  ] as const) {
    const er = t[tabel].length
    storing = `${tabel}_akkoorden insert`
    // Een fout zou het nog eens laten bewaren: dan telt het bedrag twee keer.
    assert.equal((await vraag('bram', { actie: `${soort}.nieuw`, ...body })).status, 200)
    assert.deepEqual([t[tabel].length, t[`${tabel}_akkoorden`].length], [er + 1, 0])
    const rij = Object.assign(t[tabel][er], { id: id(9) })
    const akkoord = () => vraag('bram', { actie: `${soort}.akkoord`, id: rij.id, gezien: (tekst as (r: any) => string)(rij) })
    assert.equal((await akkoord()).status, 500)
    storing = ''
    assert.equal((await akkoord()).status, 200)
    assert.deepEqual(t[`${tabel}_akkoorden`].map((a) => a.vennoot), ['bram'])
  }
})
