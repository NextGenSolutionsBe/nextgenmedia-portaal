// Een contract naast een aanvaarde brandingofferte: die zette haar facturen al klaar, dus het contract, Slim invullen en
// Op te volgen bieden ze niet nog eens aan. En lukt een lezing niet, dan is dat nooit "er staat nog niets" of "niets vrij te geven".
// Echte routes, verzonnen gegevens.
// Uitvoeren: npx tsx --test tests/branding-contract.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
import { berekenPrijs, legeInhoud } from '../lib/offerte-fiche'
import { pakketInOfferte } from '../lib/offerte-pakket'
import { brandingInOfferte } from '../lib/offerte-presets'
import { brandingDekt, brandingSom } from '../lib/branding/model'
import { maakVoorstellen } from '../lib/facturatie/factuurvoorstellen'

const OFFERTE = '11111111-1111-4111-8111-111111111111', KLANT = '22222222-2222-4222-8222-222222222222', KAART = '33333333-3333-4333-8333-333333333333'
const CONTRACT = '44444444-4444-4444-8444-444444444444', OPLEVERING = '55555555-5555-4555-8555-555555555555', VERSIE = '66666666-6666-4666-8666-666666666666'
const HAPERT = 'geen verbinding vrij'
let db = nepDatabank({})
let logboek: string[] = []
console.warn = console.error = (...a: unknown[]) => { logboek.push(a.join(' ')) }
delete process.env.ANTHROPIC_API_KEY
const WIE = { id: 'u1', userId: 'u1', email: null, naam: 'Jan' }
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireStaff: async () => WIE },
  '@/lib/instellingen/laden': { magIk: async () => WIE, leesInstellingen: async () => ({ facturatie: {}, werking: STANDAARD_WERKING }) },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true, magKlantZien: async () => true, magKaartZien: async () => true, vastVoor: async () => null },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({}) },
  '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/contracten/pdf-herstel': { contractPdf: async () => null },
  '@/lib/opleveringen-toegang': { magOpleveringZien: async () => true },
  '@/lib/team/medewerkers-server': { controleVoor: async () => null },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
M._load = function (req, ouder, main) { return req in nep ? nep[req] : laad.call(this, req, ouder, main) }
/* eslint-disable @typescript-eslint/no-require-imports */
const { brandingNaAkkoord, brandingNaOplevering, geefFactuurVrij, geefGoedgekeurdeBrandingVrij, laadTraject } = require('../lib/branding/server') as typeof import('../lib/branding/server')
const { planFacturenUitContract, planNaOndertekening, voegFacturenToe } = require('../lib/facturatie/contract-plan-server') as typeof import('../lib/facturatie/contract-plan-server')
const { buildOpvolging } = require('../lib/notifications') as typeof import('../lib/notifications')
const plannen = require('../app/api/admin/contracts/[id]/facturen-plannen/route') as typeof import('../app/api/admin/contracts/[id]/facturen-plannen/route')
const voorstellen = require('../app/api/admin/contracts/[id]/factuurvoorstellen/route') as typeof import('../app/api/admin/contracts/[id]/factuurvoorstellen/route')
const oplevering = require('../app/api/admin/opleveringen/[id]/route') as typeof import('../app/api/admin/opleveringen/[id]/route')
const versie = require('../app/api/admin/opleveringen/[id]/versies/[vid]/route') as typeof import('../app/api/admin/opleveringen/[id]/versies/[vid]/route')
/* eslint-enable @typescript-eslint/no-require-imports */

