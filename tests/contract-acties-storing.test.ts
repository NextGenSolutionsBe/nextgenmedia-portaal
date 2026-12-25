// Acties op een contract terwijl de databank hapert: niets blijft half staan, een getekend contract verandert niet,
// en er vertrekt geen mail (of geen tweede) omdat iets niet gelezen of bewaard kon worden.
// Uitvoeren: npx tsx --test tests/contract-acties-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen } from './hulp-factuurroutes'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'
import { PDFDocument } from 'pdf-lib'

console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const email = ['jan', 'voorbeeld.test'].join('@')
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CID = uuid(1), KLANT = uuid(2), PAD = `opladen/${uuid(9)}.pdf`

let db: ReturnType<typeof nepDatabank>
const opslag = new Map<string, Uint8Array>()
let post: string[] = [], sleutels = new Set<string>(), gearchiveerd: string[] = []
const bakje = () => ({
  download: async (p: string) => (opslag.has(p) ? { data: new Blob([opslag.get(p)! as unknown as BlobPart]), error: null } : { data: null, error: { message: 'weg' } }),
  upload: async (p: string, b: Uint8Array) => { opslag.set(p, new Uint8Array(b)); return { error: null } },
  remove: async (l: string[]) => { l.forEach((p) => opslag.delete(p)); return { error: null } },
  createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://opslag.test/${p}` }, error: null }),
  createSignedUrls: async (l: string[]) => ({ data: l.map((path) => ({ path, signedUrl: path })), error: null }),
})
const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, isActiveStaff: async () => true, requireStaff: async () => ({ id: 'u', email }),
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u', email } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' } }) }) }) }) }),
    insertResilient: (a: any, tabel: string, rij: Rij) => a.from(tabel).insert(rij).select('id').single(),
  },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true, magKlantKoppelen: async () => true, vastVoor: async () => null },
  '@/lib/instellingen/laden': { magIk: async () => ({ userId: 'u', email, isAdmin: true }) },
  '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/contract-archief': { ARCHIEF_BUCKET: 'archief', laatsteArchief: async () => null, naOndertekening: async () => null, archiveerContract: async (_a: unknown, id: string) => { gearchiveerd.push(id); return { versie: 1 } } },
  '@/lib/facturatie/contract-plan-server': { planNaOndertekening: async () => null },
  '@/lib/opdrachten-contracten': { kaartVoorContract: async () => null },
  '@/lib/opdrachten-keuze-server': { controleerPipelineKeuze: async () => null },
  '@/lib/contracten/koppeling-server': { controleerKoppeling: async () => null },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async (m: { subject: string; idempotencyKey?: string }) => {
    // Zoals de mailprovider: een sleutel die al vertrok, weigert hij met een andere inhoud (de links naar de pdf's verschillen elke keer).
    if (m.idempotencyKey && sleutels.has(m.idempotencyKey)) return { ok: false, error: 'Same idempotency key used with a different request payload.' }
    sleutels.add(m.idempotencyKey ?? ''); post.push(m.subject)
    return { ok: true, id: 'm' }
  } },
  '@vercel/functions': { waitUntil: () => null },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const vorige = M._load
M._load = function (req, ouder, main) { return req in NEP ? NEP[req] : vorige.call(this, req, ouder, main) }
const route = (pad: string) => require(`../app/api/admin/${pad}/route`) as Record<string, (r: NextRequest, p?: any) => Promise<Response>>
const roep = async (pad: string, methode: string, body?: object | FormData, qs = '') => {
  const r = await route(pad)[methode](new NextRequest(`http://app.test/x${qs}`, { method: methode, ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id: CID }) })
  return { status: r.status, body: await r.json() as any }
}
const contract = (body: object) => roep('contracts/[id]', 'PATCH', body)

/** Eén vraag die mislukt: de hoeveelste keer (vanaf 1), of altijd. */
const mis = (welke: string, keer = 0) => { let n = 0; db.fout = (t, s) => (`${t}.${s}` === welke && (!keer || ++n === keer) ? 'canceling statement due to statement timeout' : undefined) }
const begin = (c: Rij = {}, rest: Record<string, Rij[]> = {}) => {
  db = metKolommen(nepDatabank({
    contracts: [{ id: CID, title: 'Contract', client_id: KLANT, status: 'viewed', pdf_path: 'k/a.pdf', detected_fields: [], created_at: '2026-01-01', ...c }],
    clients: [{ id: KLANT, company_name: 'Bakkerij' }], contract_events: [], contract_signatures: [], invoices: [], ...rest,
  }))
  Object.assign(db, { storage: { from: bakje } })
}
beforeEach(async () => {
  const pdf = await PDFDocument.create(); pdf.addPage([595, 842])
  opslag.clear(); opslag.set(PAD, await pdf.save()); opslag.set('k/a.pdf', await pdf.save())
  post = []; sleutels = new Set(); gearchiveerd = []; begin()
})

