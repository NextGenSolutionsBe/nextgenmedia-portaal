// Een pagina of document waarvan een lezing mislukt, toont nooit een halve waarheid waarop iemand verder werkt: dan de
// foutpagina met Opnieuw proberen. Klantfiche, contract, ondertekeningsbewijs, tekendocument, shootdocument, medewerkers.
// Uitvoeren: npx tsx --test tests/schermen-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'node:module'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import * as React from 'react'
import { nepDatabank } from './hulp-databank'

;(globalThis as any).React = React
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const KLANT = uuid(1), CONTRACT = uuid(2), TAAK = uuid(3), TOKEN = 'token'
const STORING = 'canceling statement due to statement timeout'

let t: Record<string, any[]> = {}, weg: string[] = []
/** Welke lezing of schrijfactie mislukt, en met welke fout. */
let fout: (tabel: string, soort: string, kolommen: string) => string | null | undefined | false = () => null
const stuk = (tabel: string, soort = 'select', melding = STORING) => { fout = (x, s) => x === tabel && s === soort && melding }
const admin = () => Object.assign(nepDatabank(t, { fout: (...a) => fout(...a) }), {
  storage: { from: () => ({ remove: async (p: string[]) => { weg.push(...p); return { error: null } }, download: async () => ({ data: new Blob(['pdf']), error: null }) }) },
  auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } },
}) as any

/** Elk scherm van de pagina zelf is hier leeg; `naam` zegt welk het is. */
const schermen = new Map<string, any>()
const leeg = new Proxy({}, { get: (_x, k) => { const n = String(k); if (n === '__esModule') return true; if (!schermen.has(n)) schermen.set(n, Object.assign(() => null, { naam: n })); return schermen.get(n) } })
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ouder: any, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === 'next/navigation') return { notFound: () => { throw new Error('404') }, redirect: () => { throw new Error('elders') } }
  if (n === 'next/cache') return { revalidatePath: () => {} }
  if (n === '@/lib/supabase/server') return { createAdminSupabaseClient: admin, getSessionUser: async () => ({ id: 'ik' }), requireAdmin: async () => null, requireStaff: async () => ({ id: 'ik' }), trySignedUrl: async () => null }
  if (n === '@/lib/bedrijven/afscherming-server') return { vastVoor: async () => null, magKlantZien: async () => true, magRijZien: async () => true, klantenVoor: async () => null }
  if (n === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({}) }
  if (n === '@/lib/algemene-contracten/server') return { contractenVanKlant: async () => [] }
  if (n === '@/lib/contract-archief') return { laatsteArchief: async () => null }
  if (n === '@/lib/actor-namen') return { leesActorNamen: async () => ({}) }
  if (n.startsWith('@/components/') || (n.startsWith('.') && /\[id\]\/page\.tsx$/.test(String(ouder?.filename)))) return leeg
  return laad.call(this, n, ouder, ...r)
}
const pagina = (pad: string) => (require(`../app/${pad}`) as { default: (p: any) => Promise<any> }).default
const zoek = (el: any, naam: string): any => (!el || typeof el !== 'object' ? null : Array.isArray(el) ? el.map((x) => zoek(x, naam)).find(Boolean) ?? null : el.type?.naam === naam ? el : zoek(el.props?.children, naam))

beforeEach(() => {
  fout = () => null; weg = []; console.error = () => {}
  t = {
    clients: [{ id: KLANT, company_name: 'Voorbeeld', status: 'actief', created_at: '2026-12-01T10:00:00Z' }],
    client_services: [{ id: 's', client_id: KLANT, service_slug: 'social-media', active: true, config: { posts: 12 } }],
    service_contracts: [{ id: 'sc', client_id: KLANT, service_slug: 'social-media', start_date: '2026-07-01', end_date: '2027-07-01', config: {} }],
    contracts: [{ id: CONTRACT, client_id: KLANT, title: 'Voorbeeld', status: 'draft', access_token: TOKEN, pdf_path: 'k/1.pdf', detected_fields: [], created_at: '2026-12-01T10:00:00Z' }],
    contract_events: [{ id: 'e', contract_id: CONTRACT, event_type: 'ai_analyzed', created_at: '2026-12-01T10:00:00Z' }],
    contract_signatures: [], contract_bijlagen: [], opdrachten: [{ id: 'o', contract_id: CONTRACT, verantwoordelijke: 'Bram' }],
  }
})
const teken = () => { Object.assign(t.contracts[0], { status: 'signed', signed_at: '2026-12-02T10:00:00Z' }); t.contract_signatures = [{ id: 'h', contract_id: CONTRACT, signer_name: 'Jan Voorbeeld', signed_at: '2026-12-02T10:00:00Z', ip_address: '192.0.2.7' }] }

test('klantfiche: lukt een lezing niet, dan geen formulier zonder diensten', async () => {
  const open = async () => zoek(await pagina('admin/clients/[id]/page')({ params: Promise.resolve({ id: KLANT }) }), 'ClientEditForm').props
  const p = await open()
  assert.deepEqual([p.services, p.serviceContracts, p.socialConfig], [['social-media'], { 'social-media': { start_month: '2026-07', contract_months: 12 } }, {}])
  for (const tabel of ['client_services', 'contracts', 'service_contracts']) { stuk(tabel); await assert.rejects(open(), /timeout/, tabel) }
  // Een tabel die er nog niet is, houdt de fiche niet tegen.
  stuk('service_contracts', 'select', 'relation "service_contracts" does not exist')
  assert.deepEqual((await open()).services, ['social-media'])
})

