// Branding: de facturen van het betaalschema komen er één keer per offerte, en het traject krijgt zijn startdag
// met de knop Voorschot ontvangen.
// Uitvoeren: npx tsx --test tests/branding-eenmalig.test.ts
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
import { starttoestand, voorschotTeOntvangen } from '../lib/branding/model'

const OFFERTE = '11111111-1111-4111-8111-111111111111', KLANT = '22222222-2222-4222-8222-222222222222'
let db = nepDatabank({})
const WIE = { id: 'u1', userId: 'u1', email: null }
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireStaff: async () => WIE },
  '@/lib/instellingen/laden': { magIk: async () => WIE, leesInstellingen: async () => ({}) },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true },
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
/* eslint-enable @typescript-eslint/no-require-imports */

beforeEach(() => {
  db = nepDatabank({
    offertes: [{ id: OFFERTE, client_id: KLANT, merk: 'nextgenmedia', status: 'geaccepteerd', bron: 'opgemaakt', offertenummer: 'OF-2026-020', titel: 'Branding', geaccepteerd_op: '2026-11-28T09:00:00Z', klant_naam: 'Garage', inhoud: brandingInOfferte(legeInhoud('2026-11-28', '2026-12-28'), 'compleet', STANDAARD_WERKING.presets.branding) }],
    clients: [{ id: KLANT, company_name: 'Garage' }], invoices: [], offerte_events: [], formulier_inzendingen: [],
  })
})
const na = () => brandingNaAkkoord(db, OFFERTE)
const standen = () => db.tabellen.invoices.map((f) => `${String(f.voorstel_sleutel).split(':')[2]} ${f.status}`)
const ALLE = ['1-start', '2-concept', '3-oplevering']

test('de offerte nog eens aanvaarden haalt geannuleerde of samengevoegde facturen niet terug', async () => {
  assert.equal((await na()).aantal, 3)
  db.tabellen.invoices.forEach((f, i) => Object.assign(f, { status: 'geannuleerd', ...(i === 1 ? { gebundeld_in: 'andere-factuur' } : {}) }))
  assert.equal((await na()).aantal, 0)
  assert.deepEqual(standen(), ALLE.map((k) => `${k} geannuleerd`))
})

test('ook als de regel in de tijdlijn van de offerte toen niet bewaard werd', async () => {
  db.fout = (tabel, soort) => (tabel === 'offerte_events' && soort === 'insert' ? 'databank bezet' : undefined)
  await na()
  db.fout = null
  assert.equal(db.tabellen.offerte_events.length, 0)
  db.tabellen.invoices[0].status = 'geannuleerd'
  assert.equal((await na()).aantal, 0)
  assert.deepEqual(standen(), ['1-start geannuleerd', '2-concept te_versturen', '3-oplevering te_versturen'])
})

test('lukt één factuur niet, dan komen de andere er wel, en vult de volgende keer enkel aan wat ontbreekt', async () => {
  let n = 0
  // De tweede factuur, twee keer na elkaar: na één keer probeert de app het zelf nog eens.
  db.fout = (tabel, soort) => (tabel === 'invoices' && soort === 'insert' && [2, 3].includes(++n) ? 'databank bezet' : undefined)
  await assert.rejects(na())
  db.fout = null
  assert.deepEqual(standen(), ['1-start te_versturen', '3-oplevering te_versturen'])
  assert.equal((await na()).aantal, 1)
  assert.deepEqual(standen().sort(), ALLE.map((k) => `${k} te_versturen`))
  assert.equal((await na()).aantal, 0)
})

test('een factuur van het schema komt er nooit zonder haar omschrijving', async () => {
  db.tabellen.invoice_lines = []
  let n = 0
  db.fout = (tabel, soort) => (tabel === 'invoice_lines' && soort === 'insert' && [1, 3, 4].includes(++n) ? 'databank bezet' : undefined)
  await assert.rejects(na())
  db.fout = null
  // De eerste keer lukte de regel pas bij de tweede poging; de tweede factuur raakte er niet mee en is er dus niet.
  assert.deepEqual(standen(), ['1-start te_versturen', '3-oplevering te_versturen'])
  assert.deepEqual(db.tabellen.invoice_lines.map((r) => r.invoice_id), db.tabellen.invoices.map((f) => f.id))
})

