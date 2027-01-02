// Dagelijkse controle van de planning (30 nov 2026).
//   npx tsx tests/agenda-controle.test.ts
import assert from 'node:assert/strict'
import { controlesVoorDagen, takenVanDag, geldigeDagen, isControleVeld, CONTROLE_VELDEN, CONTROLE_DOOR, controleDag, isGecontroleerd, CONTROLE_LABEL } from '../lib/agenda/controle'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('elke dag begint leeg; niets schuift door naar de volgende dag', () => {
  const r = controlesVoorDagen(['2026-12-07', '2026-12-08'], [{ datum: '2026-12-07', bekeken: true, uitgevoerd: true, door: 'Bram' }])
  assert.deepEqual(r[0], { datum: '2026-12-07', bekeken: true, uitgevoerd: true, door: 'Bram' })
  assert.deepEqual(r[1], { datum: '2026-12-08', bekeken: false, uitgevoerd: false, door: null })
})

test('twee aparte vinkjes met de juiste namen', () => {
  assert.deepEqual(CONTROLE_VELDEN.map((v) => v.label), ['Dagelijkse planning bekeken', 'Alle geplande taken voor vandaag uitgevoerd'])
  assert.ok(isControleVeld('bekeken') && isControleVeld('uitgevoerd') && !isControleVeld('alles'))
  assert.equal(CONTROLE_DOOR, 'Bram')
})

test('taken van die dag voor die persoon: hoeveel af', () => {
  const t = (id: string, wie: string[], dag: string, status = 'open', soort = 'taak', bron = 'ag') => ({ id, soort, status, toegewezen: wie, start_op: null, eind_op: `${dag}T03:00:00Z`, deadline_op: null, bron })
  const items = [t('1', ['c'], '2026-12-07', 'klaar'), t('2', ['c'], '2026-12-07'), t('3', ['b'], '2026-12-07'), t('4', ['c'], '2026-12-08'), t('5', ['c'], '2026-12-07', 'open', 'meeting')]
  assert.deepEqual(takenVanDag(items, 'c', '2026-12-07', (iso) => iso.slice(0, 10)), { totaal: 2, klaar: 1 })
})

test('periode: enkel geldige dagen, hoogstens zes weken', () => {
  assert.deepEqual(geldigeDagen('2026-12-07', '2026-12-09'), ['2026-12-07', '2026-12-08', '2026-12-09'])
  assert.equal(geldigeDagen('2026-12-09', '2026-12-07'), null)
  assert.equal(geldigeDagen('7/12', '2026-12-07'), null)
  assert.equal(geldigeDagen('2026-01-01', '2026-12-31'), null)
})

test('één afvinkmoment, enkel voor de dag zelf (11 dec 2026)', () => {
  // Dagweergave: de getoonde dag, nooit een dag in de toekomst.
  assert.equal(controleDag(['2026-12-10'], '2026-12-11'), '2026-12-10')
  assert.equal(controleDag(['2026-12-11'], '2026-12-11'), '2026-12-11')
  assert.equal(controleDag(['2026-12-12'], '2026-12-11'), null)
  // Week of werkweek: enkel vandaag, niet de hele rij dagen.
  assert.equal(controleDag(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'], '2026-12-11'), '2026-12-11')
  assert.equal(controleDag(['2026-12-14', '2026-12-15', '2026-12-16'], '2026-12-11'), null, 'volgende week: niets')
  assert.equal(controleDag(['2026-11-30', '2026-12-01'], '2026-12-11'), null, 'een vorige week zonder vandaag: niets')
  // Wat vroeger met één van de twee vinkjes afgevinkt was, blijft afgevinkt.
  assert.equal(isGecontroleerd({ bekeken: true, uitgevoerd: false }), true)
  assert.equal(isGecontroleerd({ bekeken: false, uitgevoerd: true }), true)
  assert.equal(isGecontroleerd({ bekeken: false, uitgevoerd: false }), false)
  assert.equal(CONTROLE_LABEL, 'Takenlijst en Media Planning gecontroleerd')
})

console.log(`\n${n} tests geslaagd`)