test('bestelbonnummer: op het contract én op elke open factuur, of nergens; opnieuw proberen zet ze allemaal juist', async () => {
  const f = (id: number, klant_referentie: string | null, status = 'te_versturen') => ({ id: uuid(id), contract_id: CID, status, klant_referentie })
  begin({ bestelbon_nummer: 'OUD' }, { invoices: [f(11, 'OUD'), f(12, null), f(13, 'EIGEN'), f(14, 'OUD', 'verstuurd')] })
  const stand = () => [db.tabellen.contracts[0].bestelbon_nummer, ...db.tabellen.invoices.map((x) => x.klant_referentie)]
  for (const welke of ['invoices.select', 'invoices.update']) {
    mis(welke)
    assert.equal((await contract({ action: 'bestelbon', bestelbon_nummer: 'NIEUW' })).status, 400, welke)
    assert.deepEqual(stand(), ['OUD', 'OUD', null, 'EIGEN', 'OUD'])
  }
  db.fout = null
  assert.equal((await contract({ action: 'bestelbon', bestelbon_nummer: 'NIEUW' })).status, 200)
  assert.deepEqual(stand(), ['NIEUW', 'NIEUW', 'NIEUW', 'EIGEN', 'OUD'])
})

test('terugzetten en heropenen: enkel naar de status van ervoor, nooit naar een geraden status', async () => {
  const sent_at = '2026-02-01T10:00:00Z'
  for (const [c, event, action] of [
    [{ status: 'signed', ondertekening_wijze: 'manueel', sent_at }, { event_type: 'signed', meta: { wijze: 'manueel', vorige_status: 'viewed' } }, 'manueel_getekend_ongedaan'],
    [{ status: 'cancelled', sent_at }, { event_type: 'cancelled', meta: { vorige_status: 'viewed' } }, 'heropenen'],
  ] as const) {
    begin(c, { contract_events: [{ id: uuid(20), contract_id: CID, created_at: '2026-02-02', ...event }] })
    mis('contract_events.select')
    assert.equal((await contract({ action })).status, 400, action)
    assert.equal(db.tabellen.contracts[0].status, c.status)
    db.fout = null
    assert.equal((await contract({ action })).status, 200)
    assert.equal(db.tabellen.contracts[0].status, 'viewed')
  }
})

test('velden en zones van een getekend contract: is de status niet te lezen, dan verandert er niets', async () => {
  begin({ status: 'signed', sig_page: 3 })
  for (const [pad, body] of [['field-values', { detected_fields: [{ label: 'Plaats', type: 'text', page: 1, x: 1, y: 1 }] }], ['signature-zone', { sig_page: 1 }]] as const) {
    mis('contracts.select')
    assert.equal((await roep(`contracts/[id]/${pad}`, 'PATCH', body)).status, 400, pad)
    db.fout = null
    assert.equal((await roep(`contracts/[id]/${pad}`, 'PATCH', body)).status, 409, pad)
    assert.deepEqual([db.tabellen.contracts[0].detected_fields, db.tabellen.contracts[0].sig_page], [[], 3])
  }
})

test('een contract dat even niet te lezen is, heet nooit "niet gevonden"', async () => {
  begin({ status: 'signed' })
  const zonder = JSON.stringify(db.tabellen.contracts)
  for (const action of ['regenerate_token', 'looptijd_datums', 'gegevens', 'contract_type', 'manueel_getekend', 'bestelbon', 'manueel_getekend_ongedaan', 'send', 'cancel', 'heropenen']) {
    mis('contracts.select')
    const r = await contract({ action, title: 'Nieuw', start_date: '2027-01-01', bestelbon_nummer: 'B-1', contract_type: 'Website' })
    assert.ok(r.status === 400 && !/niet gevonden/i.test(r.body.error ?? ''), `${action}: ${r.status} ${r.body.error}`)
    assert.equal(JSON.stringify(db.tabellen.contracts), zonder, action)
  }
})

