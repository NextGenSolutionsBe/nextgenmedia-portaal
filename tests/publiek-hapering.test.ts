/**
 * Hapert de databank of de opslag even, dan leest een klant "probeer het zo opnieuw" en nooit "niet gevonden",
 * en krijgt hij nooit stil een oudere versie of een document zonder zijn handtekening.
 * Draaien: npx tsx --test tests/publiek-hapering.test.ts
 */
import { nepDatabank } from './hulp-nepdatabank'
import { handtekening } from './hulp-handtekening'
import { antwoordWeg } from './hulp-antwoord-weg'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import Module from 'module'
import { PDFDocument } from 'pdf-lib'
import { BESTAND_HAPERT, haalBestand, isEchtWeg } from '../lib/opslag-lezen'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */

const K = '11111111-1111-4111-8111-111111111111', T = '2026-12-20T10:00:00Z', token = 't'.repeat(43)
const TIJD = 'canceling statement due to statement timeout'
let db: any = null
const NEP: Record<string, any> = {
  '@vercel/functions': { waitUntil: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, createClient: async () => db, isActiveStaff: async () => false },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null, klantenVoor: async () => new Set(), klantenVanBedrijf: async () => new Set(), magKaartZien: async () => true, magKlantKoppelen: async () => true, magMeetingZien: async () => true, magKlantZien: async () => true },
  '@/lib/portal-auth': { resolvePortalSession: async () => null, canAccessContract: () => true },
  '@/lib/contract-audit': { logContractEvent: async () => {} }, '@/lib/contract-archief': { naOndertekening: async () => ({}) },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => {} }, '@/lib/contracten/tegenhandtekening-server': { maakTegentekenTaak: async () => {} },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, f: unknown) => f, volgAkkoordTaken: () => {} },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({ werking: { juridisch: null, domeinen: {}, solutions: {} }, facturatie: {}, organisatie: {} }) },
}
const M = Module as any, echt = M._load
M._load = function (naam: string, ...rest: unknown[]) {
  if (naam in NEP) return NEP[naam]
  if (naam === 'react') return { ...echt.call(this, naam, ...rest), cache: (f: unknown) => f }
  if (/^@\/lib\/(email|resend|email-send)$/.test(naam)) return new Proxy({}, { get: (_t, k) => (k === 'baseUrl' ? () => 'https://app.test' : async () => ({ ok: true })) })
  return echt.call(this, naam, ...rest)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const stil = async <X>(f: () => Promise<X>) => { const w = [console.error, console.warn]; console.error = console.warn = () => {}; try { return await f() } finally { [console.error, console.warn] = w } }

const HAPERT = { message: 'fetch failed' }, DRUK = { message: 'Too many connections', status: 503, statusCode: '503' }
const WEG = { message: 'Object not found', status: 400, statusCode: '404' }
/** Een opslag met deze bestanden; `stuk` geeft een fout voor een pad. */
const opslag = (bestanden: Record<string, Uint8Array | string>, stuk: (pad: string) => object | null = () => null) => ({ from: () => ({
  download: async (pad: string) => (stuk(pad) ? { data: null, error: stuk(pad) } : pad in bestanden ? { data: new Blob([bestanden[pad] as BlobPart]), error: null } : { data: null, error: WEG }),
  upload: async (pad: string, b: Uint8Array) => { bestanden[pad] = new Uint8Array(b); return { data: {}, error: null } },
  remove: async () => ({ error: null }), createSignedUrl: async () => ({ data: null, error: null }),
}) })
const lees = (route: string, params: object = { token }, qs = '') => stil(async () => {
  const { GET } = require(`../${route}`)
  const r: Response = await GET(new NextRequest(`https://x.test/a${qs}`), { params })
  return { status: r.status, soort: r.headers.get('content-type') ?? '', tekst: Buffer.from(await r.arrayBuffer()).toString('latin1') }
})

test('weg of even niet te lezen: enkel wat er echt niet is, telt als weg', async () => {
  for (const f of [null, WEG, { message: 'Bucket not found' }, { message: 'x', status: 400, statusCode: '403' }, { message: 'The resource does not exist' }]) assert.equal(isEchtWeg(f), true, JSON.stringify(f))
  for (const f of [HAPERT, DRUK, { message: 'x', status: 429 }, { message: 'x', statusCode: '500' }, { message: 'x', statusCode: '408' }]) assert.equal(isEchtWeg(f), false, JSON.stringify(f))
  assert.equal(await haalBestand(Promise.resolve({ data: null, error: WEG })), null)
  await stil(() => assert.rejects(haalBestand(Promise.resolve({ data: null, error: HAPERT })), new RegExp(BESTAND_HAPERT)))
})

test('de pdf op de pagina’s voor klanten: hapert het, dan een zin; is er niets, dan "niet gevonden"', async () => {
  const link = { token_hash: createHash('sha256').update(token).digest('hex') }
  const maak = () => { db = nepDatabank({
    contracts: [{ id: K, access_token: token, status: 'sent', pdf_path: 'a.pdf', signed_pdf_path: null, expires_at: null }],
    offertes: [{ id: K, token, status: 'verstuurd', pdf_pad: 'a.pdf', getekend_pdf_pad: null, titel: 'Site', pdf_naam: null, klant_naam: 'X', offertenummer: null }],
    factuur_links: [{ id: K, ...link, verloopt_op: '2099-01-01T00:00:00Z', pdf_pad: 'a.pdf', pdf_naam: 'a.pdf', xml_pad: 'a.pdf', nummer: '2027-0001' }],
  }) }
  for (const route of ['app/sign/[token]/document/route', 'app/offerte/[token]/document/route', 'app/factuur/[token]/document/route', 'app/factuur/[token]/xml/route']) {
    maak(); db.storage = opslag({ 'a.pdf': '%PDF' })
    const goed = await lees(route)
    assert.deepEqual([goed.status, goed.tekst], [200, '%PDF'], route)
    for (const f of [HAPERT, DRUK]) {
      maak(); db.storage = opslag({ 'a.pdf': '%PDF' }, () => f)
      assert.deepEqual(await lees(route), { status: 500, soort: 'text/plain; charset=utf-8', tekst: BESTAND_HAPERT }, `${route}, opslag`)
    }
    maak(); db.storage = opslag({ 'a.pdf': '%PDF' }); db.fout = () => TIJD
    assert.deepEqual(await lees(route), { status: 500, soort: 'text/plain; charset=utf-8', tekst: BESTAND_HAPERT }, `${route}, databank`)
    maak(); db.storage = opslag({})
    assert.equal((await lees(route)).status, 404, `${route}, bestand weg`)
    maak(); db.storage = opslag({}); assert.equal((await lees(route, { token: 'z'.repeat(43) })).status, 404, `${route}, link klopt niet`)
  }
})

test('een aanvaarde offerte: hapert de opslag, dan nooit stil de pdf zonder het akkoord', async () => {
  const maak = (stuk: object | null) => {
    db = nepDatabank({ offertes: [{ id: K, token, status: 'geaccepteerd', geaccepteerd_op: T, geaccepteerd_door: 'An', pdf_pad: 'zonder.pdf', getekend_pdf_pad: 'met.pdf', titel: 'Site', pdf_naam: null, klant_naam: 'X', offertenummer: 'OF-1' }] })
    db.storage = opslag({ 'zonder.pdf': 'ZONDER', 'met.pdf': 'MET AKKOORD' }, (pad) => (pad === 'met.pdf' ? stuk : null))
  }
  const route = 'app/offerte/[token]/document/route'
  maak(null); assert.equal((await lees(route)).tekst, 'MET AKKOORD')
  maak(HAPERT); assert.deepEqual([(await lees(route)).status, (await lees(route)).tekst], [500, BESTAND_HAPERT])
})

test('een contract tekenen terwijl de databank hapert: geen "niet gevonden", een verkeerde link wel', async () => {
  const { POST } = require('../app/api/sign/route')
  const post = (wie: string) => stil(async () => { const r: Response = await POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify({ token: wie, contract_id: K }) })); return [r.status, (await r.json()).error] })
  const maak = () => { db = nepDatabank({ contracts: [{ id: K, access_token: 'tok', status: 'sent', pdf_path: 'a.pdf' }] }) }
  maak(); assert.deepEqual(await post('ander'), [404, 'Contract niet gevonden'])
  maak(); db.fout = (t: string) => (t === 'contracts' ? TIJD : undefined)
  const [status, fout] = await post('tok')
  assert.equal(status, 400)
  assert.doesNotMatch(fout, /niet gevonden|timeout/i)
  assert.match(fout, /opnieuw/i)
})

