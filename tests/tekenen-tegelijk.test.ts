// Tekenen terwijl de databank hapert of iemand anders net iets doet met hetzelfde contract: een handtekening die
// bewaard is, telt met haar bewijs, en niemand overschrijft wat er intussen op het contract kwam te staan.
// Uitvoeren: npx tsx --test tests/tekenen-tegelijk.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import * as React from 'react'
import { PDFDocument } from 'pdf-lib'
import { handtekening } from './hulp-handtekening'
import { antwoordWeg } from './hulp-antwoord-weg'
import { documentVersie } from '../lib/contracten/tekenlink'

;(globalThis as any).React = React
console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const CID = '00000000-0000-4000-8000-000000000001', TOKEN = 'token'

/** Wat er misgaat als het contract op getekend komt: het antwoord valt weg, ze staat er pas even later, of ze staat er niet (en soms was iemand anders eerst). */
let storing: '' | 'antwoord weg' | 'pas later' | 'niet bewaard' | 'ander was eerst' = ''
let db: any = null
/** Alles wat op een handtekening of een andere status volgt: tijdlijn, logboek, facturen, archief en de taak voor ons. */
let gebeurd: string[] = []
/** Loopt terwijl de server de pdf ophaalt om erop te tekenen. */
let tijdensTekenen: null | (() => Promise<void>) = null
const opslag = new Map<string, Uint8Array>()

const NEP: Record<string, unknown> = {
  'next/headers': { headers: () => new Headers() }, 'next/navigation': { notFound: () => { throw new Error('404') } }, '@vercel/functions': { waitUntil: () => null },
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, isActiveStaff: async () => true, getSessionUser: async () => null, getUserRole: async () => null,
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u', email: null } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' } }) }) }) }) }),
  },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true, magKlantKoppelen: async () => true },
  '@/lib/portal-auth': { resolvePortalSession: async () => null, canAccessContract: () => true },
  '@/lib/contract-audit': { logContractEvent: async (_a: unknown, _id: string, soort: string) => { gebeurd.push(soort) } },
  '@/lib/audit': { logAudit: async (r: { action: string }) => { gebeurd.push(r.action) }, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => { gebeurd.push('facturen') } },
  '@/lib/contract-archief': { naOndertekening: async () => { gebeurd.push('archief') } },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, f: unknown) => f },
  '@/lib/email': { baseUrl: () => 'https://app.test' }, '@/lib/opdrachten-notities': { voegNotitieToe: async () => null },
  '@/lib/sales/lead-taken-server': { leadTaakOpties: async () => ({ standaard: 'bram', leden: [] }), maakOpdrachtTaak: async () => { gebeurd.push('taak') } },
  './signature-form': { SignatureForm: () => null }, '@/components/ngm-merk': {}, '@/components/ngs-merk': {},
}
const M = Module as any, vorige = M._load
M._load = function (naam: string, ...rest: unknown[]) { return naam in NEP ? NEP[naam] : vorige.call(this, naam, ...rest) }
const { POST } = require('../app/api/sign/route') as { POST: (r: any) => Promise<Response> }
const { PATCH } = require('../app/api/admin/contracts/[id]/route') as { PATCH: (r: any, p: any) => Promise<Response> }
const { tegenteken } = require('../lib/contracten/tegenhandtekening-server') as typeof import('../lib/contracten/tegenhandtekening-server')
const Pagina = (require('../app/sign/[token]/page') as { default: (p: any) => Promise<unknown> }).default

function begin(c: Rij) {
  const nep = nepDatabank({
    contracts: [{ id: CID, access_token: TOKEN, title: 'Contract', pdf_path: 'k/a.pdf', signed_pdf_path: null, tegengetekend_op: null, enkel_ons: false, bedrijf: 'nextgenmedia', signer_name: 'An Voorbeeld', signer_email: ['an', 'voorbeeld.test'].join('@'), detected_fields: [{ label: 'Plaats', type: 'text', page_number: 1, x: 10, y: 10 }], ...c }],
    contract_signatures: [], contract_events: [], opdrachten: [{ id: 'kaart', contract_id: CID, merk: 'nextgenmedia', verantwoordelijke: 'Bram' }],
  })
  const from = nep.from.bind(nep)
  db = Object.assign(nep, {
    from: (tabel: string) => {
      const q = from(tabel), { update, then } = q
      let hoe: typeof storing = ''
      q.update = (rij: Rij) => { if (rij.status === 'signed') hoe = storing; return update(rij) }
      q.then = async (ok: any, nee: any) => {
        if (!hoe) return then(ok, nee)
        if (hoe === 'antwoord weg') await then((r: unknown) => r)
        if (hoe === 'pas later') setTimeout(() => then((r: unknown) => r), 400)
        if (hoe === 'ander was eerst') Object.assign(contract(), { status: 'signed', signed_pdf_path: 'signed/ander.pdf' })
        return ok({ data: null, error: { message: 'TypeError: fetch failed' } })
      }
      return q
    },
    storage: { from: () => ({
      download: async (p: string) => { const b = opslag.get(p)!; const d = tijdensTekenen; tijdensTekenen = null; await d?.(); return { data: new Blob([b as unknown as BlobPart]), error: null } },
      upload: async (p: string, b: Uint8Array) => { opslag.set(p, new Uint8Array(b)); return { error: null } },
      remove: async (l: string[]) => { l.forEach((p) => opslag.delete(p)); return { error: null } },
      createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://opslag.test/${p}` } }),
    }) },
  })
  gebeurd = []
}
const contract = () => db.tabellen.contracts[0] as Rij
/** Iemand anders is net iets sneller: loopt vlak voor de volgende wijziging aan het contract. */
const netErvoor = (doe: () => unknown) => { db.voor = async (t: string, s: string) => { if (t === 'contracts' && s === 'update') { db.voor = null; await doe() } } }

