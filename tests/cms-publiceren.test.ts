// Website-CMS van de klant: wat er naar Framer gaat, en wat er met een rij gebeurt na het
// publiceren (security review, 25 dec 2026). Uitvoeren: npx tsx --test tests/cms-publiceren.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildFieldDataInput, displayValue, leeggemaakt, metLeeggemaakt, type FramerField } from '../lib/framer-velden'
import { rondRijAf, schrijfUpdates, type PushItem } from '../lib/framer-publiceren'
import { mirrorSyncedItems } from '../lib/cms-mirror'

const veld = (id: string, type: string, extra: Partial<FramerField> = {}): FramerField => ({ id, name: id, type, editable: true, ...extra })
const VELDEN = [veld('titel', 'string'), veld('foto', 'image'), veld('dag', 'date'), veld('link', 'link'), veld('meer', 'multiCollectionReference'), veld('galerij', 'array'), veld('prijs', 'number'), veld('soort', 'enum', { options: [{ id: 'c1', name: 'Nieuws' }] })]

test('meerdere verwijzingen blijven behouden, een galerij blijft van Framer', () => {
  assert.equal(displayValue({ type: 'multiCollectionReference', value: ['a', 'b'] }), 'a,b')
  assert.equal(displayValue({ type: 'multiCollectionReference', value: [] }), '')
  assert.equal(displayValue({ type: 'array', value: [{ id: 'x' }] }), '')
  assert.deepEqual(buildFieldDataInput(VELDEN, { meer: 'a, b' }), { meer: { type: 'multiCollectionReference', value: ['a', 'b'] } })
  // Oudere rijen hebben '' voor deze velden: dan niets sturen, anders wist Framer ze.
  assert.deepEqual(buildFieldDataInput(VELDEN, { meer: '', galerij: '' }), {})
})

test('de gewone velden gaan door zoals vroeger', () => {
  assert.deepEqual(buildFieldDataInput(VELDEN, { titel: '', foto: 'https://voorbeeld.test/a.jpg', dag: '2026-12-25', prijs: '12', soort: 'nieuws', link: '' }), {
    titel: { type: 'string', value: '' }, foto: { type: 'image', value: 'https://voorbeeld.test/a.jpg' },
    dag: { type: 'date', value: '2026-12-25T00:00:00.000Z' }, prijs: { type: 'number', value: 12 }, soort: { type: 'enum', value: 'c1' },
  })
  assert.equal(displayValue({ type: 'image', value: { id: '1', url: 'u' } }), 'u')
})

test('enkel wat de klant leegmaakte gaat leeg door', () => {
  const nieuw = metLeeggemaakt(VELDEN, { titel: 'x', foto: 'u', dag: '', meer: 'a', link: null, prijs: '3' }, { titel: '', foto: '', dag: '', meer: '', link: '', prijs: '' })
  assert.deepEqual(nieuw, { titel: '', foto: null, dag: '', meer: null, link: null, prijs: '' })
  assert.deepEqual(leeggemaakt(VELDEN, nieuw as PushItem['values']), ['foto', 'link', 'meer'])
  assert.deepEqual(buildFieldDataInput(VELDEN, nieuw as PushItem['values'], { metLeegmaken: true }), {
    titel: { type: 'string', value: '' }, foto: { type: 'image', value: null }, link: { type: 'link', value: null }, meer: { type: 'multiCollectionReference', value: [] },
  })
  assert.deepEqual(buildFieldDataInput(VELDEN, nieuw as PushItem['values']), { titel: { type: 'string', value: '' } })
  // Daarna toch een nieuwe foto: gewoon die foto.
  assert.equal(metLeeggemaakt(VELDEN, { foto: null }, { foto: 'v' }).foto, 'v')
})