beforeEach(async () => {
  db = nepDatabank({
    offertes: [{ id: OFFERTE, client_id: KLANT, opdracht_id: KAART, merk: 'nextgenmedia', status: 'geaccepteerd', bron: 'opgemaakt', titel: 'Branding', geaccepteerd_op: '2026-11-28T09:00:00Z', klant_naam: 'Garage', inhoud: brandingInOfferte(legeInhoud('2026-11-28', '2026-12-28'), 'compleet', STANDAARD_WERKING.presets.branding) }],
    clients: [{ id: KLANT, company_name: 'Garage', btw_nummer: 'BE0403170701' }], opdrachten: [{ id: KAART, contract_id: CONTRACT, client_id: KLANT }],
    contracts: [{ id: CONTRACT, title: 'Branding', status: 'signed', client_id: KLANT, signed_at: '2026-12-01T10:00:00Z', bedrijf: 'nextgenmedia', contract_waarde_excl: 3950, expected_invoice_count: 1, expected_invoice_amount_excl: 3950, invoice_frequency: 'eenmalig', service_slug: 'grafisch-ontwerp' }],
    opleveringen: [{ id: OPLEVERING, client_id: KLANT, titel: 'Logo', max_revisies: 2, branding_offerte_id: OFFERTE, branding_fase: 'concept' }],
    oplevering_versies: [{ id: VERSIE, oplevering_id: OPLEVERING, nummer: 1, is_finaal: true, bericht: null, gepubliceerd_op: null, verloopt_op: null, verwijderd_op: null }],
    oplevering_bestanden: [{ versie_id: VERSIE, status: 'klaar' }],
  })
  await brandingNaAkkoord(db, OFFERTE)
  logboek = []
})
const facturen = () => db.tabellen.invoices
const samen = () => facturen().reduce((s, f) => s + Number(f.amount_excl), 0)
const contract = () => db.tabellen.contracts[0]
const metId = { params: Promise.resolve({ id: CONTRACT }) }
/** Zoals de app vanzelf doet bij het ondertekenen. */
const plan = () => planFacturenUitContract(db as never, CONTRACT)
const scherm = async (qs = '') => (await plannen.GET(new NextRequest(`https://app.test/api${qs}`), metId)).json() as Promise<any>
const perPeriode = async () => (await voorstellen.GET(new NextRequest('https://app.test/api'), metId)).json() as Promise<any>
const periodes = async () => (await perPeriode()).bestaand as Record<string, string>
const teplannen = async () => (await buildOpvolging(['contracts'])).find((g) => g.key === 'facturen')?.items.map((i) => i.id) ?? []
/** Laat elke lezing van deze tabel mislukken, vanaf de zoveelste keer. */
const hapert = (tabel: string, vanaf = 1) => { let keer = 0; db.fout = (t, soort) => (t === tabel && soort === 'select' && ++keer >= vanaf ? HAPERT : undefined) }

