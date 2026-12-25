// Werkopdrachten en de Care-factuur met een nagebootste databank: wat twee mensen tegelijk bewaren
// blijft staan, een beslissing op een verouderde status gaat niet door, en er komt nooit een tweede reeks.
import assert from 'node:assert/strict'
import Module from 'module'
import { test, beforeEach } from 'node:test'

const laad = (Module as unknown as { _load: (n: string, ...r: unknown[]) => unknown })._load
;(Module as unknown as { _load: unknown })._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === '@/lib/personeel/server') return { meld: async () => null }
  if (naam === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ ...standaard(), facturatie: { ...standaard().facturatie } }) }
  if (naam === '@/lib/bedrijven/betaaltermijn-server') return { betaaltermijnVan: async () => 30 }
  return laad.call(this, naam, ...rest)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const standaard = () => (require('../lib/instellingen/model') as typeof import('../lib/instellingen/model')).standaardInstellingen()

type Rij = Record<string, unknown>
const db: Record<string, Rij[]> = {}
/** Loopt één keer net voor de eerstvolgende update van een tabel: iemand anders was sneller. */
const tussendoor = new Map<string, () => void>()
const admin = {
  from(tabel: string) {
    const filters: ((r: Rij) => boolean)[] = []
    let doe: 'lees' | 'update' | 'insert' = 'lees', waarde: Rij | Rij[] = {}
    const voerUit = () => {
      const rijen = (db[tabel] ??= [])
      if (doe === 'insert') {
        for (const r of [waarde].flat()) {
          if (r.id && rijen.some((x) => x.id === r.id)) return { data: null, error: { code: '23505', message: 'duplicate key' } }
          rijen.push({ id: `${tabel}-${rijen.length + 1}`, ...r })
        }
        return { data: rijen.slice(-[waarde].flat().length), error: null }
      }
      if (doe === 'update') { const t = tussendoor.get(tabel); tussendoor.delete(tabel); t?.() }
      const raak = rijen.filter((r) => filters.every((f) => f(r)))
      if (doe === 'update') raak.forEach((r) => Object.assign(r, waarde))
      return { data: structuredClone(raak), error: null }
    }
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'order', 'limit', 'not', 'gte']) q[m] = () => q
    q.eq = (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q }
    q.is = (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q }
    q.in = (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q }
    q.update = (w: Rij) => { doe = 'update'; waarde = w; return q }
    q.insert = (w: Rij | Rij[]) => { doe = 'insert'; waarde = w; return q }
    const een = async () => { const u = voerUit(); return { data: u.data?.[0] ?? null, error: u.error } }
    q.maybeSingle = een; q.single = een
    q.then = (goed: (x: unknown) => unknown, fout: (e: unknown) => unknown) => Promise.resolve().then(voerUit).then(goed, fout)
    return q
  },
} as never

const ID = '11111111-1111-4111-8111-111111111111', UPD = '22222222-2222-4222-8222-222222222222', CARE = '33333333-3333-4333-8333-333333333333'
const team = { soort: 'team', userId: 'u', naam: 'Team' } as never
const ik = { soort: 'medewerker', personeelId: 'p1', naam: 'Jan' } as never
const wo = () => db.werkopdrachten[0]
const server = () => import('../lib/werkopdrachten/server')

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k]
  tussendoor.clear()
  db.werkopdrachten = [{ id: ID, titel: 'Video', status: 'bezig', versie: 1, briefing: null, briefing_json: null, doel: null, links: [], verwijderd_op: null }]
  db.werkopdracht_mensen = [{ id: 'm1', werkopdracht_id: ID, personeel_id: 'p1', status: 'geaccepteerd' }]
})

test('wijzig: iemand paste net iets anders aan, beide blijven staan', async () => {
  tussendoor.set('werkopdrachten', () => Object.assign(wo(), { doel: 'Meer klanten', versie: 2 }))
  await (await server()).wijzig(admin, ID, { deliverables: 'Drie reels' }, team)
  assert.equal(wo().deliverables, 'Drie reels')
  assert.equal(wo().doel, 'Meer klanten')
  assert.equal(wo().versie, 3)
})

test('wijzig: hetzelfde veld net door iemand anders aangepast = een fout, niets verloren in stilte', async () => {
  tussendoor.set('werkopdrachten', () => Object.assign(wo(), { doel: 'Van een collega', versie: 2 }))
  await assert.rejects((await server()).wijzig(admin, ID, { doel: 'Van mij' }, team), /intussen/)
  assert.equal(wo().doel, 'Van een collega')
})

test('goedkeuren op een status die net veranderde gaat niet door en meldt niets', async () => {
  wo().status = 'opgeleverd'
  tussendoor.set('werkopdrachten', () => { wo().status = 'bezig' })
  await assert.rejects((await server()).goedkeuren(admin, ID, team), /Herlaad/)
  assert.equal(wo().status, 'bezig')
  assert.equal((db.werkopdracht_events ?? []).length, 0)
})

test('twee reacties tegelijk blijven allebei staan', async () => {
  db.werkopdracht_updates = [{ id: UPD, werkopdracht_id: ID, van: 'medewerker', personeel_id: 'p1', tekst: 'Eerste versie', links: [], feedback: true, oordeel: null, reacties: [], updated_at: 't0', verwijderd_op: null }]
  tussendoor.set('werkopdracht_updates', () => Object.assign(db.werkopdracht_updates[0], { reacties: [{ tekst: 'Van een collega' }], updated_at: 't1' }))
  await (await server()).update(admin, ID, { update_actie: 'reactie', update_id: UPD, tekst: 'Van mij' }, team)
  assert.deepEqual((db.werkopdracht_updates[0].reacties as Rij[]).map((r) => r.tekst), ['Van een collega', 'Van mij'])
})

test('twee keer accepteren = één regel in de tijdlijn', async () => {
  Object.assign(wo(), { status: 'aangeboden' })
  db.werkopdracht_mensen[0].status = 'aangeboden'
  tussendoor.set('werkopdracht_mensen', () => { db.werkopdracht_mensen[0].status = 'geaccepteerd' })
  await (await server()).beslis(admin, ID, 'accepteren', null, ik)
  assert.equal((db.werkopdracht_events ?? []).filter((e) => e.soort === 'geaccepteerd').length, 0)
})

test('Care-factuur: twee klikken tegelijk = één maandreeks, een weggehaalde reeks mag opnieuw', async () => {
  const { careActie } = await import('../lib/ngs/care-server')
  db.ngs_care = [{ id: CARE, naam: 'Website', client_id: 'k1', pakket: 'basis', reeks_id: null, status: 'actief' }]
  const klik = () => careActie(admin, { actie: 'care.factuur', id: CARE, start: '2027-01' }, 'Team')
  const r = await Promise.allSettled([klik(), klik()])
  assert.equal(db.recurring_invoices.length, 1)
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1)
  assert.match(String((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason), /staat al in Te factureren/)
  assert.equal(db.ngs_care[0].reeks_id, db.recurring_invoices[0].id)
  db.recurring_invoices[0].deleted_at = '2027-01-02'
  await klik()
  assert.equal(db.recurring_invoices.length, 2)
  assert.equal(db.ngs_care[0].reeks_id, db.recurring_invoices[1].id)
})