test('weigert Framer een leeg veld, dan gaat de rest door en weten we welk veld', async () => {
  const geschreven: any[] = []
  const item = (id: string, weigertLeeg: boolean) => ({ id, setAttributes: async (x: any) => {
    if (weigertLeeg && x.fieldData.foto?.value === null) throw new Error('verplicht')
    geschreven.push([id, x.fieldData])
  } })
  const col = { addItems: async () => { throw new Error('afgewezen') }, getItems: async () => [item('i1', true), item('i2', true)] }
  const uit = await schrijfUpdates(col, VELDEN, [{ framerItemId: 'i1', slug: 'a', values: { titel: 'A', foto: null } }, { framerItemId: 'i2', slug: 'b', values: { titel: 'B' } }])
  assert.deepEqual(uit, { i1: ['foto'] })
  assert.deepEqual(geschreven, [['i1', { titel: { type: 'string', value: 'A' } }], ['i2', { titel: { type: 'string', value: 'B' } }]])

  const kapot = { addItems: async () => { throw new Error('afgewezen') }, getItems: async () => [{ id: 'i1', setAttributes: async () => { throw new Error('stuk') } }] }
  await assert.rejects(schrijfUpdates(kapot, VELDEN, [{ framerItemId: 'i1', slug: 'a', values: { titel: 'A' } }]), /stuk/)
})

/** Databank in het geheugen met dezelfde trigger: elke wijziging geeft een nieuwe updated_at, hoogstens 1000 rijen per vraag. */
function nepAdmin(rijen: any[]) {
  let teller = 0
  return { from: () => {
    let sel = [...rijen]; let patch: any = null; let weg = false
    const klaar = () => {
      if (patch) for (const r of sel) Object.assign(r, patch, { updated_at: `t${++teller}` })
      if (weg) for (const r of sel) rijen.splice(rijen.indexOf(r), 1)
      return { data: sel.slice(0, 1000).map((r) => ({ ...r })), error: null }
    }
    const q: any = {
      select: () => q, order: () => q,
      update: (p: any) => { patch = p; return q }, delete: () => { weg = true; return q },
      insert: async (r: any) => {
        if (rijen.some((x) => x.framer_item_id && x.framer_item_id === r.framer_item_id)) return { error: { message: 'duplicate key' } }
        rijen.push({ id: `n${rijen.length}`, ...r }); return { error: null }
      },
      eq: (k: string, w: any) => { sel = sel.filter((r) => r[k] === w); return q },
      in: (k: string, w: any[]) => { sel = sel.filter((r) => w.includes(r[k])); return q },
      is: (k: string, w: any) => { sel = sel.filter((r) => (r[k] ?? null) === w); return q },
      or: (f: string) => { assert.equal(f, 'slug.is.null,slug.eq.""'); sel = sel.filter((r) => !r.slug); return q },
      range: (a: number, b: number) => { sel = sel.slice(a, b + 1); return q },
      then: (ok: any, nok: any) => Promise.resolve(klaar()).then(ok, nok),
    }
    return q
  } } as any
}
const rij = (o: any = {}) => ({ id: 'r1', collection_id: 'c', framer_item_id: null, slug: '', status: 'new', updated_at: 't0', field_data: { titel: 'oud' }, ...o })

test('niets veranderd tijdens het publiceren: de rij is live', async () => {
  const db = [rij()]
  await rondRijAf(nepAdmin(db), { ...db[0] }, 'item-1', 'f1')
  assert.equal(db[0].status, 'synced'); assert.equal(db[0].framer_item_id, 'f1'); assert.equal(db[0].slug, 'item-1')
})

test('aangepast tijdens het publiceren: de aanpassing blijft openstaan', async () => {
  const db = [rij({ status: 'dirty', framer_item_id: 'f1', slug: 'a' })]
  const gelezen = { ...db[0] }
  Object.assign(db[0], { field_data: { titel: 'juist' }, updated_at: 'later' })
  await rondRijAf(nepAdmin(db), gelezen, 'a', undefined)
  assert.equal(db[0].status, 'dirty'); assert.deepEqual(db[0].field_data, { titel: 'juist' })
})