test('een contract terughalen uit het archief: hapert het, dan een fout en geen "is weg"', async () => {
  const { contractPdf } = require('../lib/contracten/pdf-herstel') as typeof import('../lib/contracten/pdf-herstel')
  const contract = { id: K, client_id: null, pdf_path: 'weg.pdf', signed_pdf_path: null, status: 'sent' }
  const maak = (f: object | null) => { db = nepDatabank({ contracts: [contract], contract_archief: [] }); db.storage = opslag({}, () => f) }
  maak(null); assert.equal(await stil(() => contractPdf(db, contract as never, 'original' as never)), null)
  maak(HAPERT); await stil(() => assert.rejects(contractPdf(db, contract as never, 'original' as never), new RegExp(BESTAND_HAPERT)))
})

test('de klantenlijst voor een keuze: niet te lezen is een fout, geen lege lijst', async () => {
  const { GET } = require('../app/api/admin/clients-list/route')
  let ik: string | null = 'u'
  NEP['@/lib/supabase/server'].getSessionUser = async () => (ik ? { id: ik } : null)
  const maak = () => { db = nepDatabank({ user_roles: [{ user_id: 'u', role: 'admin' }, { user_id: 'klant', role: 'client' }], staff_members: [], clients: [{ id: 'k1', company_name: 'Bakkerij', is_active: true }, { id: 'k2', company_name: 'Garage', is_active: true }] }) }
  const vraag = () => stil(async () => { const r: Response = await GET(); const j = await r.json(); return [r.status, (j.clients ?? []).length, !!j.error] })
  maak(); assert.deepEqual(await vraag(), [200, 2, false])
  for (const tabel of ['clients', 'user_roles']) { maak(); db.fout = (t: string) => (t === tabel ? TIJD : undefined); assert.deepEqual(await vraag(), [500, 0, true], tabel) }
  // Wie niet van het team is, krijgt zoals altijd een lege lijst.
  maak(); ik = 'klant'; assert.deepEqual(await vraag(), [200, 0, false])
  maak(); ik = null; assert.deepEqual(await vraag(), [200, 0, false])
})

