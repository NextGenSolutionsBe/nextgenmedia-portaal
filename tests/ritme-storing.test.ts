// Ritme bij een storing: er komt nooit een tweede vast blok Weekoverleg in de agenda, en een beslissing waarover
// iedereen stemde, blijft niet open staan zonder dat iemand het weet. Opnieuw klikken maakt het af.
// Uitvoeren: npx tsx --test tests/ritme-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-databank'
import { leesWerking } from '../lib/werking/instellingen'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/audit') return { logAudit: async () => {} }
  if (req === '@/lib/instellingen/laden') {
    return {
      leesInstellingen: async () => ({ werking: leesWerking(t.app_settings.find((r) => r.key === 'werking')?.value) }),
      bewaarInstelling: async (admin: any, key: string, value: unknown) => { const { error } = await admin.from('app_settings').upsert({ key, value }, { onConflict: 'key' }); if (error) throw new Error(error.message) },
    }
  }
  if (req === '@/lib/instellingen/edge') return { vergeetInstellingenCache: () => {} }
  if (req === '@/lib/klantcall-server' || req === './doelen-server') return {}
  return origineel.call(this, req, parent, isMain)
}
const { zetVastMoment, beslissingActie } = require('../lib/ritme/server') as typeof import('../lib/ritme/server')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const BLOK = id(9), BESLISSING = id(8)
const ik = (n: number) => ({ userId: id(n), email: null, naam: ['Marco', 'Bram', 'Chiara'][n - 1], isAdmin: true })
const STORING = 'canceling statement due to statement timeout'
let t: Record<string, any[]>
/** Mislukt deze vraag? Eén keer. */
let stuk: string | null = null
let db: ReturnType<typeof nepDatabank>

beforeEach(() => {
  stuk = null
  t = {
    app_settings: [
      { key: 'vesting_vennoten', value: Object.fromEntries([1, 2, 3].map((n) => [ik(n).naam.toLowerCase(), { user_ids: [id(n)] }])) },
      { key: 'werking', value: { weekoverleg: { dag: 5, van: '16:00', duur_min: 30, reeks_id: null } } },
    ],
    ag_personen: [1, 2, 3].map((n) => ({ id: id(n + 10), user_id: id(n) })), ag_reeksen: [],
    ritme_beslissingen: [{ id: BESLISSING, titel: 'Nieuwe camera', status: 'open', eigenaar: null, grootte: 'groot' }], ritme_stemmen: [],
  }
  db = nepDatabank(t, { fout: (tabel, soort) => { const mis = `${tabel}.${soort}` === stuk; if (mis) stuk = null; return mis && STORING } })
})
const vast = () => zetVastMoment(db, ik(1))
const blokId = () => t.app_settings[1].value.weekoverleg.reeks_id

test('vast moment opnieuw vastzetten: een mislukte lezing van het blok maakt er geen tweede bij', async () => {
  t.ag_reeksen.push({ id: BLOK, titel: 'Weekoverleg', van: '15:00', verwijderd_op: null })
  t.app_settings[1].value.weekoverleg.reeks_id = BLOK
  stuk = 'ag_reeksen.select'
  await assert.rejects(vast(), /timeout/)
  assert.deepEqual([t.ag_reeksen.length, blokId()], [1, BLOK])
  assert.deepEqual(await vast(), { reeks_id: BLOK, nieuw: false })
  assert.deepEqual(t.ag_reeksen.map((r) => r.van), ['16:00'])
})

test('vast moment instellen: loopt het halverwege mis, dan maakt opnieuw klikken één blok', async () => {
  for (const wat of ['app_settings.update', 'ag_reeksen.insert']) {
    t.ag_reeksen.length = 0
    t.app_settings[1].value = { weekoverleg: { dag: 5, van: '16:00', duur_min: 30, reeks_id: null } }
    stuk = wat
    await assert.rejects(vast(), /timeout/, wat)
    assert.equal(t.ag_reeksen.length, 0, wat)
    const r = await vast()
    assert.equal(r.nieuw, true)
    assert.deepEqual(t.ag_reeksen.map((x) => [x.id, x.personen.length, x.eigenaar_id]), [[r.reeks_id, 3, id(11)]], wat)
    assert.equal(blokId(), r.reeks_id)
  }
})

test('vast moment: komt het blok niet in de agenda, dan zeggen de instellingen ook niet dat het vastligt', async () => {
  // Nog nooit ingesteld, of het vorige blok staat in de prullenbak: na de fout is alles zoals voor de klik.
  for (const vorig of [null, BLOK]) {
    t.ag_reeksen = vorig ? [{ id: BLOK, titel: 'Weekoverleg', verwijderd_op: '2026-12-01T10:00:00Z' }] : []
    t.app_settings[1].value = { weekoverleg: { dag: 5, van: '16:00', duur_min: 30, reeks_id: vorig } }
    stuk = 'ag_reeksen.insert'
    await assert.rejects(vast(), /timeout/)
    assert.deepEqual([t.ag_reeksen.map((r) => r.id), blokId()], [vorig ? [BLOK] : [], vorig])
  }
})

test('vast moment: viel enkel het antwoord weg, dan is het gelukt; is dat niet na te kijken, dan geeft opnieuw klikken hetzelfde blok', async () => {
  for (const naTeKijken of [true, false]) {
    t.ag_reeksen = []
    t.app_settings[1].value = { weekoverleg: { dag: 5, van: '16:00', duur_min: 30, reeks_id: null } }
    let hapering = true
    db = nepDatabank(t, {
      ervoor: (tabel, soort, rij) => { if (hapering && tabel === 'ag_reeksen' && soort === 'insert') t.ag_reeksen.push({ ...rij, verwijderd_op: null }) },
      fout: (tabel, soort) => hapering && tabel === 'ag_reeksen' && (soort === 'insert' || !naTeKijken) && STORING,
    })
    if (naTeKijken) assert.equal((await vast()).nieuw, true)
    else await assert.rejects(vast(), /timeout/)
    assert.deepEqual(t.ag_reeksen.map((r) => r.id), [blokId()])
    hapering = false
    assert.deepEqual(await vast(), { reeks_id: blokId(), nieuw: false })
    assert.equal(t.ag_reeksen.length, 1)
  }
})

test('de laatste stem: kan de beslissing niet vastgelegd worden, dan zegt de app dat en lukt het met nog eens stemmen', async () => {
  const stem = (n: number, s: string) => beslissingActie(db, { actie: 'beslissing.stem', id: BESLISSING, stem: s }, ik(n))
  await stem(1, 'voor'); await stem(2, 'voor')
  stuk = 'ritme_beslissingen.update'
  await assert.rejects(stem(3, 'voor'), /Je stem is bewaard, maar de beslissing kon niet vastgelegd worden/)
  assert.deepEqual([t.ritme_stemmen.length, t.ritme_beslissingen[0].status], [3, 'open'])
  await stem(3, 'voor')
  assert.deepEqual([t.ritme_stemmen.length, t.ritme_beslissingen[0].status], [3, 'aangenomen'])
})

test('tegen op een oude databank die "niet aangenomen" nog niet kent: gewoon als verworpen, zonder fout', async () => {
  stuk = 'ritme_beslissingen.update'
  await beslissingActie(db, { actie: 'beslissing.stem', id: BESLISSING, stem: 'tegen' }, ik(1))
  assert.equal(t.ritme_beslissingen[0].status, 'verworpen')
})
