// Aankopen, kosten en de accounts van de zaakvoerders: lukt een stap niet, dan zegt de app dat en kan het opnieuw.
// Nooit een goedkeuring die blijft hangen, een kost die twee keer geboekt wordt of een bewijsdocument dat niet klopt.
// Uitvoeren: npx tsx --test tests/aankopen-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { db, leegDb, rijen } from './hulp-postgrest'
import { gezienVan } from '../lib/aankopen/gezien'
import { normaliseerTarief } from '../lib/personeel/kost'

console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
const mail = (n: string) => [n, 'voorbeeld.test'].join('@')
const ik = { id: 'u-vennoot', email: mail('vennoot') }
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
let bovenDrempel = true, echteRegels = false, goedkeurders = [ik.email]
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({}) }
  if (req === '@/lib/founders') return { FOUNDERS: ['een', 'twee'].map((n) => ({ email: mail(n), name: n })), FOUNDER_EMAILS: [], founderName: String }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => admin, requireAdmin: async () => ik, requireStaff: async () => ik, getSessionUser: async () => ik, getUserRole: async () => 'admin', getStaffRow: async () => null }
  if (req === '@/lib/aankopen/goedkeuring-server') return {
    aankoopRegels: async (...a: Parameters<typeof goedkeuring.aankoopRegels>) => (echteRegels ? goedkeuring.aankoopRegels(...a) : { goedkeurders }),
    nodigGoedkeuring: (...a: Parameters<typeof goedkeuring.nodigGoedkeuring>) => (echteRegels ? goedkeuring.nodigGoedkeuring(...a) : bovenDrempel),
  }
  if (req === '@/lib/agenda/akkoord-taken-server') return { metAkkoordTaken: (_s: any, h: any) => h }
  if (req === '@/lib/bedrijven/afscherming-server') return { magKlantKoppelen: async () => true, magKaartZien: async () => true, vastVoor: async () => null }
  if (req === '@/lib/instellingen/laden') return { ...(origineel.call(this, req, parent, isMain) as object), leesPersoon: async () => ({ userId: ik.id, isAdmin: true }) }
  if (req === 'react') return { ...(origineel.call(this, req, parent, isMain) as object), cache: (f: unknown) => f }
  if (req === '@/lib/personeel/server') return { magFinancieel: async () => true, laadTarieven: async () => [normaliseerTarief({ id: 't', geldig_vanaf: '2026-01-01', basis_uur: 14, lijnen: [] })] }
  return origineel.call(this, req, parent, isMain)
}
const admin = (require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')).createAdminSupabaseClient()
const goedkeuring = require('../lib/aankopen/goedkeuring-server') as typeof import('../lib/aankopen/goedkeuring-server')
const aankopen = require('../app/api/admin/purchases/route') as typeof import('../app/api/admin/purchases/route')
const aankoop = require('../app/api/admin/purchases/[id]/route') as typeof import('../app/api/admin/purchases/[id]/route')
const bewijs = require('../app/api/admin/purchases/[id]/bewijs/route') as typeof import('../app/api/admin/purchases/[id]/bewijs/route')
const video = require('../app/api/admin/costs/video-editing/route') as typeof import('../app/api/admin/costs/video-editing/route')
const zaakvoerders = require('../app/api/admin/founders/route') as typeof import('../app/api/admin/founders/route')
const { bevestigAankoop } = require('../lib/aankopen/bewijs') as typeof import('../lib/aankopen/bewijs')

/** Eén verzoek loopt mis: 'fout' = geweigerd, 'antwoord weg' = wel uitgevoerd, maar het antwoord kwam niet aan. */
let mis: ((url: string, methode: string) => 'fout' | 'antwoord weg' | false) | null = null
const databank = globalThis.fetch
globalThis.fetch = (async (u: any, i: any = {}) => {
  const wat = mis?.(String(u), i.method ?? 'GET')
  if (wat === 'fout') return new Response(JSON.stringify(TIMEOUT), { status: 500 })
  const r = await databank(u, i)
  if (wat) throw new TypeError('fetch failed')
  return r
}) as typeof fetch
/** Enkel de eerste keer dat dit verzoek voorbijkomt. */
const eersteKeer = (methode: string, tabel: string, wat: 'fout' | 'antwoord weg') => { let keer = 0; mis = (url, m) => m === methode && url.includes(`/rest/v1/${tabel}`) && keer++ === 0 && wat }

const ID = '00000000-0000-4000-8000-000000000001', KLANT = '00000000-0000-4000-8000-000000000002', STUDENT = '00000000-0000-4000-8000-000000000003'
const begin = (x: Record<string, unknown> = {}) => {
  leegDb(); mis = null; bovenDrempel = true; echteRegels = false; goedkeurders = [ik.email]
  db.uniek = { cost_entries: [['id'], ['bron_sleutel']], purchase_certificates: [['purchase_id', 'version']] }
  rijen('purchases').push({ id: ID, title: 'Camera', description: null, amount_excl: 800, vat_pct: 21, supplier: null, category: null, entry_date: '2026-12-01', version: 1, status: 'pending', needs_approval: true, requester_email: mail('aanvrager'), requester_user_id: 'u-aanvrager', reference: 'AA-2026-001', confirmed_at: null, cost_entry_id: null, deleted_at: null, client_id: null, opdracht_id: null, created_at: '2026-12-01T09:00:00Z', ...x })
}
const weerGoed = () => { db.weiger = null; db.leesfout = null; mis = null }
const vraag = async (route: any, methode: 'POST' | 'PATCH', body: BodyInit) => { const r = await route[methode](new Request('http://x.test', { method: methode, body }) as any); return { ...(await r.json()) as any, status: r.status } }
const patch = (body: object) => vraag(aankopen, 'PATCH', JSON.stringify({ purchase_id: ID, ...body }))

test('nieuwe aankoop: kan de bijlage niet opgeladen worden, dan is er niets bewaard', async () => {
  begin(); db.tabellen.purchases = []
  const maak = () => {
    const fd = new FormData()
    fd.set('title', 'Camera'); fd.set('amount_excl', '800'); fd.set('attachment', new File(['x'], 'offerte.pdf', { type: 'application/pdf' }))
    return vraag(aankopen, 'POST', fd)
  }
  mis = (url) => url.includes('/storage/') && 'fout'
  const r = await maak()
  assert.equal(r.status, 400); assert.match(r.error, /bijlage kon niet opgeladen worden/)
  assert.equal(rijen('purchases').length, 0)
  weerGoed()
  assert.equal((await maak()).status, 200)
  assert.match(rijen('purchases')[0].attachment_path, /^purchases\//)
})

test('nieuwe aankoop: niet te lezen vanaf welk bedrag er goedkeuring nodig is = niet bewaard', async () => {
  begin(); db.tabellen.purchases = []; echteRegels = true
  rijen('user_roles').push({ user_id: ik.id, role: 'admin' })
  rijen('app_settings').push({ key: 'werking', value: { medewerkers: { aankopen: { drempel_incl: 500 } } } })
  Object.assign(admin.auth.admin, { getUserById: async () => ({ data: { user: ik }, error: null }) })
  const maak = () => { const fd = new FormData(); fd.set('title', 'Camera'); fd.set('amount_excl', '600'); return vraag(aankopen, 'POST', fd) }
  db.leesfout = (t) => (t === 'app_settings' ? TIMEOUT : null)
  const r = await maak()
  assert.equal(r.status, 400); assert.match(r.error, /drempel voor aankopen/)
  assert.equal(rijen('purchases').length, 0)
  weerGoed()
  assert.equal((await maak()).status, 200)
  assert.deepEqual(rijen('purchases').map((p) => [p.status, p.needs_approval]), [['pending', true]])
})

test('goedkeuren: loopt een stap mis, dan is er niets beslist en kan het opnieuw', async () => {
  const beslis = () => patch({ action: 'decide', decision: 'approved', gezien: gezienVan(rijen('purchases')[0] as never) })
  const stand = () => [rijen('purchases')[0].status, rijen('purchase_approvals').length, rijen('purchase_certificates').length]
  const storingen = {
    'de beslissing bewaren': () => { db.weiger = (t) => (t === 'purchase_approvals' ? TIMEOUT : null) },
    'de beslissing is bewaard, het antwoord kwam niet aan': () => eersteKeer('POST', 'purchase_approvals', 'antwoord weg'),
    'de beslissingen lezen': () => { db.leesfout = (t) => (t === 'purchase_approvals' ? TIMEOUT : null) },
    'de status zetten, en ook de eerste keer opruimen': () => { db.weiger = (t, r) => (t === 'purchases' && r.status ? TIMEOUT : null); eersteKeer('DELETE', 'purchase_approvals', 'fout') },
    'de status zetten kwam niet aan': () => { db.weiger = (t, r) => (t === 'purchases' && r.status ? 'weg' : null) },
  }
  for (const [wat, storing] of Object.entries(storingen)) {
    begin(); storing()
    assert.equal((await beslis()).status, 400, wat)
    assert.deepEqual(stand(), ['pending', 0, 0], wat)
    weerGoed()
    assert.equal((await beslis()).status, 200, wat)
    assert.deepEqual(stand(), ['approved', 1, 1], wat)
  }
  // De status is gezet en enkel het antwoord ging verloren: dan is het gewoon gelukt.
  begin(); eersteKeer('PATCH', 'purchases', 'antwoord weg')
  assert.equal((await beslis()).status, 200)
  assert.deepEqual(stand(), ['approved', 1, 1])
  // Moet er nog een collega beslissen, dan blijft ze wachten en blijft deze goedkeuring staan.
  begin(); goedkeurders = [ik.email, mail('collega')]; storingen['de status zetten kwam niet aan']()
  assert.equal((await beslis()).status, 200)
  assert.deepEqual(stand(), ['pending', 1, 0])
})

test('aanpassen: ging enkel het antwoord verloren, dan is het gelukt en gelden de oude goedkeuringen niet meer', async () => {
  const pasAan = async () => (await aankoop.PATCH(new Request('http://x.test', { method: 'PATCH', body: JSON.stringify({ title: 'Camera', amount_excl: 9000 }) }) as any, { params: { id: ID } })).status
  const stand = () => { const p = rijen('purchases')[0]; return [p.amount_excl, p.status, p.version, rijen('purchase_approvals').length, rijen('purchase_versions').length, ...rijen('purchase_certificates').map((c) => c.status)] }
  for (const [status, voor, na] of [
    ['pending', [5000, 'pending', 1, 1, 0], [9000, 'pending', 1, 0, 0]],
    ['approved', [5000, 'approved', 1, 1, 0, 'actueel'], [9000, 'pending', 2, 0, 1, 'vervangen']],
  ] as const) {
    const zet = () => {
      begin({ status, amount_excl: 5000 })
      rijen('purchase_approvals').push({ purchase_id: ID, approver_email: mail('collega'), decision: 'approved' })
      if (status === 'approved') rijen('purchase_certificates').push({ purchase_id: ID, version: 1, status: 'actueel' })
    }
    zet(); eersteKeer('PATCH', 'purchases', 'antwoord weg')
    assert.equal(await pasAan(), 200, status)
    assert.deepEqual(stand(), na, status)
    // Kwam de aanpassing zelf niet aan, dan is er niets veranderd en kan het opnieuw.
    zet(); db.weiger = (t) => (t === 'purchases' ? 'weg' : null)
    assert.equal(await pasAan(), 400, status)
    assert.deepEqual(stand(), voor, status)
    weerGoed()
    assert.equal(await pasAan(), 200, status)
    assert.deepEqual(stand(), na, status)
  }
})

test('koppelen: staat de kost nog bij de vorige klant, dan zegt de app dat', async () => {
  begin({ status: 'approved', cost_entry_id: 'k1' }); rijen('cost_entries').push({ id: 'k1', client_id: null })
  db.weiger = (t) => (t === 'cost_entries' ? TIMEOUT : null)
  const r = await patch({ action: 'koppel', client_id: KLANT })
  assert.equal(r.status, 400); assert.match(r.error, /de kost nog niet/)
  weerGoed()
  assert.equal((await patch({ action: 'koppel', client_id: KLANT })).status, 200)
  assert.equal(rijen('cost_entries')[0].client_id, KLANT)
})

test('toevoegen als kost: ging het antwoord verloren, dan kan het opnieuw en staat de kost er één keer', async () => {
  for (const [methode, tabel] of [['POST', 'cost_entries'], ['PATCH', 'purchases']]) {
    begin({ status: 'approved' }); eersteKeer(methode, tabel, 'antwoord weg')
    assert.equal((await patch({ action: 'add_cost' })).status, 400, tabel)
    assert.equal((await patch({ action: 'add_cost' })).status, 200, tabel)
    assert.equal(rijen('cost_entries').length, 1, tabel)
    assert.equal(rijen('purchases')[0].cost_entry_id, rijen('cost_entries')[0].id, tabel)
  }
  // Ook losmaken lukt niet: dan zegt de app waar je moet kijken.
  begin({ status: 'approved' })
  db.weiger = (t, r) => (t === 'cost_entries' || r.cost_entry_id === null ? TIMEOUT : null)
  assert.match((await patch({ action: 'add_cost' })).error, /Kijk bij Kosten/)
})

test('bewijsdocument: geen tweede, geen zonder goedkeuringen en geen met een nummer dat nergens staat', async () => {
  const bevestig = () => bevestigAankoop(admin, ID, ik.email)
  const stand = () => rijen('purchase_certificates').map((c) => c.status)
  begin({ status: 'approved' }); rijen('purchase_certificates').push({ id: 'c1', purchase_id: ID, version: 1, status: 'actueel' })
  db.leesfout = (t) => (t === 'purchase_certificates' ? TIMEOUT : null)
  await assert.rejects(bevestig())
  assert.deepEqual(stand(), ['actueel'])
  begin({ status: 'approved' })
  db.leesfout = (t) => (t === 'purchase_approvals' ? TIMEOUT : null)
  await assert.rejects(bevestig())
  assert.deepEqual(stand(), [])
  begin({ status: 'approved', reference: null })
  db.weiger = (t, r) => (t === 'purchases' && r.reference ? TIMEOUT : null)
  await assert.rejects(bevestig())
  assert.deepEqual(stand(), [])
  weerGoed(); await bevestig()
  assert.deepEqual(stand(), ['actueel'])
  assert.ok(rijen('purchase_certificates')[0].file_name.includes(rijen('purchases')[0].reference))
})

test('bewijsdocument: na een aanpassing nooit nog dat van de vorige versie', async () => {
  const params = { params: { id: ID } }
  const download = async () => { const r = await bewijs.GET({ nextUrl: new URL('http://x.test') } as any, params); return [r.status, /_v2\.pdf/.test(r.headers.get('Content-Disposition') ?? '') ? 'versie 2' : 'versie 1'] }
  const stand = () => rijen('purchase_certificates').map((c) => [c.version, c.status])
  begin({ status: 'approved_under_threshold', needs_approval: false }); bovenDrempel = false
  for (const keer of ['aangemaakt', 'hetzelfde']) assert.deepEqual([await download(), stand()], [[200, 'versie 1'], [[1, 'actueel']]], keer)
  // De aanpassing is bewaard, het nieuwe document niet.
  db.weiger = (t) => (t === 'purchase_certificates' ? TIMEOUT : null)
  const r = await aankoop.PATCH(new Request('http://x.test', { method: 'PATCH', body: JSON.stringify({ title: 'Camera', amount_excl: 400 }) }) as any, params)
  assert.deepEqual([r.status, rijen('purchases')[0].amount_excl, stand()], [200, 400, [[1, 'actueel']]])
  weerGoed()
  assert.deepEqual([await download(), stand()], [[200, 'versie 2'], [[1, 'vervangen'], [2, 'actueel']]])
})

test('video editing: niet te zien of de uren er al staan = niet geboekt', async () => {
  begin(); rijen('personeel').push({ id: STUDENT, voornaam: 'Student', achternaam: null })
  const boek = (sleutel: string) => vraag(video, 'POST', JSON.stringify({ personeel_id: STUDENT, datum: '2026-12-10', uren: 3, sleutel }))
  assert.equal((await boek('actie-0001')).status, 200)
  db.leesfout = (t) => (t === 'cost_entries' ? TIMEOUT : null)
  assert.equal((await boek('actie-0002')).status, 400)
  weerGoed()
  assert.equal((await boek('actie-0002')).code, 'mogelijk_dubbel')
  assert.equal(rijen('cost_entries').length, 1)
})

test('accounts van de zaakvoerders: zonder adminrol is het niet gelukt', async () => {
  begin(); rijen('user_roles').push({ user_id: 'u-een', role: 'client' })
  Object.assign(admin.auth.admin, { listUsers: async () => ({ data: { users: ['een', 'twee'].map((n) => ({ id: `u-${n}`, email: mail(n) })) } }) })
  const maak = () => vraag(zaakvoerders, 'POST', JSON.stringify({ password: 'wachtwoord' }))
  db.weiger = (t, r) => (t === 'user_roles' && r.user_id === 'u-twee' ? TIMEOUT : null)
  const r = await maak()
  assert.deepEqual([r.status, r.error], [500, `Niet gelukt voor ${mail('twee')}. Probeer opnieuw.`])
  weerGoed()
  assert.equal((await maak()).status, 200)
  assert.deepEqual(rijen('user_roles').map((x) => [x.user_id, x.role]), [['u-een', 'admin'], ['u-twee', 'admin']])
})