test('een contract krijgt een andere klant: de kaart en het project volgen, een bewust andere klant en facturen niet', async () => {
  const [NIEUW, EIND] = [uuid(3), uuid(4)]
  const rest = () => ({
    clients: [{ id: KLANT, company_name: 'Bakkerij' }, { id: NIEUW, company_name: 'Garage' }, { id: EIND, company_name: 'Eindklant' }],
    opdrachten: [{ id: uuid(50), contract_id: CID, client_id: KLANT, klant_vrij: null }, { id: uuid(51), contract_id: uuid(9), client_id: KLANT, klant_vrij: null }],
    uitvoering_kaarten: [{ id: uuid(60), opdracht_id: uuid(50), contract_id: null, client_id: null }, { id: uuid(61), opdracht_id: null, contract_id: CID, client_id: EIND }, { id: uuid(62), opdracht_id: uuid(51), contract_id: null, client_id: KLANT }],
    invoices: [{ id: uuid(70), contract_id: CID, client_id: KLANT, status: 'te_versturen' }],
  })
  const klanten = (t: string) => db.tabellen[t].map((r) => r.client_id)
  begin({}, rest())
  assert.equal((await contract({ action: 'gegevens', client_id: NIEUW })).status, 200)
  assert.deepEqual([db.tabellen.contracts[0].client_id, klanten('opdrachten'), klanten('uitvoering_kaarten'), klanten('invoices')], [NIEUW, [NIEUW, KLANT], [NIEUW, EIND, KLANT], [KLANT]])

  // Volgt de kaart niet, dan zegt de app dat.
  begin({}, rest())
  mis('opdrachten.update')
  const r = await contract({ action: 'gegevens', client_id: NIEUW })
  assert.deepEqual([r.status, /volgde niet/.test(r.body.error)], [500, true])
})

test('pdf vervangen: een telling die mislukt is geen "nog niet getekend"', async () => {
  begin({}, { contract_signatures: [{ id: uuid(30), contract_id: CID }] })
  mis('contract_signatures.select')
  assert.equal((await roep('contracts/[id]/pdf-vervangen', 'POST', { pdf_pad: PAD, velden: 'behouden' })).status, 400)
  assert.equal(db.tabellen.contracts[0].pdf_path, 'k/a.pdf')
})

test('contracttype hernoemen: contracten en lijst samen, en na een storing kan het gewoon opnieuw', async () => {
  begin({ contract_type: 'Sociale zaken' }, { contract_types: [{ id: uuid(40), naam: 'Sociale zaken', actief: true, volgorde: 1 }] })
  const stand = () => [db.tabellen.contracts[0].contract_type, db.tabellen.contract_types[0].naam]
  const hernoem = () => roep('contracts/types', 'PATCH', { van: 'Sociale zaken', naar: 'Social media beheer' })
  for (const [welke, keer] of [['contracts.update', 0], ['contracts.select', 1], ['contracts.select', 2], ['contract_types.select', 0]] as const) {
    mis(welke, keer)
    assert.equal((await hernoem()).status, 400, welke)
    assert.deepEqual(stand(), ['Sociale zaken', 'Sociale zaken'])
  }
  db.fout = null
  assert.equal((await hernoem()).status, 200)
  assert.deepEqual(stand(), ['Social media beheer', 'Social media beheer'])
})

test('contracttype uitschakelen: niet te lezen wie het gebruikt, dan blijft het aan', async () => {
  begin({ contract_type: 'Sociale zaken' }, { contract_types: [{ id: uuid(40), naam: 'Sociale zaken', actief: true, volgorde: 1 }] })
  const uit = () => roep('contracts/types', 'DELETE', undefined, '?naam=Sociale%20zaken')
  mis('contracts.select')
  assert.equal((await uit()).status, 400)
  db.fout = null
  assert.equal((await uit()).status, 409)
  assert.equal(db.tabellen.contract_types[0].actief, true)
})

test('nieuw contract of template: lukt het bewaren van de pdf niet, dan blijft er geen half contract achter', async () => {
  const formulier = (velden: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(velden)) f.set(k, v); return f }
  const template = { id: uuid(50), name: 'Sjabloon', pdf_path: 'k/a.pdf' }
  begin({}, { contracts: [], contract_templates: [template] })
  const nieuw = () => roep('contracts', 'POST', formulier({ title: 'Nieuw', pdf_pad: PAD, bedrijf: 'nextgenmedia' }))
  const uitTemplate = () => roep('contracts/from-template', 'POST', { template_id: template.id, bedrijf: 'nextgenmedia' })
  mis('contracts.update')
  for (const maak of [nieuw, uitTemplate]) {
    const r = await maak()
    assert.equal(r.status, 400)
    assert.match(r.body.error, /niets aangemaakt/)
    assert.equal(db.tabellen.contracts.length, 0)
  }
  mis('contract_templates.update')
  assert.match((await roep('contract-templates', 'POST', formulier({ name: 'Extra', pdf_pad: PAD }))).body.error, /niets aangemaakt/)
  assert.deepEqual(db.tabellen.contract_templates, [template])
  // De opgeladen pdf staat er nog: opnieuw op Aanmaken werkt.
  db.fout = null
  for (const maak of [uitTemplate, nieuw]) assert.equal((await maak()).status, 200)
  assert.deepEqual(db.tabellen.contracts.map((c) => c.pdf_path), db.tabellen.contracts.map((c) => `algemeen/${c.id}.pdf`))
})

