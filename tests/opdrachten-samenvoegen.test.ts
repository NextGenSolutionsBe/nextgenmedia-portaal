// Dubbele kaarten samenvoegen (23 dec 2026): alles verhuist, niets gaat verloren.
// Uitvoeren: npx tsx tests/opdrachten-samenvoegen.test.ts
import assert from 'node:assert/strict'
import Module from 'module'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const laad = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  return laad.call(this, req, parent, isMain)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { voegKaartenSamen, zoekKaartVoorDocument, zoekDubbelVoorNieuw } = require('../lib/opdrachten-dubbel-server') as typeof import('../lib/opdrachten-dubbel-server')

// ── Een kleine nagebootste databank ──
type Rij = Record<string, unknown>
type Db = Record<string, Rij[]>
function maakAdmin(db: Db, faalOp?: string) {
  return {
    from(tabel: string) {
      const filters: ((r: Rij) => boolean)[] = []
      let modus: 'select' | 'update' | 'delete' | 'insert' = 'select'
      let waarden: Rij = {}
      let telHoofd = false
      let lim = Infinity
      const q = {
        select(_k?: string, o?: { count?: string; head?: boolean }) { if (modus === 'select' && o?.head) telHoofd = true; return q },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return q },
        neq(k: string, v: unknown) { filters.push((r) => r[k] !== v); return q },
        is(k: string, v: unknown) { filters.push((r) => (r[k] ?? null) === v); return q },
        in(k: string, vs: unknown[]) { filters.push((r) => vs.includes(r[k])); return q },
        not(k: string, _op: string, lijst: string) { const vs = lijst.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/"/g, '')); filters.push((r) => !vs.includes(String(r[k]))); return q },
        ilike(k: string, p: string) { const s = p.replace(/%/g, '').toLowerCase(); filters.push((r) => String(r[k] ?? '').toLowerCase().includes(s)); return q },
        order() { return q },
        limit(n: number) { lim = n; return q },
        update(v: Rij) { modus = 'update'; waarden = v; return q },
        delete() { modus = 'delete'; return q },
        insert(v: Rij) { modus = 'insert'; waarden = v; return q },
        maybeSingle() { return q.uitvoer().then((r) => ({ ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data })) },
        single() { return q.maybeSingle() },
        async uitvoer(): Promise<{ data: unknown; error: { message: string } | null; count?: number }> {
          if (faalOp && `${modus}:${tabel}` === faalOp) return { data: null, error: { message: 'kapot' } }
          const rijen = db[tabel] ?? (db[tabel] = [])
          const pas = (r: Rij) => filters.every((f) => f(r))
          if (modus === 'insert') { const r = { id: `n${rijen.length + 1}`, ...waarden }; rijen.push(r); return { data: r, error: null } }
          if (modus === 'update') { for (const r of rijen) if (pas(r)) Object.assign(r, waarden); return { data: null, error: null } }
          if (modus === 'delete') { db[tabel] = rijen.filter((r) => !pas(r)); return { data: null, error: null } }
          const uit = rijen.filter(pas).slice(0, lim)
          return telHoofd ? { data: null, error: null, count: uit.length } : { data: uit.map((r) => ({ ...r })), error: null }
        },
        then(ok: (v: unknown) => unknown, nok?: (e: unknown) => unknown) { return q.uitvoer().then(ok, nok) },
      }
      return q
    },
  }
}

const basis = (): Db => ({
  clients: [{ id: 'bartels', company_name: 'Metaalwerken Bartels' }],
  contracts: [{ id: 'c-2027', bedrijf: 'nextgenmedia', ngs_deal_id: null }],
  opdrachten: [
    { id: 'contract', client_id: 'bartels', klant_vrij: null, titel: 'Social media & meta ads contract 2027', status: 'getekend', merk: 'nextgenmedia', diensten: ['advertising', 'social_media'], contract_id: 'c-2027', ngs_deal_id: null, created_at: '2026-11-27T10:00:00Z', bedrag_excl: null, verantwoordelijke: 'Bram', datum: '2026-11-27' },
    { id: 'hand', client_id: 'bartels', klant_vrij: null, titel: 'Metaalwerken Bartels smm 2027', status: 'open', merk: 'nextgenmedia', diensten: [], contract_id: null, ngs_deal_id: null, created_at: '2026-12-05T10:00:00Z', bedrag_excl: 20148, verantwoordelijke: 'Marco', datum: '2026-12-05', omschrijving: 'Vernieuwing' },
  ],
  opdracht_notities: [{ id: 'n-1', opdracht_id: 'hand', tekst: 'Klant belde: wil ook Meta ads' }],
  opdracht_taken: [{ id: 't-1', opdracht_id: 'hand', omschrijving: 'Opvolgen' }],
  offertes: [{ id: 'o-1', opdracht_id: 'hand' }],
  klant_meetings: [{ id: 'm-1', project_id: 'hand' }],
  werk_bijlagen: [{ id: 'b-1', opdracht_id: 'hand' }],
  uitvoering_kaarten: [],
  doorverwijzingen: [],
  sales_lead_opdrachten: [],
  mail_opvolging_afgehandeld: [{ id: 'a-1', opdracht_id: 'hand', sleutel: 'x' }, { id: 'a-2', opdracht_id: 'hand', sleutel: 'y' }, { id: 'a-3', opdracht_id: 'contract', sleutel: 'x' }],
})

