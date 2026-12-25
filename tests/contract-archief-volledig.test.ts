// Het contractarchief is bewijs dat nooit meer verandert: het is volledig of het komt er niet, en het certificaat dat
// iemand downloadt is altijd dat van het register. Het tekenen zelf mislukt er nooit door.
// Uitvoeren: npx tsx --test tests/contract-archief-volledig.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import Module from 'node:module'
import { PDFDocument } from 'pdf-lib'
import { nepDatabank } from './hulp-databank'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const ID = '11111111-1111-4111-8111-111111111111'
const mails: any[] = []
const nep: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': { createAdminSupabaseClient: () => null },
  '@/lib/instellingen/laden': { leesInstellingen: async () => null },
  '@/lib/email': { baseUrl: () => 'https://voorbeeld.test', sendEmail: async (m: any) => { mails.push(m); return { ok: true } } },
}
const echt = (Module as any)._load
;(Module as any)._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : echt.call(this, req, ...rest) }
const { archiveerContract, haalCertificaat, naOndertekening, hermeldOndertekening } = require('../lib/contract-archief') as typeof import('../lib/contract-archief')

/** Wat de volgende keer één keer mislukt, bv. "select contract_signatures". */
let mislukt: string[] = []
let nummer: () => { data: string | null; error: { message: string } | null }
let linkStuk = false
let t: Record<string, any[]>, archief: Map<string, Uint8Array>, admin: any
beforeEach(async () => {
  mislukt = []; linkStuk = false; mails.length = 0; archief = new Map()
  let nr = 0
  nummer = () => ({ data: `NGM-CERT-2026-${String(++nr).padStart(5, '0')}`, error: null })
  t = {
    contracts: [{ id: ID, title: 'Social media', status: 'signed', signed_pdf_path: 'signed/a.pdf', signer_name: 'Jan Voorbeeld', signed_at: '2026-12-25T10:00:00Z', client_id: 'k1', bedrijf: 'nextgensolutions' }],
    clients: [{ id: 'k1', company_name: 'Voorbeeld bv', contact_name: null }],
    bedrijven: [{ slug: 'nextgensolutions', handelsnaam: 'NextGenSolutions' }],
    contract_signatures: [{ contract_id: ID, signer_name: 'Jan Voorbeeld', signed_at: '2026-12-25T10:00:00Z', ip_address: '192.0.2.1', user_agent: 'Voorbeeldbrowser', voorwaarden_akkoord_op: '2026-12-25T10:00:00Z', akkoord_details: { voorwaarden: { versie: '1' } } }],
    contract_events: [{ contract_id: ID, event_type: 'signed', created_at: '2026-12-25T10:00:00Z' }],
    contract_archief: [],
  }
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842])
  const contract = await pdf.save()
  const uitRegister = (s: string) => { const i = mislukt.indexOf(s); if (i >= 0) mislukt.splice(i, 1); return i >= 0 && 'upstream request timeout' }
  admin = Object.assign(nepDatabank(t, { fout: (tabel, soort) => uitRegister(`${soort} ${tabel}`), uniek: { contract_archief: (r) => `${r.contract_id} ${r.versie}` } }), {
    rpc: async () => nummer(),
    storage: {
      createBucket: async () => ({ error: null }),
      from: (bucket: string) => ({
        upload: async (p: string, b: Uint8Array, o: { upsert?: boolean }) => {
          await new Promise((klaar) => setTimeout(klaar, 1))
          if (!o.upsert && archief.has(p)) return { error: { message: 'The resource already exists' } }
          archief.set(p, new Uint8Array(b)); return { error: null }
        },
        download: async (p: string) => { const b = bucket === 'contracts' ? contract : archief.get(p); return b ? { data: new Blob([b as unknown as BlobPart]), error: null } : { data: null, error: { message: 'not found' } } },
        createSignedUrl: async (p: string) => ({ data: linkStuk ? null : { signedUrl: `https://voorbeeld.test/${p}` } }),
      }),
    },
  })
})
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
/** Het gedownloade certificaat hoort bij de ene rij van het register: nummer en vingerafdruk. */
async function klopt() {
  const { bytes, archief: a } = await haalCertificaat(admin, ID)
  assert.equal(t.contract_archief.length, 1)
  const rij = t.contract_archief[0]
  assert.deepEqual([a.certificaatNr, sha(bytes)], [rij.certificaat_nr, rij.sha256_certificaat])
  assert.equal((await PDFDocument.load(bytes)).getTitle(), `Ondertekeningscertificaat ${rij.certificaat_nr}`)
  return rij
}