test('verwijderd tijdens het publiceren: blijft gemarkeerd om te verwijderen', async () => {
  const db = [rij({ status: 'deleted', framer_item_id: 'f1', slug: 'a', updated_at: 'later' })]
  await rondRijAf(nepAdmin(db), { ...db[0], updated_at: 't0' }, 'a', undefined)
  assert.equal(db[0].status, 'deleted')
})

test('een nieuw item aangepast tijdens het publiceren wordt geen tweede item', async () => {
  const zonder = [rij({ updated_at: 'later' })]
  await rondRijAf(nepAdmin(zonder), { ...zonder[0], updated_at: 't0' }, 'item-1', 'f1')
  assert.deepEqual([zonder[0].status, zonder[0].framer_item_id, zonder[0].slug], ['dirty', 'f1', 'item-1'])
  // Koos de klant intussen zelf een slug, dan blijft die.
  const met = [rij({ updated_at: 'later', slug: 'mijn-item' })]
  await rondRijAf(nepAdmin(met), { ...met[0], slug: '', updated_at: 't0' }, 'item-1', 'f1')
  assert.deepEqual([met[0].status, met[0].framer_item_id, met[0].slug], ['dirty', 'f1', 'mijn-item'])
})

test('leegmaken gaat één keer door: een latere titelwijziging wist geen nieuwe foto', async () => {
  const db = [rij({ status: 'dirty', framer_item_id: 'f1', slug: 'a', field_data: { titel: 'A', foto: null, dag: { type: 'date', value: '2026-12-25' } } })]
  assert.equal(await rondRijAf(nepAdmin(db), { ...db[0] }, 'a', undefined), false)
  assert.equal(db[0].status, 'synced')
  assert.deepEqual(db[0].field_data, { titel: 'A', foto: '', dag: { type: 'date', value: '2026-12-25' } })
  const daarna = metLeeggemaakt(VELDEN, db[0].field_data, { ...db[0].field_data, titel: 'B' })
  assert.equal('foto' in buildFieldDataInput(VELDEN, daarna as PushItem['values'], { metLeegmaken: true }), false)
})

test('een nieuw item verwijderd tijdens het publiceren: dat horen we, zodat het ook uit Framer gaat', async () => {
  assert.equal(await rondRijAf(nepAdmin([]), rij(), 'item-1', 'f1'), true)
  assert.equal(await rondRijAf(nepAdmin([rij({ updated_at: 'later' })]), rij(), 'item-1', 'f1'), false)
  assert.equal(await rondRijAf(nepAdmin([rij()]), rij(), 'item-1', 'f1'), false)
})

test('bewaard tijdens het verversen: de wijziging van de klant blijft staan', async () => {
  const db = [rij({ id: 'a', framer_item_id: 'f1', status: 'synced' }), rij({ id: 'b', framer_item_id: 'weg', status: 'synced' })]
  const admin = nepAdmin(db)
  let vraag = 0
  // De klant bewaart net nadat de standen gelezen zijn (de eerste vraag).
  const metBewaren = { from: (t: string) => {
    if (++vraag === 2) for (const r of db) Object.assign(r, { status: 'dirty', field_data: { titel: 'klant' } })
    return admin.from(t)
  } } as any
  await mirrorSyncedItems(metBewaren, 'c', [{ framerItemId: 'f1', slug: 's', fieldData: {}, values: { titel: 'framer' } }])
  assert.deepEqual(db.map((r) => [r.id, r.status, r.field_data.titel]), [['a', 'dirty', 'klant'], ['b', 'dirty', 'klant']])
})

test('meer dan 1000 items: ook de laatste worden ververst', async () => {
  const db = Array.from({ length: 1500 }, (_, i) => rij({ id: `r${i}`, framer_item_id: `f${i}`, status: 'synced', field_data: { titel: 'oud' } }))
  await mirrorSyncedItems(nepAdmin(db), 'c', db.map((r) => ({ framerItemId: r.framer_item_id, slug: 's', fieldData: {}, values: { titel: 'nieuw' } })))
  assert.equal(db.length, 1500)
  assert.equal(db[1499].field_data.titel, 'nieuw')
})