test('niet na te kijken wat er al is: dan komen er geen facturen bij', async () => {
  await na()
  db.tabellen.invoices.forEach((f) => { f.status = 'geannuleerd' })
  for (const stuk of ['offerte_events', 'invoices']) {
    db.fout = (tabel, soort) => (tabel === stuk && soort === 'select' ? 'databank bezet' : undefined)
    await assert.rejects(na(), stuk)
    db.fout = null
    assert.equal(db.tabellen.invoices.length, 3, stuk)
  }
})

test('de betaaltermijn even niet te lezen: de facturen komen er toch, met de gewone 30 dagen', async () => {
  db.fout = (tabel) => (tabel === 'bedrijven' ? 'databank bezet' : undefined)
  assert.equal((await na()).aantal, 3)
  assert.deepEqual(db.tabellen.invoices.map((f) => f.payment_term_days), [30, 30, 30])
})

test('de instellingen even niet te lezen: het schema dat op de offerte staat telt, de facturen komen er toch', async () => {
  db.fout = (tabel) => (tabel === 'app_settings' ? 'canceling statement due to statement timeout' : undefined)
  assert.equal((await na()).aantal, 3)
  assert.deepEqual(standen(), ALLE.map((k) => `${k} te_versturen`))
})

test('een offerte zonder branding heeft de instellingen niet nodig; een brandingofferte zonder eigen schema wel', async () => {
  db.fout = (tabel) => (tabel === 'app_settings' ? 'canceling statement due to statement timeout' : undefined)
  const o = db.tabellen.offertes[0], metBranding = o.inhoud
  o.inhoud = { ...metBranding, extra: [] }
  assert.equal((await na()).aantal, 0)
  const zonder = structuredClone(metBranding)
  const wis = (x: any): void => { if (x && typeof x === 'object') for (const k of Object.keys(x)) { if (/schema/i.test(k)) delete x[k]; else wis(x[k]) } }
  wis(zonder); o.inhoud = zonder
  const heeft = require('../lib/offerte-presets').brandingUitInhoud(require('../lib/offerte-fiche').leesInhoud(zonder)) // eslint-disable-line @typescript-eslint/no-require-imports
  assert.ok(heeft && !heeft.schema, 'proef: branding zonder schema')
  await assert.rejects(na())
  assert.equal(db.tabellen.invoices.length, 0)
})

test('Voorschot ontvangen: enkel bij een verstuurde, onbetaalde voorschotfactuur, en daarna heeft het traject een startdag', async () => {
  await na()
  db.tabellen.formulier_inzendingen = [{ client_id: KLANT, created_at: '2026-12-01T10:00:00Z', formulieren: { titel: 'Intake huisstijl & logo', doel: null } }]
  const start = db.tabellen.invoices[0]
  const traject = async () => (await laadTraject(db, OFFERTE))!
  assert.equal(voorschotTeOntvangen((await traject()).facturen), null, 'nog te factureren')
  start.status = 'verstuurd'
  const open = await traject()
  assert.equal(voorschotTeOntvangen(open.facturen)?.id, start.id)
  assert.deepEqual([open.start, open.verwacht], [null, null])
  assert.match(open.stappen.find((s) => s.key === 'voorschot')!.uitleg!, /Klik op Voorschot ontvangen/)

  // Dezelfde vraag als de knop stuurt.
  const r = await factuur.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify({ action: 'betaling', betaalstatus: 'betaald' }) }), { params: Promise.resolve({ id: start.id }) })
  assert.equal(r.status, 200)
  const klaar = await traject()
  assert.equal(voorschotTeOntvangen(klaar.facturen), null)
  assert.equal(klaar.start, start.betaald_op)
  assert.ok(klaar.verwacht)
  assert.equal(start.amount_excl, 1580, 'aan het bedrag verandert niets')
})

test('de stap Voorschot verwijst naar een knop die er is', () => {
  const uitleg = (bestaat: boolean) => starttoestand({ aanvaardOp: '2026-11-28', voorschotBetaaldOp: null, voorschotBestaat: bestaat, vragenlijstOp: null, sjabloon: true, verstuurd: false }).stappen[1].uitleg
  assert.match(uitleg(true)!, /Voorschot ontvangen/)
  assert.match(uitleg(false)!, /nog niet bij Te factureren/)
  const blok = readFileSync('components/admin/branding-traject.tsx', 'utf8')
  assert.match(blok, /voorschotTeOntvangen\(t\.facturen\)/)
  assert.match(blok, /action: 'betaling', betaalstatus/)
  assert.match(blok, /Voorschot ontvangen<\/button>/)
})
