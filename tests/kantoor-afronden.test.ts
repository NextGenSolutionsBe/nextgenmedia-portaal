// Kantoor: een afgeronde samenwerking telt in onze omzet en kosten. Een partner legt vast en past een lopende opdracht aan,
// maar afronden, heropenen en de bedragen daarna doet enkel ons team. Uitvoeren: npx tsx --test tests/kantoor-afronden.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'

const [wij, partner, derde] = [{ id: 'wij', naam: 'Wij', is_eigen: true, actief: true }, { id: 'p', naam: 'Partner', is_eigen: false, actief: true }, { id: 'd', naam: 'Derde', is_eigen: false, actief: true }]
const rij = (o: object) => ({ soort: 'onderaanneming', titel: 'Website', omschrijving: null, klant_naam: null, totaal_cents: 100_000, vergoeding_cents: 40_000, vergoeding_pct: null, bedragen_zichtbaar: false, status: 'lopend', afgerond_op: null, created_at: '2026-12-01T10:00:00Z', aangemaakt_door: 'u-partner', ...o })
let db: ReturnType<typeof nepDatabank>
let sessie: any
const alsPartner = () => { sessie = { userId: 'u-partner', email: null, isAdmin: false, bedrijven: [partner] } }
const alsWij = () => { sessie = { userId: 'u-admin', email: null, isAdmin: true, bedrijven: [wij] } }

const M = Module as any, origineel = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => ({ ...db, from: (t: string) => Object.assign(db.from(t), { or() { return this } }) }) }
  if (req === '@/lib/kantoor/auth') return { resolveKantoorSessie: async () => sessie, magHandelenAls: (s: any, id: string) => s.bedrijven.some((b: any) => b.id === id), actiefBedrijf: (s: any) => s.bedrijven[0] }
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({ ip: null, userAgent: null }) }
  return origineel.call(this, req, ...rest)
}
const { GET, PATCH, DELETE } = require('../app/api/kantoor/opdrachten/route') as typeof import('../app/api/kantoor/opdrachten/route')
const { kantoorPerMaand } = require('../lib/kantoor/finance') as typeof import('../lib/kantoor/finance')

const patch = async (body: object) => { const r = await PATCH(new NextRequest('https://app.test/api', { method: 'PATCH', body: JSON.stringify(body) })); return [r.status, (await r.json()).error ?? null] as const }
const opdracht = (id: string) => db.tabellen.kantoor_opdrachten.find((r) => r.id === id)
beforeEach(() => {
  db = nepDatabank({
    kantoor_bedrijven: [wij, partner, derde],
    kantoor_opdrachten: [rij({ id: 'o1', factureert_id: 'wij', ontvangt_id: 'p' }), rij({ id: 'o2', factureert_id: 'p', ontvangt_id: 'wij', status: 'afgerond', afgerond_op: '2026-11-10T10:00:00Z' }), rij({ id: 'o3', factureert_id: 'p', ontvangt_id: 'd' })],
  })
  alsPartner()
})

test('een partner rondt geen opdracht met ons af, heropent ze niet en verandert daarna geen bedrag', async () => {
  const voor = JSON.stringify(db.tabellen.kantoor_opdrachten)
  assert.deepEqual(await patch({ id: 'o1', status: 'afgerond' }), [403, 'Afronden doen wij. Laat ons weten dat het klaar is.'])
  for (const b of [{ status: 'lopend' }, { status: 'geannuleerd' }, { totaal: '9000' }, { vergoeding: '10' }, { vergoeding_pct: '5' }]) {
    assert.deepEqual(await patch({ id: 'o2', ...b }), [403, 'Deze opdracht is afgerond. Vraag ons om ze aan te passen.'], JSON.stringify(b))
  }
  assert.equal(JSON.stringify(db.tabellen.kantoor_opdrachten), voor)
  // Niet na te kijken = niets veranderd.
  db.fout = (t) => (t === 'kantoor_bedrijven' ? 'timeout' : undefined)
  assert.equal((await patch({ id: 'o1', status: 'afgerond' }))[0], 400)
  assert.equal(opdracht('o1')!.status, 'lopend')
})

test('wat een partner wel mag, blijft: teksten, een lopende opdracht annuleren, en afronden zonder ons', async () => {
  assert.deepEqual(await patch({ id: 'o2', titel: 'Nieuwe titel', omschrijving: 'Klaar' }), [200, null])
  assert.equal(opdracht('o2')!.afgerond_op, '2026-11-10T10:00:00Z')
  assert.deepEqual(await patch({ id: 'o1', status: 'geannuleerd' }), [200, null])
  assert.deepEqual(await patch({ id: 'o3', status: 'afgerond' }), [200, null])
  assert.ok(opdracht('o3')!.afgerond_op)
})

test('ons team rondt af en heropent; nog eens afronden verschuift de maand niet', async () => {
  alsWij()
  assert.deepEqual(await patch({ id: 'o2', status: 'afgerond' }), [200, null])
  assert.equal(opdracht('o2')!.afgerond_op, '2026-11-10T10:00:00Z')
  assert.deepEqual(await patch({ id: 'o1', status: 'afgerond' }), [200, null])
  assert.ok(opdracht('o1')!.afgerond_op)
  assert.deepEqual(await patch({ id: 'o1', status: 'lopend' }), [200, null])
  assert.equal(opdracht('o1')!.afgerond_op, null)
})

test('rondde iemand ze intussen af, dan verandert of verdwijnt ze niet meer', async () => {
  db.voor = (t, soort) => { if (t === 'kantoor_opdrachten' && soort !== 'select') Object.assign(opdracht('o1')!, { status: 'afgerond', afgerond_op: '2026-12-20T10:00:00Z' }) }
  assert.equal((await patch({ id: 'o1', status: 'geannuleerd' }))[0], 409)
  Object.assign(opdracht('o1')!, { status: 'lopend' })
  const r = await DELETE(new NextRequest('https://app.test/api?id=o1', { method: 'DELETE' }))
  assert.deepEqual([r.status, opdracht('o1')!.status], [409, 'afgerond'])
})

test('het scherm van een partner weet welke opdrachten wij afronden', async () => {
  const lijst = async () => ((await (await GET(new NextRequest('https://app.test/api'))).json()).opdrachten as any[]).map((o) => [o.id, o.enkel_wij_ronden_af])
  assert.deepEqual(await lijst(), [['o1', true], ['o2', true], ['o3', false]])
  alsWij()
  assert.deepEqual((await lijst()).every(([, w]) => w === false), true)
})

test('cijfers: enkel onze kant telt, en een mislukte lezing is een fout, geen maand zonder omzet', async () => {
  const m = await kantoorPerMaand(2026)
  assert.deepEqual([m.omzet[10], m.kosten[10], m.omzet.reduce((a, b) => a + b, 0)], [400, 0, 400])
  db.fout = (t) => (t === 'kantoor_opdrachten' ? 'timeout' : undefined)
  await assert.rejects(() => kantoorPerMaand(2026), /timeout/)
  db.fout = () => 'relation "kantoor_opdrachten" does not exist'
  assert.equal((await kantoorPerMaand(2026)).omzet.reduce((a, b) => a + b, 0), 0)
})