test('de brandingofferte zette alles al klaar: het contract vraagt geen facturen meer en stelt niets nieuws voor', async () => {
  assert.deepEqual([facturen().length, samen()], [3, 3950])
  assert.deepEqual(await plan(), { status: 'al_gepland', aantal: 3 })
  assert.equal((await scherm()).facturen, 3, 'geen rood blok "nog geen facturen gepland"')
  assert.deepEqual(await teplannen(), [], 'niet in Op te volgen')

  const v = await scherm('?voorstel=1')
  assert.ok(v.facturen.length > 0)
  assert.ok(v.facturen.every((f: any) => f.bestaat), 'niets staat vanzelf aangevinkt')
  assert.match(v.opmerkingen[0], /brandingofferte .* al 3 facturen klaar \(samen €\s?3\.950/)
  assert.deepEqual(Object.keys(await periodes()), ['eenmalig'], 'ook in de voorstellen per periode')
  assert.equal(samen(), 3950)
})

test('zit er meer in het contract, dan blijft de vraag staan om de rest te plannen, en dat kan', async () => {
  contract().contract_waarde_excl = 8000
  assert.equal((await plan()).status, 'al_gepland', 'nooit vanzelf bovenop het schema')
  assert.equal((await scherm()).facturen, 0)
  assert.deepEqual(await teplannen(), [CONTRACT])
  const { facturen: v } = await scherm('?voorstel=1')
  assert.ok(v.every((f: any) => f.bestaat))
  await voegFacturenToe(db as never, CONTRACT, [{ ...v[0], titel: 'Social media', bedrag: 4050 }])
  assert.deepEqual([facturen().length, samen()], [4, 8000])
  assert.deepEqual(await teplannen(), [])
})

test('nog geen contractwaarde, gewoon bij het tekenen: dan telt wat de klant op de offerte aanvaardde', async () => {
  const offerte = db.tabellen.offertes[0], metSocialMedia = pakketInOfferte(offerte.inhoud, 'klein', false, STANDAARD_WERKING.media)
  /** Het bedrag dat de app bij de offerte bewaart. */
  const bedrag = (inhoud: typeof metSocialMedia) => berekenPrijs(inhoud.prijs, inhoud.extra).excl
  assert.deepEqual([bedrag(offerte.inhoud), bedrag(metSocialMedia)], [3950, 7520])
  contract().contract_waarde_excl = null
  const vraagt = async () => ({ rood: (await scherm()).facturen === 0, opTeVolgen: await teplannen() })
  const klaar = { rood: false, opTeVolgen: [] }, nogTePlannen = { rood: true, opTeVolgen: [CONTRACT] }

  offerte.bedrag_excl = bedrag(offerte.inhoud)
  assert.deepEqual(await vraagt(), klaar, 'enkel branding: alles staat klaar')
  offerte.bedrag_excl = bedrag(metSocialMedia)
  assert.deepEqual(await vraagt(), nogTePlannen, 'ook social media: de rest moet nog gepland worden')
  assert.deepEqual([await plan(), samen()], [{ status: 'al_gepland', aantal: 3 }, 3950], 'maar nooit vanzelf bovenop het schema')
  offerte.bedrag_excl = null
  assert.deepEqual(await vraagt(), nogTePlannen, 'niet gekend is niet klaar')
  // Een tweede aanvaarde offerte op hetzelfde project telt erbij.
  offerte.bedrag_excl = bedrag(offerte.inhoud)
  db.tabellen.offertes.push({ id: '77777777-7777-4777-8777-777777777777', opdracht_id: KAART, status: 'geaccepteerd', bron: 'pdf', bedrag_excl: 1995 })
  assert.deepEqual(await vraagt(), nogTePlannen, 'ook een website')
  // Zodra de contractwaarde er staat, telt die.
  contract().contract_waarde_excl = 3950
  assert.deepEqual(await vraagt(), klaar)
})

test('social media per maand naast branding: de brandingfacturen vinken geen enkele maand uit', async () => {
  // Een deel van het schema dat in december klaarkomt, is niet de factuur van december.
  facturen()[1].invoice_date = '2026-12-18'
  Object.assign(contract(), { contract_waarde_excl: 11120, service_slug: 'social-media', invoice_frequency: 'monthly', duration_type: '6m', start_date: '2026-12-01', expected_invoice_count: 6, expected_invoice_amount_excl: 1195 })
  const { afspraken, bestaand } = await perPeriode()
  const v = maakVoorstellen({ ...afspraken, btwPct: 21, moment: 'laatste' }, bestaand)
  assert.deepEqual([v.length, v.filter((x) => x.bestaatAl).map((x) => x.periode)], [6, []])
})

test('zonder brandingofferte op het project verandert er niets', async () => {
  for (const weg of ['offerte niet aanvaard', 'andere kaart', 'schema geannuleerd']) {
    if (weg === 'offerte niet aanvaard') db.tabellen.offertes[0].status = 'verstuurd'
    else { db.tabellen.offertes[0].status = 'geaccepteerd'; if (weg === 'andere kaart') db.tabellen.opdrachten[0].contract_id = null; else { db.tabellen.opdrachten[0].contract_id = CONTRACT; for (const f of facturen()) f.status = 'geannuleerd' } }
    assert.equal((await scherm()).facturen, 0, weg)
    assert.deepEqual(await teplannen(), [CONTRACT], weg)
    const v = await scherm('?voorstel=1')
    assert.ok(v.facturen.length > 0 && v.facturen.every((f: any) => !f.bestaat), weg)
    assert.deepEqual(await periodes(), {}, weg)
  }
  assert.equal((await plan()).status, 'gepland')
  assert.equal(facturen().filter((f) => f.contract_id === CONTRACT).reduce((s, f) => s + Number(f.amount_excl), 0), 3950)
})

test('hapert het lezen van het schema, dan plant het contract niets bij', async () => {
  // De facturen: eerst die van het contract zelf, daarna die van de brandingofferte.
  for (const [tabel, vanaf] of [['opdrachten', 1], ['offertes', 1], ['invoices', 2]] as const) {
    hapert(tabel, vanaf)
    await assert.rejects(plan(), { message: HAPERT }, tabel)
    db.fout = null
    assert.deepEqual([facturen().length, samen()], [3, 3950], tabel)
  }
  // Bij het ondertekenen komt het in het logboek van het contract; daarna telt het schema gewoon weer mee.
  hapert('offertes')
  await planNaOndertekening(db as never, CONTRACT)
  db.fout = null
  assert.deepEqual([samen(), db.tabellen.contract_facturatie_log.at(-1)?.sync_status, (await scherm()).facturen], [3950, 'fout', 3])
  // Op te volgen: niet te lezen is geen lijst van contracten zonder facturen.
  contract().contract_waarde_excl = 8000
  hapert('invoices')
  assert.deepEqual(await teplannen(), [])
})

test('de waarde van het schema: wat samen op een andere factuur van het schema staat telt één keer', () => {
  const f = (id: string, amount_excl: number | string, gebundeld_in: string | null = null) => ({ id, amount_excl, gebundeld_in })
  const samengevoegd = [f('a', '2765'), f('b', 1185, 'a'), f('c', 1185)]
  assert.equal(brandingSom(samengevoegd), 3950)
  assert.equal(brandingSom([f('a', 1580, 'elders'), f('b', 1185)]), 2765, 'op een factuur buiten het schema: het eigen bedrag')
  const bij = (aanvaard: number | null) => ({ facturen: samengevoegd, aanvaard })
  assert.deepEqual([3950, '3950.00', 3951].map((w) => brandingDekt(bij(null), w)), [true, true, false])
  assert.deepEqual([3950, 7520, null].map((aanvaard) => brandingDekt(bij(aanvaard), null)), [true, false, false], 'zonder contractwaarde')
  assert.deepEqual([brandingDekt(undefined, 0), brandingDekt({ facturen: [], aanvaard: 0 }, null)], [false, false])
})

test('goedgekeurd: hapert het lezen, dan is dat een fout en geen "niets vrij te geven"', async () => {
  const wacht = facturen().find((f) => f.wacht_op === 'branding_concept')!
  db.tabellen.oplevering_versies[0].gepubliceerd_op = '2026-12-10T10:00:00Z'
  for (const tabel of ['opleveringen', 'oplevering_versies', 'oplevering_feedback', 'invoices']) {
    hapert(tabel)
    await assert.rejects(brandingNaOplevering(db, OPLEVERING), { message: HAPERT }, tabel)
    db.fout = null
    assert.equal(wacht.wacht_op, 'branding_concept', tabel)
  }
  db.fout = (t, soort) => (t === 'invoices' && soort === 'update' ? HAPERT : undefined)
  await assert.rejects(brandingNaOplevering(db, OPLEVERING), { message: HAPERT }, 'ook als het vrijgeven zelf niet lukt')
  hapert('invoices')
  await assert.rejects(geefFactuurVrij(db, wacht.id, null), { message: HAPERT }, 'Nu klaarzetten')
  hapert('opleveringen')
  await assert.rejects(laadTraject(db, OFFERTE), { message: HAPERT }, 'het traject')
  db.fout = null
  assert.equal(await brandingNaOplevering(db, OPLEVERING), 1)
  assert.equal(wacht.wacht_op, null)
})

test('bleef een factuur wachten na een goedkeuring, dan geeft de planner ze later vrij, en enkel die', async () => {
  const wachtOp = () => facturen().map((f) => f.wacht_op ?? null)
  const vooraf = wachtOp()
  assert.deepEqual(await geefGoedgekeurdeBrandingVrij(db), { vrij: 0, fout: 0 }, 'nog niet goedgekeurd')
  assert.deepEqual(wachtOp(), vooraf)
  db.tabellen.oplevering_versies[0].gepubliceerd_op = '2026-12-10T10:00:00Z'
  for (const tabel of ['invoices', 'opleveringen']) { hapert(tabel); await assert.rejects(geefGoedgekeurdeBrandingVrij(db), { message: HAPERT }, tabel) }
  // Eén oplevering die niet te lezen is, houdt de andere niet tegen: ze telt als fout en komt de volgende ronde.
  hapert('oplevering_versies'); assert.deepEqual(await geefGoedgekeurdeBrandingVrij(db), { vrij: 0, fout: 1 })
  db.fout = null
  assert.deepEqual(await geefGoedgekeurdeBrandingVrij(db), { vrij: 1, fout: 0 })
  assert.deepEqual(wachtOp(), vooraf.map((w) => (w === 'branding_concept' ? null : w)), 'de factuur bij de oplevering blijft wachten')
  assert.deepEqual(await geefGoedgekeurdeBrandingVrij(db), { vrij: 0, fout: 0 })
})

test('delen en koppelen lukken altijd; hapert het vrijgeven van de factuur, dan staat dat in het logboek', async () => {
  const vraag = (b: Rij) => new NextRequest('https://app.test/api', { method: 'PATCH', body: JSON.stringify(b) })
  const acties: [string, () => Promise<Response>][] = [
    ['na delen', () => versie.PATCH(vraag({ publiceer: true }), { params: Promise.resolve({ id: OPLEVERING, vid: VERSIE }) })],
    ['na koppelen', () => oplevering.PATCH(vraag({ branding_offerte_id: OFFERTE, branding_fase: 'concept' }), { params: Promise.resolve({ id: OPLEVERING }) })],
  ]
  for (const [wanneer, doe] of acties) {
    logboek = []
    db.fout = (t, soort) => (t === 'invoices' && soort === 'select' ? HAPERT : undefined)
    assert.equal((await doe()).status, 200, wanneer)
    db.fout = null
    assert.deepEqual(logboek, [`[branding] ${wanneer}: ${HAPERT}`])
  }
  assert.equal((await acties[1][1]()).status, 200)
  assert.equal(facturen().find((f) => String(f.voorstel_sleutel).endsWith('-concept'))!.wacht_op, null)
})
