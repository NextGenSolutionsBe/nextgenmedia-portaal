// Branding, de stap Voorschot betaald: de dag waarop het geld binnenkwam, een voorschot dat samen op een andere factuur
// staat, en wie de knop ziet. Echte routes, verzonnen gegevens.
// Uitvoeren: npx tsx --test tests/branding-voorschot.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
import { legeInhoud } from '../lib/offerte-fiche'
import { brandingInOfferte } from '../lib/offerte-presets'
import { voorschotTeOntvangen } from '../lib/branding/model'

const OFFERTE = '11111111-1111-4111-8111-111111111111', KLANT = '22222222-2222-4222-8222-222222222222', SAMEN = '33333333-3333-4333-8333-333333333333'
let db = nepDatabank({})
/** Wat de kijker niet mag, als 'module/actie'. */
let zonder: string[] = []
let ziet = true
const WIE = { id: 'u1', userId: 'u1', email: null }
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireStaff: async () => WIE },
  '@/lib/instellingen/laden': { magIk: async (module: string, actie: string) => (zonder.includes(`${module}/${actie}`) ? null : WIE), leesInstellingen: async () => ({}) },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => ziet, magKlantZien: async () => true, magKaartZien: async () => true, magKlantKoppelen: async () => true, andersBedrijfFout: async () => null, vastVoor: async () => null, vanVast: () => true },
  '@/lib/facturatie/factuur-taken-server': { metFactuurTaken: (f: unknown) => f },
  '@/lib/facturatie/afscherming-server': { koppelFout: async () => null },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({}) },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
M._load = function (req, ouder, main) { return req in nep ? nep[req] : laad.call(this, req, ouder, main) }
/* eslint-disable @typescript-eslint/no-require-imports */
const { brandingNaAkkoord, laadTraject } = require('../lib/branding/server') as typeof import('../lib/branding/server')
const factuur = require('../app/api/admin/invoices/[id]/route') as typeof import('../app/api/admin/invoices/[id]/route')
const opleveringen = require('../app/api/admin/opleveringen/branding/route') as typeof import('../app/api/admin/opleveringen/branding/route')
const offertes = require('../app/api/admin/offertes/branding/route') as typeof import('../app/api/admin/offertes/branding/route')
/* eslint-enable @typescript-eslint/no-require-imports */

beforeEach(async () => {
  zonder = []
  ziet = true
  db = nepDatabank({
    offertes: [{ id: OFFERTE, client_id: KLANT, merk: 'nextgenmedia', status: 'geaccepteerd', bron: 'opgemaakt', offertenummer: 'OF-2026-020', titel: 'Branding', geaccepteerd_op: '2026-11-28T09:00:00Z', klant_naam: 'Garage', inhoud: brandingInOfferte(legeInhoud('2026-11-28', '2026-12-28'), 'compleet', STANDAARD_WERKING.presets.branding) }],
    clients: [{ id: KLANT, company_name: 'Garage' }], invoices: [], offerte_events: [],
    formulier_inzendingen: [{ client_id: KLANT, created_at: '2026-12-01T10:00:00Z', formulieren: { titel: 'Intake huisstijl & logo', doel: null } }],
  })
  await brandingNaAkkoord(db, OFFERTE)
})
const traject = async () => (await laadTraject(db, OFFERTE))!
const stap = async () => (await traject()).stappen.find((s) => s.key === 'voorschot')!
/** Dezelfde vraag als de knop stuurt. */
const betaling = async (id: string, b: object) => (await factuur.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify({ action: 'betaling', ...b }) }), { params: Promise.resolve({ id }) })).status

test('het geld kwam vroeger binnen: het traject start op die dag, en ze is achteraf aan te passen of weg te halen', async () => {
  const f = db.tabellen.invoices[0]
  f.status = 'verstuurd'
  assert.equal(await betaling(f.id, { betaalstatus: 'betaald', betaald_op: '2026-12-05' }), 200)
  assert.deepEqual([(await stap()).op, (await traject()).start], ['2026-12-05', '2026-12-05'])
  const eerst = (await traject()).verwacht!
  assert.equal(await betaling(f.id, { betaalstatus: 'betaald', betaald_op: '2026-12-08' }), 200)
  assert.equal((await traject()).start, '2026-12-08')
  assert.ok((await traject()).verwacht! > eerst, 'de verwachte oplevering schuift mee')
  assert.equal(await betaling(f.id, { betaalstatus: 'niet_betaald', betaald_op: '2026-12-08' }), 200)
  assert.deepEqual([(await stap()).klaar, (await traject()).start, f.betaald_op], [false, null, null])
  assert.equal(voorschotTeOntvangen((await traject()).facturen)?.id, f.id, 'de knop staat er weer')
})