const teken = async () => {
  const r = await POST({
    headers: new Headers({ 'x-forwarded-for': '192.0.2.7', 'user-agent': 'Testbrowser' }),
    json: async () => ({ token: TOKEN, contract_id: CID, signature_data_url: handtekening(), field_values: { Plaats: 'Hasselt' }, akkoord_voorwaarden: true, akkoord_privacy: true, document_versie: documentVersie('k/a.pdf') }),
  })
  return { status: r.status, ...(await r.json()) as { ok?: boolean; error?: string; signed_pdf_url?: string } }
}
const actie = async (action: string) => {
  const r = await PATCH({ headers: new Headers(), json: async () => ({ action }) }, { params: Promise.resolve({ id: CID }) })
  return { status: r.status, fout: (await r.json()).error as string | undefined }
}

beforeEach(async () => {
  storing = ''; tijdensTekenen = null
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842])
  opslag.clear(); opslag.set('k/a.pdf', await pdf.save())
})

test('de klant tekent en enkel het antwoord van de databank valt weg: hij krijgt de bevestiging, met het bewijs en alles wat volgt', async () => {
  const ronde = async (hoe: typeof storing, lezenHapert = false) => {
    begin({ status: 'viewed' })
    storing = hoe
    if (lezenHapert) { let n = 0; db.fout = (t: string, s: string) => (t === 'contracts' && s === 'select' && ++n === 2 ? 'TypeError: fetch failed' : undefined) }
    const r = await teken(), c = contract(), [bewijs, ...rest] = db.tabellen.contract_signatures as Rij[]
    assert.equal(r.status, 200, `${hoe}: ${r.error}`)
    assert.ok(opslag.has(c.signed_pdf_path) && r.signed_pdf_url?.endsWith(c.signed_pdf_path), hoe)
    assert.equal(bewijs.signed_at, c.signed_at, hoe)
    return { antwoord: [r.status, r.ok, r.error], contract: [c.status, c.signer_name, c.field_values], bewijzen: 1 + rest.length, bewijs: [bewijs.signer_name, bewijs.ip_address, bewijs.user_agent, !!bewijs.voorwaarden_akkoord_op, !!bewijs.akkoord_details], gebeurd }
  }
  const gewoon = await ronde('')
  assert.deepEqual([gewoon.antwoord, gewoon.bewijzen, gewoon.bewijs[1]], [[200, true, undefined], 1, '192.0.2.7'])
  assert.deepEqual(gewoon.gebeurd, ['filled', 'signed', 'pdf_generated', 'facturen', 'archief', 'taak'])
  assert.deepEqual(await ronde('antwoord weg'), gewoon)
  assert.deepEqual(await ronde('antwoord weg', true), gewoon, 'ook als het nakijken eerst niet lukt')
  assert.deepEqual(await ronde('pas later'), gewoon, 'ook als de databank pas even later klaar is')
})

test('staat de handtekening er echt niet, dan is er niets getekend en lukt een nieuwe poging gewoon', async () => {
  begin({ status: 'viewed' })
  storing = 'niet bewaard'
  assert.equal((await teken()).status, 400)
  assert.deepEqual([contract().status, contract().signed_pdf_path, db.tabellen.contract_signatures.length, gebeurd], ['viewed', null, 0, []])
  storing = ''
  assert.equal((await teken()).status, 200)
  assert.equal(db.tabellen.contract_signatures.length, 1)
})

