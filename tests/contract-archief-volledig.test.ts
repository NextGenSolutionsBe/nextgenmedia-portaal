// Het contractarchief is bewijs dat nooit meer verandert: het is volledig of het komt er niet, en het certificaat dat
// iemand downloadt is altijd dat van het register. Het tekenen zelf mislukt er nooit door. Kwam het archief er niet, dan
// toont het contract de knop om het met de melding naar Legal opnieuw te proberen.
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
  '@/lib/opdrachten-notities': { voegNotitieToe: async () => {} },
  '@/lib/sales/lead-taken-server': { leadTaakOpties: async () => ({ leden: [] }), maakOpdrachtTaak: async () => {}, taakAfvinken: async () => {} },
}
const echt = (Module as any)._load
;(Module as any)._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : echt.call(this, req, ...rest) }
const { archiveerContract, haalCertificaat, naOndertekening, hermeldOndertekening, herstelOndertekeningen } = require('../lib/contract-archief') as typeof import('../lib/contract-archief')
const { naTegentekenen } = require('../lib/contracten/tegenhandtekening-server') as typeof import('../lib/contracten/tegenhandtekening-server')
const { meldingOpnieuwNodig, wijzeVanOndertekenen } = require('../lib/contract-archief-model') as typeof import('../lib/contract-archief-model')

