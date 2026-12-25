// Personeelsdocumenten gaan rechtstreeks naar de opslag: enkel een pad dat de server zelf uitdeelde, nooit een bestaand
// document, en een te groot of leeg bestand blijft niet achter.
// Uitvoeren: npx tsx --test tests/personeel-document-opladen.test.ts
/* eslint-disable @typescript-eslint/no-require-imports */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

type Rij = Record<string, unknown>
const M = '11111111-1111-4111-8111-111111111111', DOC = '22222222-2222-4222-8222-222222222222', UPL = '33333333-3333-4333-8333-333333333333'
const stand = { docs: [] as Rij[], bestanden: new Map<string, number>(), weg: [] as string[], gevoelig: true, leesfout: false }
const filter = (rijen: Rij[]) => {
  const f: ((r: Rij) => boolean)[] = []
  const q = {
    select: () => q, limit: () => q,
    eq: (k: string, v: unknown) => { f.push((r) => r[k] === v); return q },
    maybeSingle: async () => ({ data: rijen.find((r) => f.every((x) => x(r))) ?? null, error: null }),
    single: async () => ({ data: rijen.find((r) => f.every((x) => x(r))) ?? null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(stand.leesfout ? { data: null, error: { message: 'databank druk' } } : { data: rijen.filter((r) => f.every((x) => x(r))), error: null }).then(ok),
  }
  return q
}
const admin = {
  from: (t: string) => t === 'personeel' ? { select: () => filter([{ id: M }]) } : {
    select: () => filter(stand.docs),
    insert: (r: Rij) => { const rij = { id: DOC, ...r }; stand.docs.push(rij); return filter([rij]) },
  },
  storage: { from: () => ({
    createSignedUploadUrl: async () => ({ data: { token: 'T' }, error: null }),
    download: async (p: string) => stand.bestanden.has(p) ? { data: { size: stand.bestanden.get(p) }, error: null } : { data: null, error: { message: 'weg' } },
    remove: async (p: string[]) => { stand.weg.push(...p); return { error: null } },
  }) },
}
const Mod = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = Mod._load
Mod._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/personeel/server') return {
    BUCKET: 'personeel', audit: async () => {}, ruimNieuwOp: async () => {}, magGevoelig: async () => stand.gevoelig,
    eisPersoneel: async () => ({ ok: true, admin, persoon: { email: 'p', userId: 'u' } }),
  }
  return origineel.call(this, req, parent, isMain)
}
const { POST } = require('../app/api/admin/personeel/[id]/documenten/route') as typeof import('../app/api/admin/personeel/[id]/documenten/route')
const vraag = async (body: Rij) => {
  const r = await POST(new Request('http://app.test/x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ id: M }) })
  return { status: r.status, j: (await r.json()) as Rij }
}
const leeg = () => { stand.docs = []; stand.bestanden.clear(); stand.weg = []; stand.gevoelig = true; stand.leesfout = false }
const pad = (map = 'overeenkomst') => `${M}/${map}/${UPL}-contract.pdf`

test('twee stappen: een link voor deze medewerker en map, daarna pas de rij', async () => {
  leeg()
  const l = await vraag({ link: true, naam: 'Contract Jan.pdf', grootte: 12_000_000, map: 'overeenkomst' })
  assert.equal(l.status, 200)
  assert.match(String(l.j.pad), new RegExp(`^${M}/overeenkomst/[0-9a-f-]{36}-Contract_Jan\\.pdf$`))
  assert.equal(stand.docs.length, 0)
  stand.bestanden.set(String(l.j.pad), 12_000_000)
  const b = await vraag({ pad: l.j.pad, naam: 'Contract Jan.pdf', mime: 'application/pdf', map: 'overeenkomst' })
  assert.equal(b.status, 200)
  assert.deepEqual([stand.docs[0].naam, stand.docs[0].grootte, stand.docs[0].map], ['Contract Jan.pdf', 12_000_000, 'overeenkomst'])
})

test('een pad dat de server niet uitdeelde, gaat nooit door', async () => {
  leeg()
  for (const p of [`44444444-4444-4444-8444-444444444444/overeenkomst/${UPL}-a.pdf`, pad('payroll'), `${M}/overeenkomst/../payroll/${UPL}-a.pdf`, `${M}/overeenkomst/%2e%2e/x`, `${M}/overeenkomst/los.pdf`, '', null, 7]) {
    if (typeof p === 'string') stand.bestanden.set(p, 10)
    assert.equal((await vraag({ pad: p, naam: 'a.pdf', map: 'overeenkomst' })).status, 400, String(p))
  }
  assert.equal(stand.docs.length, 0)
  assert.deepEqual(stand.weg, [])
})

test('een bestand dat al bij een document hoort, kan niet nog eens en verdwijnt niet', async () => {
  leeg()
  stand.docs.push({ id: DOC, pad: pad(), personeel_id: M, map: 'overeenkomst' }); stand.bestanden.set(pad(), 0)
  assert.equal((await vraag({ pad: pad(), naam: 'a.pdf', map: 'overeenkomst' })).status, 409)
  stand.leesfout = true
  assert.equal((await vraag({ pad: pad(), naam: 'a.pdf', map: 'overeenkomst' })).status, 400)
  assert.deepEqual(stand.weg, [])
})

test('gevoelige map zonder recht: geen link en niets bewaard; te groot of leeg ruimt het bestand op', async () => {
  leeg(); stand.gevoelig = false
  assert.equal((await vraag({ link: true, naam: 'id.pdf', grootte: 10, map: 'identiteit' })).status, 403)
  assert.equal((await vraag({ pad: pad('identiteit'), naam: 'id.pdf', map: 'identiteit' })).status, 403)
  stand.gevoelig = true
  assert.equal((await vraag({ link: true, naam: 'a.pdf', grootte: 21 * 1024 * 1024, map: 'overeenkomst' })).status, 413)
  for (const n of [0, 21 * 1024 * 1024]) { stand.weg = []; stand.bestanden.set(pad(), n); assert.equal((await vraag({ pad: pad(), naam: 'a.pdf', map: 'overeenkomst' })).status, 400); assert.deepEqual(stand.weg, [pad()]) }
  assert.equal(stand.docs.length, 0)
})