test('deadlines, belgeschiedenis en opdrachten van een medewerker: niet te lezen is een fout, geen lege lijst', async () => {
  const { leesDeadlines } = require('../lib/content/goedkeuring-deadlines')
  const { notitiesVan } = require('../lib/bellijsten/server')
  const { voorMedewerkerLijst } = require('../lib/werkopdrachten/server')
  db = nepDatabank({})
  for (const f of [() => leesDeadlines(db), () => notitiesVan(db, K), () => voorMedewerkerLijst(db, K)]) {
    db.fout = null; const leeg = await f(); assert.equal((Array.isArray(leeg) ? leeg : leeg.opdrachten).length, 0)
    db.fout = () => TIJD; await stil(() => assert.rejects(f()))
  }
})

const PNG = handtekening()
const wf = (n: number) => `22222222-2222-4222-8222-22222222222${n}`
const rapport = (bestanden: Record<string, Uint8Array | string> = {}, stuk: (pad: string) => object | null = () => null) => {
  db = nepDatabank({
    ngs_rapport_links: [{ id: 'l', deal_id: K, token_hash: createHash('sha256').update(`ngs-rapport:${token}`).digest('hex'), verloopt_op: '2099-01-01T00:00:00Z' }],
    ngs_deals: [{ id: K, bedrijf: 'Bakkerij', contactpersoon: null, email: null, client_id: null, fase: 'opvolgen_rapport', verantwoordelijke: 'Marco', rapport_afgerond_op: T, rapport_getekend_op: null, rapport_getekend_door: null, rapport_getekend_via: null, rapport_akkoord_details: null, verwijderd_op: null, created_at: T }],
    ngs_audit_processen: [], ngs_deal_notities: [], app_settings: [], bedrijven: [],
    ngs_workflows: [1, 2].map((n) => ({ id: wf(n), deal_id: K, naam: `Workflow ${n}`, oplossing: 'x', soort: 'andere_waarde', maat: 'klein', prijs: n * 1000, volgorde: n, created_at: T, verwijderd_op: null, klant_gekozen: null })),
  })
  db.storage = opslag(bestanden, stuk)
  return bestanden
}
const teken = (naam: string, keuze: number[]) => stil(async () => {
  const { POST } = require('../app/api/rapport/[token]/teken/route')
  const r: Response = await POST(new NextRequest('https://x.test/a', { method: 'POST', body: JSON.stringify({ naam, workflows: keuze.map(wf), akkoord_voorwaarden: true, akkoord_privacy: true, handtekening: PNG, voorwaarden_versie: null, rapport_versie: T }) }), { params: { token } })
  return { status: r.status, j: await r.json() }
})