/** Wat de volgende keer één keer mislukt, bv. "select contract_signatures". */
let mislukt: string[] = []
let nummer: () => { data: string | null; error: { message: string } | null }
let linkStuk = false
let t: Record<string, any[]>, archief: Map<string, Uint8Array>, admin: any
const pdf = async (paginas: number) => { const d = await PDFDocument.create(); for (let i = 0; i < paginas; i++) d.addPage([595, 842]); return d.save() }
beforeEach(async () => {
  mislukt = []; linkStuk = false; mails.length = 0; archief = new Map()
  let nr = 0, klok = Date.parse('2026-12-25T10:01:00Z')
  nummer = () => ({ data: `NGM-CERT-2026-${String(++nr).padStart(5, '0')}`, error: null })
  t = {
    contracts: [{ id: ID, title: 'Social media', status: 'signed', signed_pdf_path: 'signed/a.pdf', signer_name: 'Jan Voorbeeld', signed_at: '2026-12-25T10:00:00Z', client_id: 'k1', bedrijf: 'nextgensolutions' }],
    clients: [{ id: 'k1', company_name: 'Voorbeeld bv', contact_name: null }],
    bedrijven: [{ slug: 'nextgensolutions', handelsnaam: 'NextGenSolutions' }],
    contract_signatures: [{ contract_id: ID, signer_name: 'Jan Voorbeeld', signed_at: '2026-12-25T10:00:00Z', ip_address: '192.0.2.1', user_agent: 'Voorbeeldbrowser', voorwaarden_akkoord_op: '2026-12-25T10:00:00Z', akkoord_details: { voorwaarden: { versie: '1' } } }],
    contract_events: [{ contract_id: ID, event_type: 'signed', created_at: '2026-12-25T10:00:00Z' }],
    contract_archief: [],
  }
  const getekend = new Map([['signed/a.pdf', await pdf(1)], ['tegengetekend/a.pdf', await pdf(2)]])
  const uitRegister = (s: string) => { const i = mislukt.indexOf(s); if (i >= 0) mislukt.splice(i, 1); return i >= 0 && 'upstream request timeout' }
  // Het tijdstip van een gebeurtenis komt van de databank.
  const ervoor = (tabel: string, soort: string, r: any) => { if (tabel === 'contract_events' && soort === 'insert') r.created_at = new Date(klok += 1000).toISOString() }
  admin = Object.assign(nepDatabank(t, { ervoor, fout: (tabel, soort) => uitRegister(`${soort} ${tabel}`), uniek: { contract_archief: (r) => `${r.contract_id} ${r.versie}` } }), {
    rpc: async () => nummer(),
    storage: {
      createBucket: async () => ({ error: null }),
      from: (bucket: string) => ({
        upload: async (p: string, b: Uint8Array, o: { upsert?: boolean }) => {
          await new Promise((klaar) => setTimeout(klaar, 1))
          if (!o.upsert && archief.has(p)) return { error: { message: 'The resource already exists' } }
          archief.set(p, new Uint8Array(b)); return { error: null }
        },
        download: async (p: string) => { const b = (bucket === 'contracts' ? getekend : archief).get(p); return b ? { data: new Blob([b as unknown as BlobPart]), error: null } : { data: null, error: { message: 'not found' } } },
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
/** Wat er is: archiefversies, mails naar Legal, en of het contract de knop toont om de melding opnieuw te versturen. */
const stand = () => [t.contract_archief.length, mails.length, meldingOpnieuwNodig(t.contract_events, t.contract_archief.length > 0)]

test('één mislukte lezing na het tekenen: geen half archief, en het volgende is volledig', async () => {
  for (const tabel of ['contract_signatures', 'contract_events', 'clients', 'bedrijven', 'contract_archief']) {
    mislukt = [`select ${tabel}`]
    // Zoals na het tekenen: het antwoord aan de klant loopt gewoon door.
    assert.ok((await naOndertekening(admin, ID, 'tekenlink')).fout, tabel)
    assert.deepEqual([t.contract_archief.length, archief.size, mails.length], [0, 0, 0], tabel)
  }
  const { dossier: d } = await klopt()
  assert.deepEqual([d.ipAdres, d.userAgent, d.akkoordVoorwaardenOp, d.voorwaardenVersie, d.gebeurtenissen[0].event_type, d.klantNaam], ['192.0.2.1', 'Voorbeeldbrowser', '2026-12-25T10:00:00Z', '1', 'signed', 'Voorbeeld bv'])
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
  assert.equal(t.contract_events.filter((e) => e.event_type === 'melding_mislukt').length, 1, 'één regel in de tijdlijn')
  linkStuk = false
  assert.equal((await hermeldOndertekening(admin, ID)).ok, true)
  assert.deepEqual(mails.map((m) => m.attachments.length), [2])
  assert.equal((await hermeldOndertekening(admin, ID)).overgeslagen, true)
})

test('na de handtekening van de klant kwam er geen archief: het contract toont de knop tot Legal de melding kreeg', async () => {
  mislukt = ['select contract_signatures']
  await naOndertekening(admin, ID, 'tekenlink')
  assert.deepEqual(stand(), [0, 0, true])
  // Opent iemand intussen het certificaat, dan is er een archief maar nog geen melding.
  await haalCertificaat(admin, ID)
  assert.deepEqual(stand(), [1, 0, true])
  assert.equal((await hermeldOndertekening(admin, ID)).ok, true)
  assert.deepEqual(stand(), [1, 1, false])
  assert.match(mails[0].text, /Wijze: +Digitale ondertekening via de tekenlink/)
})

/** Wij tekenen ook; wat daarna op de achtergrond gebeurt, kan een keer mislukken. */
async function tekenWij(misluktDan: string[] = []) {
  Object.assign(t.contracts[0], { signed_pdf_path: 'tegengetekend/a.pdf', klant_getekend_pdf_path: 'signed/a.pdf', tegengetekend_op: '2026-12-26T09:00:00Z', tegengetekend_door: 'Bram Voorbeeld' })
  mislukt = misluktDan
  await naTegentekenen(admin, ID, { userId: 'bram', email: null, naam: 'Bram Voorbeeld' })
}
/** Eerst de klant, en Legal weet het; dan wij. */
async function tekenOok(misluktDan: string[] = []) {
  await naOndertekening(admin, ID, 'tekenlink')
  assert.deepEqual(stand(), [1, 1, false])
  await tekenWij(misluktDan)
}
/** Legal kreeg de versie met beide handtekeningen, met de twee documenten. */
function legalHeeftBeide() {
  assert.deepEqual(stand(), [2, 2, false])
  assert.match(mails[1].subject, /beide partijen/)
  assert.equal(mails[1].attachments.length, 2)
}

test('wij tekenen ook: Legal krijgt vanzelf de versie met beide handtekeningen', async () => {
  await tekenOok()
  legalHeeftBeide()
  assert.ok(!t.contract_events.some((e) => e.event_type === 'melding_mislukt'))
})

for (const [met, doe] of [['de knop', () => hermeldOndertekening(admin, ID)], ['onze handtekening', () => tekenWij()]] as const) {
  test(`een opgeladen getekend contract waarvan het archief er pas met ${met} komt: er staat op dat het opgeladen werd`, async () => {
    t.contract_signatures = []
    t.contracts[0].pdf_path = 'signed/a.pdf'
    mislukt = ['select contract_events']
    await naOndertekening(admin, ID, 'upload_getekend')
    assert.deepEqual(stand(), [0, 0, true])
    await doe()
    assert.deepEqual(stand(), [1, 1, false])
    assert.match(mails[0].text, /Wijze: +Opgeladen getekend document/)
  })
}

test('via de tekenlink getekend: dat blijft op het certificaat staan, ook zonder de handtekeningrij of zonder eigen getekende pdf', async () => {
  const handtekeningen = t.contract_signatures
  const zonderRij = () => { t.contract_signatures = []; t.contracts[0].pdf_path = 'k/a.pdf' }
  const zonderPdf = () => { t.contract_signatures = handtekeningen; Object.assign(t.contracts[0], { pdf_path: 'signed/a.pdf', signed_pdf_path: null }) }
  for (const zet of [zonderRij, zonderPdf]) {
    t.contract_archief = []; zet()
    const { dossier } = await archiveerContract(admin, ID, 'handmatig')
    assert.equal(wijzeVanOndertekenen(dossier.bron), 'Digitale ondertekening via de tekenlink in de app')
  }
})

for (const tabel of ['contracts', 'contract_archief', 'contract_signatures', 'contract_events', 'clients', 'bedrijven']) {
  test(`wij tekenen ook en ${tabel} is dan even niet te lezen: de knop bezorgt Legal beide handtekeningen`, async () => {
    await tekenOok([`select ${tabel}`])
    assert.deepEqual(stand(), [1, 1, true])
    assert.equal((await hermeldOndertekening(admin, ID)).ok, true)
    legalHeeftBeide()
  })
}

test('vangnet: kwam het archief of de mail er bij het tekenen niet, dan uur na uur opnieuw tot het er is, en nooit twee keer', async () => {
  const geleden = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
  Object.assign(t.contracts[0], { signed_at: geleden(5), created_at: geleden(60 * 24 * 30) })
  const gebeurtenissen = () => t.contract_events.filter((e) => e.event_type === 'melding_mislukt').length
  // Net getekend: dan kan het tekenen zelf nog bezig zijn.
  assert.deepEqual(await herstelOndertekeningen(admin), { opnieuw: 0, gelukt: 0 })
  t.contracts[0].signed_at = geleden(60)
  mislukt = ['select contract_signatures']
  assert.deepEqual(await herstelOndertekeningen(admin), { opnieuw: 1, gelukt: 0 })
  assert.deepEqual([...stand(), gebeurtenissen()], [0, 0, true, 1])
  assert.deepEqual(await herstelOndertekeningen(admin), { opnieuw: 1, gelukt: 1 })
  assert.deepEqual(stand(), [1, 1, false])
  assert.match(mails[0].idempotencyKey, /^legal-/)
  // In orde: er gebeurt niets meer. (Het archief krijgt zijn tijdstip van de databank.)
  t.contract_archief[0].gearchiveerd_op = geleden(0)
  assert.deepEqual(await herstelOndertekeningen(admin), { opnieuw: 0, gelukt: 0 })
  assert.deepEqual([t.contract_archief.length, mails.length], [1, 1])
})

test('vangnet: hoogstens vijf keer, enkel de laatste twee dagen, en nooit een contract dat buiten de app getekend werd', async () => {
  const geleden = (u: number) => new Date(Date.now() - u * 3_600_000).toISOString()
  Object.assign(t.contracts[0], { signed_at: geleden(3), created_at: geleden(500) })
  for (let i = 0; i < 5; i++) t.contract_events.push({ contract_id: ID, event_type: 'melding_mislukt', created_at: geleden(1) })
  assert.equal((await herstelOndertekeningen(admin)).opnieuw, 0)
  t.contract_events = []
  for (const anders of [{ signed_at: geleden(60) }, { ondertekening_wijze: 'manueel' }, { status: 'sent' }]) {
    const voor = { ...t.contracts[0] }
    Object.assign(t.contracts[0], anders)
    assert.equal((await herstelOndertekeningen(admin)).opnieuw, 0, JSON.stringify(anders))
    t.contracts[0] = voor
  }
  assert.equal((await herstelOndertekeningen(admin)).gelukt, 1)
})
