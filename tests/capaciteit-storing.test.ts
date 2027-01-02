/**
 * De capaciteit per week ("Tijd om aan te werven"): een storing of een volle agenda maakt een gewone week nooit rood.
 * Draaien: npx tsx --test tests/capaciteit-storing.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
const { capaciteitV3 } = require('../lib/werk/capaciteit-v3-server') as typeof import('../lib/werk/capaciteit-v3-server')
const { maandag } = require('../lib/werk/capaciteit-v3') as typeof import('../lib/werk/capaciteit-v3')
const { STANDAARD_WERKING } = require('../lib/werking/instellingen') as typeof import('../lib/werking/instellingen')

const WIE = '00000000-0000-4000-8000-000000000001', DEZE = maandag(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }))
function wereld(aantal: number) {
  const items: Rij[] = Array.from({ length: aantal }, (_, i) => ({ id: `i${String(i).padStart(5, '0')}`, start_op: `${DEZE}T09:00:00.000Z`, eind_op: `${DEZE}T09:01:00.000Z`, heel_dag: false, deadline_op: null, verwijderd_op: null, ag_toegewezen: [{ persoon_id: WIE }] }))
  const db = nepDatabank({
    app_settings: [{ key: 'werking', value: { ...STANDAARD_WERKING, planning: { management: 'Jan', uitvoering: 'Jan', shoot: 'Jan' } } }], ngs_workflows: [], capaciteit_weken: [], ag_items: items,
    ag_personen: [{ id: WIE, naam: 'Jan', email: null, user_id: 'u', actief: true }], ag_beschikbaarheid: [1, 2, 3, 4, 5].map((weekdag) => ({ id: `b${weekdag}`, persoon_id: WIE, weekdag, van: '09:00', tot: '17:00' })),
  }) as any
  const from = db.from
  db.from = (t: string) => { const q = from(t); for (const m of ['gte', 'lte']) q[m] = () => q; return q }
  return db
}

test('alle taken van de week tellen mee, ook als het er meer dan duizend zijn', async () => {
  const db = wereld(1500), r = await capaciteitV3(db)
  assert.deepEqual([r.media[0].week, r.media[0].gepland, r.media[0].rood], [DEZE, 1500, false])
  assert.deepEqual(db.tabellen.capaciteit_weken.map((w: Rij) => [w.bedrijf, w.rood]), [['nextgensolutions', false], ['nextgenmedia', false]])
})

test('is iets niet te lezen, dan is er geen stand en wordt er ook geen bewaard', async () => {
  for (const tabel of ['app_settings', 'ngs_workflows', 'ag_personen', 'ag_beschikbaarheid', 'ag_items']) {
    const db = wereld(60)
    db.fout = (t: string) => (t === tabel ? 'geen verbinding vrij' : undefined)
    await assert.rejects(capaciteitV3(db), tabel)
    assert.deepEqual(db.tabellen.capaciteit_weken, [], tabel)
  }
})