test('tekende iemand anders net iets eerder, dan komt er geen tweede handtekening of bewijs over', async () => {
  begin({ status: 'viewed' })
  storing = 'ander was eerst'
  assert.equal((await teken()).status, 400)
  assert.deepEqual([contract().status, contract().signed_pdf_path, db.tabellen.contract_signatures.length, gebeurd], ['signed', 'signed/ander.pdf', 0, []])
})

const BUITEN_DE_APP = { status: 'signed', ondertekening_wijze: 'manueel', signed_at: '2026-12-20T10:00:00Z', sent_at: '2026-12-01T10:00:00Z' }
const tekenWij = () => tegenteken(db, CID, { handtekening: handtekening(), zone: { page: 1 }, naam: 'Marco Voorbeeld', documentVersie: documentVersie('k/a.pdf'), door: { userId: 'marco', email: null } })
const stand = () => [contract().status, contract().signed_at, !!contract().tegengetekend_op, contract().signed_pdf_path?.split('/')[0] ?? null]

test('op getekend gezet en teruggezet terwijl een collega tegentekent: wie eerst is, telt, en de andere leest dat', async () => {
  // Teruggezet terwijl onze handtekening nog op de pdf gezet wordt.
  begin(BUITEN_DE_APP)
  tijdensTekenen = async () => { assert.equal((await actie('manueel_getekend_ongedaan')).status, 200) }
  await assert.rejects(tekenWij(), { status: 409, message: 'Dit contract werd net ondertekend of aangepast. Herlaad de pagina.' })
  assert.deepEqual(stand(), ['sent', null, false, null])
  assert.ok(!gebeurd.includes('tegengetekend'))

  // Onze handtekening is er net voor het terugzetten.
  begin(BUITEN_DE_APP)
  netErvoor(tekenWij)
  const r = await actie('manueel_getekend_ongedaan')
  assert.deepEqual([r.status, /veranderde net/.test(r.fout ?? '')], [409, true])
  assert.deepEqual(stand(), ['signed', BUITEN_DE_APP.signed_at, true, 'tegengetekend'])
  assert.deepEqual(gebeurd, ['tegengetekend'])

  // Zonder collega ertussen werkt terugzetten zoals altijd.
  begin(BUITEN_DE_APP)
  assert.equal((await actie('manueel_getekend_ongedaan')).status, 200)
  assert.deepEqual([stand(), gebeurd], [['sent', null, false, null], ['manueel_getekend_ongedaan', 'contract.manueel_getekend_ongedaan']])
})

test('wij tekenen en enkel het antwoord valt weg: het telt als getekend, met alles wat volgt', async () => {
  begin(BUITEN_DE_APP)
  antwoordWeg(db, 'contracts', (r) => !!r.tegengetekend_op)
  const r = await tekenWij()
  assert.deepEqual([contract().signed_pdf_path, contract().tegengetekend_op, gebeurd], [r.pdfPad, r.op, ['tegengetekend']])

  // Staat onze handtekening er echt niet, dan is er niets gebeurd en kan het gewoon opnieuw.
  begin(BUITEN_DE_APP)
  db.fout = (t: string, s: string) => (t === 'contracts' && s === 'update' ? 'TypeError: fetch failed' : undefined)
  await assert.rejects(tekenWij(), { status: 500 })
  assert.deepEqual([contract().tegengetekend_op, gebeurd], [null, []])
  db.fout = null
  await tekenWij()
  assert.deepEqual(gebeurd, ['tegengetekend'])

  // Een contract dat even niet te lezen is, is geen contract dat niet bestaat.
  db.fout = (t: string, s: string) => (t === 'contracts' && s === 'select' ? 'TypeError: fetch failed' : undefined)
  await assert.rejects(tekenWij(), { status: 503 })
})

test('een verlopen tekenlink: staat er intussen iets anders op het contract, dan blijft dat staan', async () => {
  const open = async () => assert.match(JSON.stringify(await Pagina({ params: { token: TOKEN } })), /Deze tekenlink is verlopen/)
  const probeer = async () => assert.deepEqual(await teken(), { status: 410, error: 'Deze tekenlink is verlopen.' })
  for (const [wie, doe] of [['de pagina', open], ['tekenen', probeer]] as const) {
    for (const status of ['signed', 'cancelled']) {
      begin({ status: 'sent', expires_at: '2026-01-01' })
      netErvoor(() => { contract().status = status })
      await doe()
      assert.deepEqual([contract().status, gebeurd], [status, []], `${wie}, ${status}`)
    }
    // Gebeurde er niets, dan staat ze op verlopen, met hoogstens één regel in de tijdlijn.
    begin({ status: 'sent', expires_at: '2026-01-01' })
    await doe(); await doe()
    assert.deepEqual([contract().status, gebeurd], ['expired', doe === open ? ['expired'] : []], wie)
  }
})