test('één mislukte lezing na het tekenen: geen half archief, en het volgende is volledig', async () => {
  for (const tabel of ['contract_signatures', 'contract_events', 'clients', 'bedrijven', 'contract_archief']) {
    mislukt = [`select ${tabel}`]
    // Zoals na het tekenen: het antwoord aan de klant loopt gewoon door.
    assert.ok((await naOndertekening(admin, ID, 'tekenlink')).fout, tabel)
    assert.deepEqual([t.contract_archief.length, archief.size, mails.length], [0, 0, 0], tabel)
  }
  const { dossier: d } = await klopt()
  assert.deepEqual([d.ipAdres, d.userAgent, d.akkoordVoorwaardenOp, d.voorwaardenVersie, d.gebeurtenissen.length, d.klantNaam], ['192.0.2.1', 'Voorbeeldbrowser', '2026-12-25T10:00:00Z', '1', 1, 'Voorbeeld bv'])
  assert.match(d.bedrijfsnaam, /NextGenSolutions/)
})

test('het register schrijven mislukte één keer: het certificaat van de volgende poging klopt met het register', async () => {
  mislukt = ['insert contract_archief']
  await assert.rejects(archiveerContract(admin, ID, 'tekenlink'))
  await klopt()
})

test('ook als er geen nummer uit de databank komt', async () => {
  nummer = () => ({ data: null, error: { message: 'even niet' } })
  mislukt = ['insert contract_archief']
  await assert.rejects(archiveerContract(admin, ID, 'tekenlink'))
  t.clients[0].company_name = 'Verbeterde naam bv'   // het tweede certificaat is niet meer hetzelfde bestand
  assert.equal((await klopt()).dossier.klantNaam, 'Verbeterde naam bv')
})

test('twee pogingen tegelijk: één archief, en allebei krijgen ze dat', async () => {
  const uit = await Promise.all([archiveerContract(admin, ID, 'tekenlink'), archiveerContract(admin, ID, 'handmatig')])
  assert.deepEqual(uit.map((r) => r.certificaatNr), [t.contract_archief[0].certificaat_nr, t.contract_archief[0].certificaat_nr])
  await klopt()
})

test('een archief van vroeger blijft staan waar het staat', async () => {
  await archiveerContract(admin, ID, 'tekenlink')
  const rij = t.contract_archief[0]
  for (const k of ['contract', 'certificaat', 'dossier'] as const) {
    const nu = rij[`pad_${k}`], vroeger = `${ID}/v1/${nu.split('/').pop()}`, bestand = archief.get(nu)!
    archief.delete(nu); archief.set(vroeger, bestand)
    rij[`pad_${k}`] = vroeger
  }
  const voor = structuredClone(rij), bestanden = [...archief.keys()]
  await klopt()
  assert.deepEqual([t.contract_archief[0], [...archief.keys()]], [voor, bestanden])
})

test('de melding naar Legal vertrekt enkel met de twee documenten', async () => {
  linkStuk = true
  assert.equal((await naOndertekening(admin, ID, 'tekenlink')).melding?.ok, false)
  assert.equal(mails.length, 0)
  linkStuk = false
  assert.equal((await hermeldOndertekening(admin, ID)).ok, true)
  assert.deepEqual(mails.map((m) => m.attachments.length), [2])
  assert.equal((await hermeldOndertekening(admin, ID)).overgeslagen, true)
})
