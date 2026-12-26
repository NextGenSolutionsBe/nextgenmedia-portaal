// Branding: haperde de databank toen de klant goedkeurde, dan zet de planner de factuur van die fase alsnog klaar. Wat niet
// goedgekeurd is, blijft wachten. Uitvoeren: npx tsx --test tests/branding-vangnet.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'module'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = ID(1), B = ID(2), C = ID(3)
const STORING = 'canceling statement due to statement timeout'

let bank: any
const M = Module as any, vorige = M._load
/** De andere stappen van de planner doen hier niets. */
const stil = new Proxy({}, { get: (_t, naam) => (naam === '__esModule' || naam === 'then' ? undefined : naam === 'ontbrekendeMedia' ? () => [] : async () => (naam === 'cronToegang' ? 'ja' : { fouten: [] })) })
M._load = function (req: string, parent: { filename?: string } | undefined, isMain: boolean) {
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => bank }
  // Een import() in de route komt hier binnen met het volledige pad en zonder ouder.
  const uitPlanner = !parent || /cron\/klantmeetings\/route/.test(parent.filename ?? '')
  return uitPlanner && /\/lib\//.test(req) && !/node_modules|branding|herkansing/.test(req) ? stil : vorige.call(this, req, parent, isMain)
}
const { brandingNaOplevering } = require('../lib/branding/server') as typeof import('../lib/branding/server')
const planner = require('../app/api/cron/klantmeetings/route') as typeof import('../app/api/cron/klantmeetings/route')

const factuur = (offerte: string, deel: string, wacht_op: string | null) => ({ id: `${offerte}:${deel}`, voorstel_sleutel: `branding:${offerte}:${deel}`, status: 'te_versturen', wacht_op, payment_term_days: 30, invoice_date: '2026-12-01', due_date: '2026-12-31' })
const wacht = () => bank.tabellen.invoices.filter((f: any) => f.wacht_op).map((f: any) => f.id)

test('een goedgekeurde fase waarvan de factuur bleef wachten, komt in de volgende ronde vrij', async () => {
  const oplevering = (id: string, offerte: string, fase: string) => ({ id, branding_offerte_id: offerte, branding_fase: fase })
  const versie = (id: string, oplevering_id: string, is_finaal: boolean) => ({ id, oplevering_id, nummer: 1, is_finaal, gepubliceerd_op: '2026-12-10T10:00:00Z', verloopt_op: null, verwijderd_op: null })
  bank = nepDatabank({
    invoices: [factuur(A, '1-start', null), factuur(A, '2-concept', 'branding_concept'), factuur(A, '3-oplevering', 'branding_oplevering'), factuur(B, '3-oplevering', 'branding_oplevering'), factuur(C, '2-concept', 'branding_concept')],
    // A: concept goedgekeurd door de klant. B: finale versie gedeeld. C: gedeeld, nog geen antwoord.
    opleveringen: [oplevering(ID(11), A, 'concept'), oplevering(ID(12), B, 'oplevering'), oplevering(ID(13), C, 'concept')],
    oplevering_versies: [versie(ID(21), ID(11), false), versie(ID(22), ID(12), true), versie(ID(23), ID(13), false)],
    oplevering_feedback: [{ id: ID(31), oplevering_id: ID(11), versie_id: ID(21), soort: 'goedkeuring' }],
  })
  const [conceptA, eindA, eindB, conceptC] = wacht()
  const ronde = async () => (await (await planner.POST({} as never)).json())
  const log = [console.error, console.warn]; console.error = () => {}; console.warn = () => {}

  // Op het moment zelf lukt het vrijgeven niet.
  bank.fout = (t: string, s: string) => (t === 'invoices' && s === 'update' ? STORING : undefined)
  await brandingNaOplevering(bank, ID(11)).catch(() => 0)
  assert.deepEqual(wacht(), [conceptA, eindA, eindB, conceptC])

  // Eén factuur die weer niet lukt, houdt de andere niet tegen, en de ronde loopt gewoon door.
  let keer = 0
  bank.fout = (t: string, s: string) => (t === 'invoices' && s === 'update' && keer++ === 0 ? STORING : undefined)
  assert.equal((await ronde()).ok, true)
  assert.deepEqual(wacht(), [conceptA, eindA, conceptC])
  bank.fout = null
  assert.equal((await ronde()).branding.vrij, 1)
  assert.deepEqual(wacht(), [eindA, conceptC])

  // Vrij = vandaag te factureren met de termijn opnieuw, zoals bij een gewone goedkeuring; een volgende ronde doet niets meer.
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
  assert.equal(bank.tabellen.invoices.find((f: any) => f.id === conceptA).invoice_date, vandaag)
  const schreef = bank.schrijf.length
  assert.equal((await ronde()).branding.vrij, 0)
  assert.equal(bank.schrijf.length, schreef)

  // Niet te lezen wat er wacht: een fout in het antwoord, en de andere stappen van de planner lopen gewoon.
  bank.fout = (t: string) => (t === 'invoices' ? STORING : undefined)
  const r = await ronde()
  assert.deepEqual([r.ok, r.branding], [true, { fout: 1 }])
  ;[console.error, console.warn] = log
})
