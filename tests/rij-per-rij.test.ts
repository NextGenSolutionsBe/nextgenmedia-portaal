// Rijen samen schrijven: weigert de databank er één, dan ontbreekt enkel die ene. Bij een storing of
// een timeout valt er nooit een rij weg (25 dec 2026).
// Uitvoeren: npx tsx --test tests/rij-per-rij.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isWeigering, schrijfRijen } from '../lib/rij-per-rij'

type Fout = { message: string; code?: string } | null
/** Een databank die enkel telt: `fout` beslist per pakket. */
function tabel(fout: (deel: number[], keer: number) => Fout) {
  const staat = { bewaard: [] as number[], vragen: 0 }
  const schrijf = async (deel: number[]) => {
    const error = fout(deel, ++staat.vragen)
    if (!error) staat.bewaard.push(...deel)
    return { error }
  }
  return { staat, schrijf }
}
const reeks = (n: number) => Array.from({ length: n }, (_, i) => i)
const WAARDE: Fout = { code: '22P02', message: 'invalid input syntax for type json' }

test('een weigering is een waarde of een regel van de tabel, nooit een storing', () => {
  for (const code of ['22P05', '22P02', '22003', '22008', '23502', '23514', '23505']) assert.ok(isWeigering({ code }), code)
  for (const code of ['57014', '53300', '40001', '40P01', '08006', '21000', '42P01', 'PGRST204', 'ECONNRESET', '', undefined, null, '22', '23', 22, 23]) assert.ok(!isWeigering({ code }), String(code))
  for (const x of [null, undefined, 'fout', new Error('fetch failed'), new TypeError('fetch failed')]) assert.ok(!isWeigering(x))
})

test('een timeout heeft toevallig code 23 en een afgebroken vraag code 20: dat zijn geen weigeringen', () => {
  assert.equal(new DOMException('te laat', 'TimeoutError').code, 23)
  assert.ok(!isWeigering(new DOMException('te laat', 'TimeoutError')))
  assert.ok(!isWeigering(new DOMException('gestopt', 'AbortError')))
})

test('verwijst een rij naar iets dat net verwijderd werd, dan is dat geen weigering: de volgende ronde kent die verwijzing niet meer', () => {
  assert.ok(!isWeigering({ code: '23503' }))
})

test('één geweigerde rij: enkel die ontbreekt, met weinig vragen', async () => {
  for (const slecht of [0, 137, 199]) {
    const { staat, schrijf } = tabel((deel) => (deel.includes(slecht) ? WAARDE : null))
    const uit = await schrijfRijen(reeks(200), schrijf)
    assert.deepEqual(uit, [{ rij: slecht, fout: WAARDE }])
    assert.deepEqual([...staat.bewaard].sort((a, b) => a - b), reeks(200).filter((x) => x !== slecht))
    assert.ok(staat.vragen <= 17, `${staat.vragen} vragen`)
  }
})

test('niets geweigerd = één vraag, niets te schrijven = geen vraag, één rij geweigerd = die rij terug', async () => {
  const goed = tabel(() => null)
  assert.deepEqual(await schrijfRijen(reeks(200), goed.schrijf), [])
  assert.equal(goed.staat.vragen, 1)
  const leeg = tabel(() => null)
  assert.deepEqual(await schrijfRijen([], leeg.schrijf), [])
  assert.equal(leeg.staat.vragen, 0)
  const een = tabel(() => WAARDE)
  assert.deepEqual(await schrijfRijen([7], een.schrijf), [{ rij: 7, fout: WAARDE }])
  assert.equal(een.staat.vragen, 1)
})

test('een storing gooit meteen, ook als ze pas halverwege het zoeken komt', async () => {
  const meteen = tabel(() => ({ code: '57014', message: 'canceling statement due to statement timeout' }))
  await assert.rejects(schrijfRijen(reeks(200), meteen.schrijf), /statement timeout/)
  assert.equal(meteen.staat.vragen, 1)
  const halverwege = tabel((deel, keer) => (keer >= 5 ? { code: '', message: 'TypeError: fetch failed' } : deel.includes(0) ? WAARDE : null))
  await assert.rejects(schrijfRijen(reeks(200), halverwege.schrijf), /fetch failed/)
})
