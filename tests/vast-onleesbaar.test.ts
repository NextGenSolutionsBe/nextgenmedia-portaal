// Kan de app niet lezen aan welk bedrijf iemand vastzit, dan een fout en nooit "beide bedrijven":
// Projecten en Werkinstructies (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/vast-onleesbaar.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { stand } from './hulp-pipeline-nep'
import Module from 'node:module'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { NextRequest } from 'next/server'

const M = Module as any
const vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === '@/lib/uitvoering/rechten-server') return { weigerActie: async () => null }
  if (req === '@/lib/team/rollen-server') return { laadSjablonen: async () => [] }
  if (req === '@/lib/admin-identiteit') return { leesAdminIdentiteit: async () => ({ naam: 'Test', role: stand.ik === 'baas' ? 'admin' : 'employee', modules: ['projecten', 'ngs_levering'] }) }
  return vorige.call(this, req, ...rest)
}
const projecten = require('../app/api/admin/projecten/route') as typeof import('../app/api/admin/projecten/route')
const instructies = require('../app/api/admin/werkinstructies/route') as typeof import('../app/api/admin/werkinstructies/route')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [P_MEDIA, P_SOL, I_MEDIA, I_SOL] = [1, 2, 3, 4].map(id)
const MEDIA = 'nextgenmedia', S = 'nextgensolutions'
const kaart = (kid: string, bedrijf: string, soort: string, fase: string) => ({ id: kid, bedrijf, soort, fase, titel: `Project ${bedrijf}`, gearchiveerd_op: null, client_id: null, opdracht_id: null, contract_id: null, fase_sinds: '2026-12-01T10:00:00Z', created_at: '2026-12-01T10:00:00Z' })
const instructie = (iid: string, bedrijf: string) => ({ id: iid, titel: `Werkwijze ${bedrijf}`, inhoud: 'Zo doen we het', bedrijf, rol_sjabloon: null, versie: 1, gearchiveerd_op: null, concept: false })

const lees = async (r: Response) => ({ status: r.status, body: await r.json() })
const bord = async (b: string) => lees(await projecten.GET(new NextRequest(`https://app.test/api/admin/projecten?bedrijf=${b}`)))
const notitie = async (kid: string) => lees(await projecten.POST(new NextRequest('https://app.test/api/admin/projecten', { method: 'POST', body: JSON.stringify({ actie: 'notitie', id: kid, tekst: 'Hallo' }) })))
const lijst = async (q = '') => lees(await instructies.GET(new NextRequest(`https://app.test/api/admin/werkinstructies?${q}`)))
/** De rij van de medewerker is niet te lezen, zoals bij een drukke databank. */
const onleesbaar = () => { stand.staffLeesbaar = false; stand.faal = (_modus, tabel) => tabel === 'staff_members' }

beforeEach(() => {
  stand.ik = 'jonathan'; stand.staffLeesbaar = true; stand.faal = () => false
  stand.db = {
    staff_members: [{ id: 's1', auth_user_id: 'jonathan', active: true, bedrijven: [S], rol_sjabloon: null }, { id: 's2', auth_user_id: 'sofie', active: true, bedrijven: [], rol_sjabloon: null }],
    uitvoering_kaarten: [kaart(P_MEDIA, MEDIA, 'sociale-media', 'intake'), kaart(P_SOL, S, 'audit', 'audit')], uitvoering_notities: [], opdrachten: [], personeel: [],
    werkinstructies: [instructie(I_MEDIA, MEDIA), instructie(I_SOL, S)], werkinstructie_versies: [{ id: 'v1', instructie_id: I_MEDIA, versie: 1, titel: 'Werkwijze', inhoud: 'Zo doen we het' }], werkinstructie_gelezen: [],
  }
})

test('Projecten: wie aan Solutions vastzit ziet enkel dat bord, ook als zijn rij niet te lezen is', async () => {
  assert.deepEqual([(await bord('solutions')).status, (await bord('media')).status], [200, 403])
  onleesbaar()
  for (const b of ['media', 'solutions']) {
    const r = await bord(b)
    assert.equal(r.status, 500, b)
    assert.equal('kaarten' in r.body, false)
  }
  assert.equal((await notitie(P_MEDIA)).status, 500)
  assert.equal(stand.db.uitvoering_notities.length, 0)
})

test('Projecten: niet vast of zaakvoerder, dan beide borden zoals vroeger', async () => {
  stand.ik = 'sofie'
  assert.deepEqual((await bord('media')).body.kaarten.map((k: { id: string }) => k.id), [P_MEDIA])
  assert.deepEqual((await bord('solutions')).body.kaarten.map((k: { id: string }) => k.id), [P_SOL])
  assert.equal((await notitie(P_MEDIA)).status, 200)
  stand.ik = 'baas'; onleesbaar()
  assert.deepEqual([(await bord('media')).status, (await bord('solutions')).status], [200, 200])
})

test('Werkinstructies: enkel die van zijn bedrijf, en een fout als zijn rij niet te lezen is', async () => {
  const namen = async () => (await lijst()).body.instructies.map((i: { id: string }) => i.id)
  assert.deepEqual(await namen(), [I_SOL])
  assert.equal((await lijst(`versies=${I_MEDIA}`)).status, 404)
  onleesbaar()
  for (const q of ['', `versies=${I_MEDIA}`]) {
    const r = await lijst(q)
    assert.notEqual(r.status, 200)
    assert.doesNotMatch(JSON.stringify(r.body), /Werkwijze|Zo doen/)
  }
  stand.staffLeesbaar = true; stand.faal = () => false; stand.ik = 'sofie'
  assert.deepEqual((await namen()).sort(), [I_MEDIA, I_SOL])
  assert.equal((await lijst(`versies=${I_MEDIA}`)).body.versies.length, 1)
})