test('contract: de velden worden nooit vanzelf opnieuw gezocht omdat de tijdlijn niet te lezen was', async () => {
  const open = () => pagina('admin/contracts/[id]/page')({ params: { id: CONTRACT } })
  assert.equal(zoek(await open(), 'VeldenZoeken').props.nodig, false)
  assert.equal(zoek(await open(), 'ContractVerantwoordelijkeKaart').props.begin, 'Bram')
  for (const tabel of ['contract_events', 'contract_signatures', 'opdrachten', 'clients']) { stuk(tabel); await assert.rejects(open(), /timeout/, tabel) }
  // Enkel de bijlagen niet: de pagina blijft open.
  stuk('contract_bijlagen')
  assert.ok(zoek(await open(), 'VeldenZoeken'))
  t.contract_events = []; fout = () => null
  assert.equal(zoek(await open(), 'VeldenZoeken').props.nodig, true)
})

test('het document achter een tekenlink: niet te lezen is geen onbekende link', async () => {
  const { GET } = require('../app/sign/[token]/document/route') as { GET: (r: any, p: any) => Promise<Response> }
  const vraag = async (token: string) => { const r = await GET({}, { params: { token } }); return [r.status, r.status === 200 ? 'pdf' : await r.text()] }
  assert.deepEqual(await vraag(TOKEN), [200, 'pdf'])
  assert.deepEqual(await vraag('weg'), [404, 'Niet gevonden'])
  stuk('contracts')
  assert.deepEqual(await vraag(TOKEN), [500, 'Het document kon even niet geladen worden. Probeer het zo opnieuw.'])
})

test('ondertekeningsbewijs: nooit een bewijs zonder de handtekening', async () => {
  teken()
  const open = () => pagina('sign/[token]/receipt/page')({ params: { token: TOKEN } })
  assert.match(JSON.stringify(await open()), /192\.0\.2\.7/)
  stuk('contract_signatures')
  await assert.rejects(open(), /timeout/)
})

test('shootdocument: een mislukte lezing geeft geen verkeerde of lege scripts', async () => {
  const { laadShootDocumentData } = require('../lib/shoot-document') as typeof import('../lib/shoot-document')
  const shoot = (id: string, shoot_date: string) => ({ id, client_id: KLANT, shoot_date, status: 'gepland' }), post = (id: string, planned_date: string) => ({ id, client_id: KLANT, planned_date, title: id, script: 'Hallo.', status: 'approved' })
  t.shoot_briefings = [shoot('eerste', '2099-02-01'), shoot('tweede', '2099-02-15')]
  t.social_content_items = [post('ervoor', '2099-01-15'), post('erbij', '2099-02-05'), post('erna', '2099-02-20')]
  const titels = async (id?: string) => { const d = await laadShootDocumentData(admin(), KLANT, id); return d.leeg ? d.reden : d.items.map((i) => i.title) }
  assert.deepEqual([await titels(), await titels('tweede')], [['erbij'], ['erna']])
  let n = 0
  for (const [tabel, welke, id] of [['clients', 1], ['shoot_briefings', 1], ['shoot_briefings', 2], ['shoot_briefings', 1, 'eerste'], ['social_content_items', 1]] as [string, number, string?][]) {
    n = 0; fout = (x) => x === tabel && ++n === welke && STORING
    await assert.rejects(titels(id), /timeout/, `${tabel} ${welke}`)
  }
  fout = (x) => x === 'contracts' && STORING // enkel de naam van het project
  assert.deepEqual(await titels(), ['erbij'])
})

test('medewerkers: bij een hapering lijkt niemand toegang tot alle bedrijven te hebben', async () => {
  const { lijstMedewerkers } = require('../lib/instellingen/medewerkers-server') as typeof import('../lib/instellingen/medewerkers-server')
  t.staff_members = [{ id: 'm', auth_user_id: 'jo', name: 'Jo Voorbeeld', active: true, permissions: ['agenda'], bedrijven: ['nextgensolutions'], rol_sjabloon: 'uitvoerder_solutions', created_at: '2026-12-01T10:00:00Z' }]
  const lees = async () => (await lijstMedewerkers()).map((m) => [m.naam, m.bedrijven, m.rolSjabloon])
  assert.deepEqual(await lees(), [['Jo Voorbeeld', ['nextgensolutions'], 'uitvoerder_solutions']])
  let n = 0
  fout = (x) => x === 'staff_members' && ++n === 1 && STORING
  await assert.rejects(lees(), /timeout/)
  stuk('user_roles'); await assert.rejects(lees(), /timeout/)
  // Vóór de migratie: zonder de kolommen die er nog niet zijn.
  let zonder = 0
  fout = (x, _s, kolommen) => { if (x !== 'staff_members') return null; if (!kolommen.includes('bedrijven')) { zonder++; return null } return 'column staff_members.rol_sjabloon does not exist' }
  assert.equal((await lees()).length, 1); assert.equal(zonder, 1)
})

test('een klanttaak weghalen: lukt dat niet, dan blijft haar bijlage staan', async () => {
  const { DELETE } = require('../app/api/admin/tasks/route') as { DELETE: (r: any) => Promise<Response> }
  t.client_tasks = [{ id: TAAK, client_id: KLANT, attachment_path: 'client-tasks/a.pdf' }]
  const haalWeg = async () => (await DELETE({ nextUrl: new URL(`http://x.test/?id=${TAAK}`) })).status
  stuk('client_tasks', 'delete')
  assert.deepEqual([await haalWeg(), weg, t.client_tasks.length], [400, [], 1])
  fout = () => null
  assert.deepEqual([await haalWeg(), weg, t.client_tasks.length], [200, ['client-tasks/a.pdf'], 0])
})
