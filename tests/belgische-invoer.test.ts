// Een datum en uur in een formulier zijn Belgische tijd, zoals de lijst ernaast ze toont. De browser van een collega in het
// buitenland staat op een andere tijd: dan verschoof een belperiode of afspraak bij elke keer bewaren.
// Uitvoeren: npx tsx --test tests/belgische-invoer.test.ts
process.env.TZ = 'America/New_York'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { uitFormulier } from '../lib/sales/tijd-invoer'
import { naarInvoer, vanInvoer } from '../lib/personeel/tijd'
import { scherm } from './hulp-scherm-vlak'

const laad = (Module as any)._load, meldingen: string[] = []
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'sonner') return { toast: { success: () => {}, warning: () => {}, message: () => {}, error: (t: string) => meldingen.push(t) } }
  return laad.call(this, naam, ...rest)
}
const { TimeEntries } = require('../app/admin/sales/resultaten/time-entries') as typeof import('../app/admin/sales/resultaten/time-entries')

test('van en tot: Belgische tijd, ook over middernacht en rond zomer- en wintertijd', () => {
  assert.equal(new Date('2026-12-14T09:00:00Z').getHours(), 4) // de browser staat echt elders
  assert.deepEqual(uitFormulier('2026-12-14', '09:30', '11:00'), { startIso: '2026-12-14T08:30:00.000Z', eindIso: '2026-12-14T10:00:00.000Z' })
  assert.deepEqual(uitFormulier('2026-07-14', '22:00', '01:00'), { startIso: '2026-07-14T20:00:00.000Z', eindIso: '2026-07-14T23:00:00.000Z' })
  assert.deepEqual(uitFormulier('2026-12-31', '23:30', '00:15'), { startIso: '2026-12-31T22:30:00.000Z', eindIso: '2026-12-31T23:15:00.000Z' })
  assert.deepEqual(uitFormulier('2027-03-27', '23:00', '04:00'), { startIso: '2027-03-27T22:00:00.000Z', eindIso: '2027-03-28T02:00:00.000Z' }) // vier uur, niet vijf
  for (const fout of [['14/12/2026', '09:00', '10:00'], ['2026-12-14', '', '10:00'], ['2026-12-14', '09:00', '25:00'], ['2026-13-45', '09:00', '10:00']]) assert.equal(uitFormulier(fout[0], fout[1], fout[2]), null, fout.join(' '))
})

test('datum en uur in één veld: tonen en teruglezen geeft hetzelfde moment', () => {
  for (const op of ['2026-12-14T08:30:00.000Z', '2026-06-30T22:15:00.000Z', '2026-12-31T23:30:00.000Z']) assert.equal(vanInvoer(naarInvoer(op)), op)
  assert.equal(naarInvoer('2026-12-31T23:30:00+00:00'), '2027-01-01T00:30')
  for (const leeg of [null, undefined, '']) assert.equal(naarInvoer(leeg), '')
  for (const half of ['', '2026-12-14', '2026-12-14T09']) assert.equal(vanInvoer(half), null)
})

test('een belperiode openen en enkel de notitie aanpassen: de uren blijven staan', async () => {
  const rij = { id: 'p1', setter_id: 's1', setterName: 'An', started_at: '2026-12-14T08:30:00+00:00', ended_at: '2026-12-14T10:00:00+00:00', note: null, source: 'timer' }
  let bewaard: any = null
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    if (init.method === 'PATCH') bewaard = JSON.parse(String(init.body))
    return Response.json({ entries: [rij] })
  }) as any
  const s = scherm(TimeEntries, { month: '2026-12-01', hourlyRateCents: 1500, onChanged: () => {} })
  s.teken(); await s.rust()
  assert.match(s.tekst(), /09:30/)
  s.teken().find((e) => /aanpassen|bewerken|rechtzetten/i.test(String(e.props['aria-label'] ?? e.props.title ?? '')))!.props.onClick()
  const velden = s.teken().filter((e) => e.type === 'input').map((e) => e.props.value)
  assert.deepEqual(velden.filter((v) => /^\d/.test(String(v))), ['2026-12-14', '09:30', '11:00'])
  s.teken().find((e) => e.type === 'form')!.props.onSubmit({ preventDefault: () => {} }); await s.rust()
  assert.deepEqual([bewaard?.startIso, bewaard?.eindIso, meldingen], ['2026-12-14T08:30:00.000Z', '2026-12-14T10:00:00.000Z', []])
})