test('auditrapport: tekent een collega net ervoor, dan leest de tweede dat, en geen "bedankt"', async () => {
  rapport()
  assert.equal((await teken('An Voorbeeld', [1, 2])).status, 200)
  // Dezelfde persoon die nog eens klikt: gewoon in orde.
  assert.equal((await teken('An Voorbeeld', [1, 2])).status, 200)
  const tweede = await teken('Bert Collega', [1])
  assert.equal(tweede.status, 409)
  assert.match(tweede.j.error, /al getekend door An Voorbeeld/)
  assert.equal(db.tabellen.ngs_deals[0].rapport_getekend_door, 'An Voorbeeld')
  assert.equal(db.tabellen.ngs_deals[0].rapport_akkoord_details.workflows.length, 2)
})

test('auditrapport: enkel het antwoord valt weg, dan staan de workflows van de klant er gewoon bij; staat het er niet, dan een fout', async () => {
  const stand = () => [db.tabellen.ngs_deals[0].rapport_getekend_door, db.tabellen.ngs_workflows.map((w: any) => w.klant_gekozen)]
  rapport()
  assert.equal((await teken('An Voorbeeld', [1])).status, 200)
  const gewoon = stand()
  assert.deepEqual(gewoon, ['An Voorbeeld', [true, false]])
  rapport(); antwoordWeg(db, 'ngs_deals', (r) => !!r.rapport_getekend_op)
  assert.equal((await teken('An Voorbeeld', [1])).status, 200)
  assert.deepEqual(stand(), gewoon)
  rapport(); db.fout = (t: string, s: string) => (t === 'ngs_deals' && s === 'update' ? TIJD : undefined)
  assert.equal((await teken('An Voorbeeld', [1])).status, 500)
  assert.deepEqual(stand(), [null, [null, null]])
  // Ook als wij het op getekend zetten (per mail of op papier).
  const { rapportBuitenApp } = require('../lib/ngs/rapport-link-server') as typeof import('../lib/ngs/rapport-link-server')
  rapport(); antwoordWeg(db, 'ngs_deals', (r) => !!r.rapport_getekend_op)
  await stil(() => rapportBuitenApp(db, K, { via: 'mail', workflows: [wf(1)] }, 'Marco'))
  assert.deepEqual(stand(), ['Marco', [true, false]])
})

