// Een oplevering opladen: het bestand staat er al, enkel het nakijken achteraf hapert. Dan probeert de browser dat nog eens;
// nooit een grote video opnieuw opladen, en nooit een halve rij die het delen blokkeert.
// Uitvoeren: npx tsx --test tests/oplevering-afronden.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'module'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OPL = ID(1), VERSIE = ID(2), GROOT = 2_000_000_000
let bank: any, opgeladen = 0, opslagHapert = 0, netwerkHapert = 0, weigert = false
const inOpslag = new Set<string>()
let afronden = 0
const M = Module as any, vorige = M._load
const NEP: Record<string, any> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => bank },
  '@/lib/instellingen/laden': { magIk: async () => ({ userId: 'u', naam: 'Team', email: null }), leesInstellingen: async () => ({ werking: { opleveringen: { bewaar_dagen: 3 } } }) },
  '@/lib/opleveringen-toegang': { magOpleveringZien: async () => true },
  '@/lib/opleveringen-server': { BUCKET: 'opleveringen', tekenBestand: async () => 'https://app.test/x', wisBestanden: async () => {} },
  '@/lib/team/medewerkers-server': { controleVoor: async () => null },
  '@/lib/branding/server': { brandingNaOplevering: async () => 0 },
  '@/lib/supabase/client': { createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: async () => ({ data: {}, error: null }) }) } }) },
  '@/lib/pdfjs-laden': { loadPdfjs: async () => { throw new Error('geen pdf.js') } },
  '@/lib/grote-upload': { STANDAARD_UPLOAD_MAX: 1, TE_GROOT: 'te groot', isTeGroot: () => false, gewoneUpload: async () => { throw new Error('niet gebruikt') }, tusUpload: async (f: any, _b: string, pad: string) => { opgeladen += f.size; if (!weigert) inOpslag.add(pad) } },
}
M._load = function (req: string, parent: unknown, isMain: boolean) { return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain) }
const { NextRequest } = require('next/server') as typeof import('next/server')
const nieuw = require('../app/api/admin/opleveringen/[id]/versies/[vid]/bestanden/route')
const bestand = require('../app/api/admin/opleveringen/bestanden/[bid]/route')
const versie = require('../app/api/admin/opleveringen/[id]/versies/[vid]/route')
const { laadOpleveringBestandOp } = require('../lib/oplevering-upload') as typeof import('../lib/oplevering-upload')

// De browser: fetch gaat naar de echte routes.
;(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const m = init.method ?? 'GET', req = new NextRequest(`http://app.test${url}`, { method: m, body: init.body }), delen = url.split('/')
  if (url.endsWith('/bestanden')) return nieuw.POST(req, { params: Promise.resolve({ id: delen[4], vid: delen[6] }) })
  if (!url.includes('/bestanden/')) return versie.PATCH(req, { params: Promise.resolve({ id: delen[4], vid: delen[6] }) })
  if (m === 'PATCH') { afronden++; if (netwerkHapert-- > 0) throw new TypeError('Failed to fetch') }
  return bestand[m](req, { params: Promise.resolve({ bid: delen[5] }) })
}
// De rust tussen twee pogingen hoeft in een test niet echt te duren.
const echt = globalThis.setTimeout
;(globalThis as any).setTimeout = (f: () => void, _ms?: number, ...a: unknown[]) => (echt as any)(f, 0, ...a)

const video = { name: 'film.mp4', type: 'application/octet-stream', size: GROOT } as any
const laad = () => laadOpleveringBestandOp({ opleveringId: OPL, versieId: VERSIE, bestand: video, onVoortgang: () => {} })
const stand = () => bank.tabellen.oplevering_bestanden.map((b: any) => b.status)
const deel = async () => (await fetch(`/api/admin/opleveringen/${OPL}/versies/${VERSIE}`, { method: 'PATCH', body: JSON.stringify({ publiceer: true }) })).status
beforeEach(() => {
  opgeladen = 0; afronden = 0; opslagHapert = 0; netwerkHapert = 0; weigert = false; inOpslag.clear(); console.error = () => {}
  bank = nepDatabank({ opleveringen: [{ id: OPL, titel: 'Film', bedrijf: 'nextgenmedia' }], oplevering_versies: [{ id: VERSIE, oplevering_id: OPL, gepubliceerd_op: null, verwijderd_op: null }], oplevering_bestanden: [] })
  bank.storage = { from: () => ({
    createSignedUploadUrl: async (pad: string) => ({ data: { token: 't', path: pad }, error: null }),
    list: async (map: string, o: any) => (opslagHapert-- > 0 ? { data: null, error: { message: 'Gateway Timeout' } } : { data: inOpslag.has(`${map}/${o.search}`) ? [{ name: o.search, metadata: { size: GROOT } }] : [], error: null }),
  }) }
})

for (const [naam, zet] of [['de opslag antwoordt twee keer niet', () => { opslagHapert = 2 }], ['de verbinding valt even weg', () => { netwerkHapert = 1 }], ['geen storing', () => {}]] as const) {
  test(`${naam}: één keer opgeladen, het bestand is klaar en delen kan`, async () => {
    zet()
    await laad()
    assert.equal(opgeladen, GROOT)
    assert.deepEqual(stand(), ['klaar'])
    assert.equal(await deel(), 200)
  })
}

test('blijft het nakijken haperen, dan een fout; staat het bestand er echt niet, dan vraagt de browser het geen tweede keer', async () => {
  netwerkHapert = 99
  await assert.rejects(laad())
  assert.equal(afronden, 3)
  netwerkHapert = 0; afronden = 0; weigert = true
  await assert.rejects(laad())
  assert.equal(afronden, 1)
})