test('archief: een lijst die niet gelezen kon worden, is geen leeg archief', async () => {
  begin({ status: 'signed', signed_at: '2026-01-02' }, { contract_archief: [{ contract_id: CID, versie: 1, gearchiveerd_op: '2026-01-03', pad_contract: 'a', pad_certificaat: 'b', pad_dossier: 'c' }] })
  mis('contract_archief.select')
  assert.equal((await roep('contracts/archief', 'POST', { action: 'inhalen' })).status, 400)
  assert.deepEqual(gearchiveerd, [])
  for (const roepOp of [() => roep('contracts/archief', 'GET'), () => roep('contracts/archief', 'POST', { action: 'inhalen' })]) {
    mis('contracts.select')
    assert.equal((await roepOp()).status, 400)
    db.fout = null
    assert.equal((await roepOp()).status, 200)
  }
})

test('archiefmail: niet te lezen of ze al vertrok = niets sturen, en niet te noteren = stoppen en later noteren zonder tweede mail', async () => {
  const ronde = () => roep('contracts/legal-verzending', 'POST', { action: 'verstuur', ontvanger: email })
  const twee = () => { begin({ status: 'signed' }, { contract_legal_verzending: [] }); db.tabellen.contracts.push({ ...db.tabellen.contracts[0], id: uuid(60), title: 'Tweede', created_at: '2026-01-02' }) }
  const klaar = async () => { db.fout = null; return [(await ronde()).body.nogTeDoen, post.length, ...db.tabellen.contract_legal_verzending.map((v) => v.status)] }
  twee()
  mis('clients.select')
  assert.equal((await ronde()).status, 400)
  mis('contract_legal_verzending.select', 2)
  await ronde()
  assert.equal(post.length, 1) // enkel de tweede: van de eerste was niet te zien of ze al vertrok
  mis('contract_legal_verzending.update')
  const r = await ronde()
  assert.equal(r.status, 400)
  assert.match(r.body.error, /vertrok, maar kon niet genoteerd worden.*geen tweede mail/)
  assert.equal(post.length, 2)
  assert.deepEqual(await klaar(), [0, 2, 'verstuurd', 'verstuurd'])
  // Hetzelfde als de allereerste poging van een contract niet genoteerd raakt.
  twee(); post = []; sleutels = new Set()
  mis('contract_legal_verzending.insert')
  assert.equal((await ronde()).status, 400)
  assert.equal(post.length, 1)
  assert.deepEqual(await klaar(), [0, 2, 'verstuurd', 'verstuurd'])
})

test('tekent de klant op hetzelfde moment, dan overschrijft annuleren, op getekend zetten of heropenen dat nooit', async () => {
  for (const [c, body] of [
    [{ status: 'viewed' }, { action: 'cancel' }],
    [{ status: 'viewed' }, { action: 'niet_geaccepteerd' }],
    [{ status: 'viewed' }, { action: 'manueel_getekend', datum: '2026-02-01', via: 'mail' }],
    [{ status: 'cancelled' }, { action: 'heropenen' }],
  ] as const) {
    begin(c)
    // Net na de lezing van het contract komt de handtekening van de klant binnen.
    db.voor = (t, s) => { if (t === 'contracts' && s === 'update') { db.voor = null; Object.assign(db.tabellen.contracts[0], { status: 'signed', signed_at: '2026-02-03T09:00:00Z' }) } }
    const r = await contract(body)
    assert.equal(r.status, 409, body.action)
    assert.match(r.body.error, /veranderde net/)
    assert.deepEqual([db.tabellen.contracts[0].status, db.tabellen.contracts[0].signed_at, db.tabellen.contracts[0].ondertekening_wijze], ['signed', '2026-02-03T09:00:00Z', undefined])
    // Zonder dat gaat het gewoon door.
    begin(c)
    assert.equal((await contract(body)).status, 200, body.action)
  }
})