test('auditrapport: hapert de opslag, dan geen getekend rapport zonder handtekening', async () => {
  let stuk: object | null = null
  rapport({}, () => stuk)
  await teken('An Voorbeeld', [1, 2])
  const route = 'app/rapport/[token]/document/route'
  assert.equal((await lees(route)).status, 200)
  stuk = HAPERT
  assert.deepEqual(await lees(route), { status: 500, soort: 'text/plain; charset=utf-8', tekst: BESTAND_HAPERT })
})

test('offerte aanvaard: enkel wie tekende en op de pdf staat, leest dat de handtekening erop staat', async () => {
  const { accepteer } = require('../lib/offertes-server') as typeof import('../lib/offertes-server')
  const leeg = await PDFDocument.create(); leeg.addPage(); const pdf = await leeg.save()
  const maak = (bestanden: Record<string, Uint8Array>) => {
    db = nepDatabank({ offertes: [{ id: K, token, status: 'verstuurd', titel: 'Reel', merk: 'nextgenmedia', bron: 'pdf', klant_naam: 'Bakkerij', client_id: null, opdracht_id: null, bedrag_excl: 100, geldig_tot: null, pdf_pad: 'a.pdf', getekend_pdf_pad: null, handtekening_pad: null, created_at: T }], offerte_events: [], opdrachten: [], app_settings: [] })
    db.storage = opslag({ ...bestanden })
  }
  const ja = (naam: string, metHandtekening: boolean) => stil(() => accepteer(db, token, { naam, akkoord_voorwaarden: true, akkoord_privacy: true, handtekening: metHandtekening ? PNG : null, ip: null, ua: null } as never)) as Promise<any>
  maak({ 'a.pdf': pdf }); assert.equal((await ja('Wim Peeters', true)).handtekening_op_pdf, true)
  maak({ 'a.pdf': pdf }); assert.ok(!(await ja('Wim Peeters', false)).handtekening_op_pdf, 'zonder handtekening')
  maak({}); assert.ok(!(await ja('Wim Peeters', true)).handtekening_op_pdf, 'de pdf met het akkoord lukte niet')
  // Enkel het antwoord van de databank viel weg: de handtekening komt er gewoon op.
  maak({ 'a.pdf': pdf }); antwoordWeg(db, 'offertes', (r) => r.status === 'geaccepteerd'); assert.equal((await ja('Wim Peeters', true)).handtekening_op_pdf, true)
  // Staat het akkoord er echt niet: een fout, en de offerte blijft open.
  maak({ 'a.pdf': pdf }); db.fout = (t: string, s: string) => (t === 'offertes' && s === 'update' ? TIJD : undefined)
  await assert.rejects(ja('Wim Peeters', true)); assert.equal(db.tabellen.offertes[0].status, 'verstuurd')
  // Wij zetten ze op aanvaard: ook dan staat het in de tijdlijn als enkel het antwoord wegviel.
  const { markeerAanvaard } = require('../lib/offertes-server') as typeof import('../lib/offertes-server')
  maak({ 'a.pdf': pdf }); antwoordWeg(db, 'offertes', (r) => r.status === 'geaccepteerd')
  assert.equal((await stil(() => markeerAanvaard(db, K, { via: 'papier' }, { naam: 'Marco', email: null }))).status, 'geaccepteerd')
  assert.deepEqual(db.tabellen.offerte_events.map((e: any) => e.meta?.via), ['papier'])
  // Een collega was net voor: deze handtekening staat nergens op.
  maak({ 'a.pdf': pdf }); await ja('An Collega', false); assert.ok(!(await ja('Wim Peeters', true)).handtekening_op_pdf, 'een ander aanvaardde al')
})
