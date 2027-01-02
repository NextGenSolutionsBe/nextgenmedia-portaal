// Contractarchief: op een certificaat (dat nooit meer verandert) staan enkel de ingestelde naam en voettekst, en Legal
// krijgt een melding één keer. Lukt een lezing niet, dan gebeurt er niets en maakt opnieuw proberen het af.
// Uitvoeren: npx tsx --test tests/contract-archief-lezen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { nepDatabank } from './hulp-databank'

const ID = '11111111-1111-4111-8111-111111111111', HAPERT = 'geen verbinding vrij'
let t: Record<string, any[]>, mails: any[], archief: Map<string, Uint8Array>, admin: any
/** Welke lezing van de instellingen mislukt, en welke lezing van de databank. */
let instellingenStuk = 0, stuk: (tabel: string, kolommen: string) => boolean = () => false
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === '@/lib/supabase/server') return { createAdminSupabaseClient: () => null }
  if (n === '@/lib/email') return { baseUrl: () => 'https://voorbeeld.test', sendEmail: async (m: any) => { mails.push(m); return { ok: true } } }
  if (n === '@/lib/instellingen/laden') return { leesInstellingen: async (ofFout?: boolean) => {
    const hapert = instellingenStuk > 0 && --instellingenStuk === 0
    if (hapert && ofFout) throw new Error(HAPERT)
    return { organisatie: { handelsnaam: hapert ? 'NextGenMedia' : 'Ingestelde naam' }, documenten: {} }
  } }
  return laad.call(this, n, ...r)
}
const { naOndertekening, hermeldOndertekening } = require('../lib/contract-archief') as typeof import('../lib/contract-archief')

beforeEach(async () => {
  instellingenStuk = 0; stuk = () => false; mails = []; archief = new Map(); console.error = () => {}
  t = {
    contracts: [{ id: ID, title: 'Social media', status: 'signed', signed_pdf_path: 'signed/a.pdf', signed_at: '2026-12-25T10:00:00Z', client_id: null, bedrijf: 'nextgenmedia' }],
    contract_signatures: [], contract_events: [], contract_archief: [],
  }
  const d = await PDFDocument.create(); d.addPage([595, 842])
  const pdf = await d.save()
  admin = Object.assign(nepDatabank(t, { fout: (tabel, soort, kolommen) => soort === 'select' && stuk(tabel, kolommen) && HAPERT }), {
    rpc: async () => ({ data: 'NGM-CERT-2026-00001', error: null }),
    storage: { createBucket: async () => ({ error: null }), from: (bucket: string) => ({
      upload: async (p: string, b: Uint8Array) => { archief.set(p, new Uint8Array(b)); return { error: null } },
      download: async (p: string) => ({ data: new Blob([(bucket === 'contracts' ? pdf : archief.get(p)!) as unknown as BlobPart]), error: null }),
      createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://voorbeeld.test/${p}` } }),
    }) },
  })
})

test('de instellingen even niet te lezen: geen certificaat met de beginnaam, en het volgende heeft de juiste', async () => {
  for (const welke of [1, 2]) {
    instellingenStuk = welke
    assert.equal((await naOndertekening(admin, ID, 'tekenlink')).fout, HAPERT, `lezing ${welke}`)
    assert.deepEqual([t.contract_archief.length, archief.size, mails.length], [0, 0, 0], `lezing ${welke}`)
  }
  assert.equal((await hermeldOndertekening(admin, ID)).ok, true)
  assert.equal(t.contract_archief[0].dossier.bedrijfsnaam, 'Ingestelde naam')
})

test('niet te lezen of de melding naar Legal al vertrok: dan vertrekt ze geen tweede keer', async () => {
  await naOndertekening(admin, ID, 'tekenlink')
  assert.equal(mails.length, 1)
  stuk = (tabel, kolommen) => tabel === 'contract_events' && kolommen.includes('meta')
  await assert.rejects(hermeldOndertekening(admin, ID), { message: HAPERT })
  assert.equal(mails.length, 1)
  stuk = () => false
  assert.equal((await hermeldOndertekening(admin, ID)).overgeslagen, true)
  assert.equal(mails.length, 1)
})