let n = 0
const test = async (naam: string, fn: () => Promise<void>) => { await fn(); n++; console.log(`  ✓ ${naam}`) }

;(async () => {
  console.log('\nPipeline — samenvoegen\n')

  await test('Alles van de kaart met de hand verhuist naar de kaart met het contract; daarna pas verdwijnt ze', async () => {
    const db = basis()
    const uit = await voegKaartenSamen(maakAdmin(db), 'hand', 'contract', null)
    assert.equal(uit.ok, true)
    if (!uit.ok) return
    assert.equal(uit.blijft.id, 'contract')
    assert.equal(db.opdrachten.length, 1)
    const blijft = db.opdrachten[0]
    assert.equal(blijft.id, 'contract')
    assert.equal(blijft.bedrag_excl, 20148, 'het bedrag van de kaart met de hand, want de contractkaart had er geen')
    assert.equal(blijft.verantwoordelijke, 'Bram', 'de verantwoordelijke van de blijvende kaart blijft')
    assert.equal(blijft.status, 'getekend')
    for (const t of ['opdracht_taken', 'offertes', 'werk_bijlagen']) assert.ok(db[t].every((r) => r.opdracht_id === 'contract'), t)
    assert.ok(db.klant_meetings.every((r) => r.project_id === 'contract'))
    assert.ok(db.opdracht_notities.some((r) => r.tekst === 'Klant belde: wil ook Meta ads' && r.opdracht_id === 'contract'), 'de notitie verhuisde')
    assert.ok(db.opdracht_notities.some((r) => String(r.tekst).startsWith('Samengevoegd met de kaart "Metaalwerken Bartels smm 2027"')))
    assert.deepEqual(db.mail_opvolging_afgehandeld.filter((r) => r.opdracht_id === 'contract').map((r) => r.sleutel).sort(), ['x', 'y'])
    assert.equal(uit.weg.titel, 'Metaalwerken Bartels smm 2027', 'de gegevens van de verdwenen kaart gaan naar het logboek')
  })

  await test('Lukt een verhuis niet, dan blijft de tweede kaart staan (niets verloren)', async () => {
    const db = basis()
    await assert.rejects(() => voegKaartenSamen(maakAdmin(db, 'update:offertes'), 'hand', 'contract', null))
    assert.equal(db.opdrachten.length, 2)
    assert.ok(db.offertes.every((r) => r.opdracht_id === 'hand'))
  })

  await test('Twee contracten of beide al op Projecten voor dezelfde dienst: niet samen', async () => {
    const db = basis()
    db.opdrachten[1].contract_id = 'c-ander'
    const a = await voegKaartenSamen(maakAdmin(db), 'hand', 'contract', null)
    assert.equal(a.ok, false)
    const db2 = basis()
    db2.uitvoering_kaarten = [{ id: 'u1', opdracht_id: 'hand', soort: 'social_media' }, { id: 'u2', opdracht_id: 'contract', soort: 'social_media' }]
    const b = await voegKaartenSamen(maakAdmin(db2), 'hand', 'contract', null)
    assert.equal(b.ok, false)
    assert.equal(db2.opdrachten.length, 2)
  })

  await test('Een nieuw contract vindt de kaart met de hand; een nieuwe kaart met de hand vindt de contractkaart', async () => {
    const db = basis()
    db.opdrachten = db.opdrachten.filter((o) => o.id === 'hand')
    const id = await zoekKaartVoorDocument(maakAdmin(db), { client_id: 'bartels', bedrijf: 'nextgenmedia', diensten: ['social_media', 'advertising'] }, 'contract')
    assert.equal(id, 'hand')
    const db2 = basis()
    db2.opdrachten = db2.opdrachten.filter((o) => o.id === 'contract')
    const d = await zoekDubbelVoorNieuw(maakAdmin(db2), { client_id: 'bartels', klant_naam: 'Metaalwerken Bartels', titel: 'smm 2027', merk: 'nextgenmedia', diensten: [] })
    assert.deepEqual(d.map((x) => x.id), ['contract'])
  })

  console.log(`\n${n} tests geslaagd\n`)
})().catch((e) => { console.error(e); process.exit(1) })