test('voorschot samen op een andere factuur: die factuur zegt of het verstuurd en betaald is', async () => {
  const deel = db.tabellen.invoices[0]
  const samen: any = { id: SAMEN, description: 'Uren november', amount_excl: 2080, amount_incl: 2516.8, status: 'te_versturen', betaalstatus: 'niet_betaald', betaald_bedrag: 0, client_id: KLANT }
  db.tabellen.invoices.push(samen)
  Object.assign(deel, { status: 'geannuleerd', gebundeld_vorige_status: 'te_versturen', gebundeld_in: SAMEN })

  assert.match((await stap()).uitleg!, /Klik op Voorschot ontvangen zodra de factuur verstuurd is/)
  assert.equal(voorschotTeOntvangen((await traject()).facturen), null, 'nog te factureren')
  samen.status = 'verstuurd'
  const open = (await traject()).facturen
  assert.deepEqual(open.map((f) => f.moment), ['start', 'concept', 'oplevering'])
  assert.deepEqual([open[0].id, open[0].titel, open[0].bedrag, open[0].status], [deel.id, deel.description, 1580, 'verstuurd'], 'eigen naam en bedrag')

  const knop = voorschotTeOntvangen(open)!
  assert.equal(knop.factuur_id, SAMEN)
  assert.equal(await betaling(knop.factuur_id, { betaalstatus: 'betaald', betaald_op: '2026-12-05' }), 200)
  const klaar = await traject()
  assert.deepEqual([klaar.start, !!klaar.verwacht, klaar.facturen[0].betaald, voorschotTeOntvangen(klaar.facturen)], ['2026-12-05', true, true, null])
  assert.deepEqual([deel.status, deel.amount_excl, samen.amount_excl], ['geannuleerd', 1580, 2080], 'aan de facturen zelf verandert enkel de betaling')

  // Gaat die factuur niet door, dan is er ook geen voorschotfactuur.
  samen.status = 'geannuleerd'
  assert.match((await stap()).uitleg!, /nog niet bij Te factureren/)
})

test('een gewone geannuleerde voorschotfactuur telt niet, en elk deel op zijn eigen factuur vraagt niets extra op', async () => {
  let lezingen = 0
  db.voor = (tabel, soort) => { if (tabel === 'invoices' && soort === 'select') lezingen++ }
  const t = await traject()
  assert.equal(lezingen, 1)
  assert.deepEqual(t.facturen.map((f) => f.factuur_id), db.tabellen.invoices.map((f) => f.id))
  db.tabellen.invoices[0].status = 'geannuleerd'
  assert.match((await stap()).uitleg!, /nog niet bij Te factureren/)
})

test('beide schermen horen of de kijker een betaling mag noteren', async () => {
  const lees = async (route: { GET: (req: NextRequest) => Promise<Response> }) => {
    const r = await route.GET(new NextRequest(`https://app.test/api?offerte=${OFFERTE}`))
    const j = await r.json() as { traject: { facturen: unknown[] } | null; mag_betaling?: boolean }
    return [r.status, j.traject?.facturen.length, j.mag_betaling]
  }
  assert.deepEqual([await lees(opleveringen), await lees(offertes)], [[200, 3, true], [200, 3, true]])
  zonder = ['invoices/aanpassen']
  assert.deepEqual([await lees(opleveringen), await lees(offertes)], [[200, 3, false], [200, 3, false]])
  // Wie aan het andere bedrijf vastzit, ziet deze offerte nergens.
  ziet = false
  assert.deepEqual([(await lees(opleveringen))[0], (await lees(offertes))[0]], [404, 404])
})

test('het blok stuurt de gekozen dag mee, naar de factuur die telt, en enkel voor wie dat mag', () => {
  const blok = readFileSync('components/admin/branding-traject.tsx', 'utf8')
  assert.match(blok, /betaalstatus, betaald_op: dag/)
  assert.match(blok, /zetVoorschot\(voorschot\.factuur_id, 'betaald'\)/)
  assert.match(blok, /setMag\(!!j\.mag_betaling\)/)
})
