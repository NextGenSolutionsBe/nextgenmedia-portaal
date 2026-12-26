/**
 * Klanten, Facturen, Financiën, Offertes, Aankopen, Materiaal en Contracten: een venster dat al openstond terwijl een
 * collega hetzelfde aanpaste. Het venster stuurt enkel wat je zelf veranderde, instellingen komen op wat er nu bewaard
 * staat, en waar samenvoegen geen zin heeft weigert de server. De echte schermen tegen de echte routes.
 * Draaien: npx tsx --test tests/oud-venster-klantgeld.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import * as React from 'react'
import { NextRequest } from 'next/server'
import { MODULE_ACTIONS, PORTAL_MODULES } from '../lib/portal-permissions'

const h = React.createElement
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const adres = (wie: string) => [wie, 'voorbeeld.test'].join('@')
const AANGEPAST = 'Dit werd intussen aangepast. Herlaad de pagina.'
const ik = { id: id(99), userId: id(99), email: null, naam: 'Team' }
let db: ReturnType<typeof nepDatabank>
/** Wat er in het logboek kwam, hoeveel logins er afgemeld werden, en de onderdelen die de test zelf bedient. */
const logboek: string[] = [], deel: Record<string, any> = {}
let afgemeld = 0
console.error = () => {} // De poging die moet mislukken, komt anders in de uitvoer.

const altijd = async () => true, vangOp = (naam: string) => (p: any) => { deel[naam] = p; return null }
const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, requireAdmin: async () => ik, requireStaff: async () => ik, isActiveStaff: altijd, getSessionUser: async () => ik, getUserRole: async () => 'admin',
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: ik } }) }, from: (t: string) => db.from(t) }),
  },
  '@/lib/instellingen/laden': { magIk: async () => ik, leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 } }) },
  '@/lib/bedrijven/afscherming-server': { magKlantZien: altijd, magRijZien: altijd, magKaartZien: altijd, magKlantKoppelen: altijd, vastVoor: async () => null, vanVast: () => true },
  '@/lib/audit': { logAudit: async (a: { summary?: string }) => { logboek.push(a.summary ?? '') }, requestMeta: () => ({}) },
  '@/lib/contract-audit': { logContractEvent: async () => {} },
  '@/lib/account-server': { leesProfiel: async () => null },
  '@/lib/twofa/server': { uitloggenNaNieuwAdres: async () => { afgemeld++ } },
  '@/lib/klanten/logins-opruimen': {},
  '@/lib/facturatie/factuur-taken-server': { metFactuurTaken: (f: unknown) => f },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: string[], f: unknown) => f },
  '@/lib/aankopen/goedkeuring-server': { aankoopRegels: async () => ({}), nodigGoedkeuring: () => true },
  '@/lib/aankopen/bewijs': {},
}
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in NEP ? NEP[req] : vorige.call(this, req, ...rest) }
Object.assign(nep, { '@/components/admin/klant-project-kiezer': { KlantProjectKiezer: vangOp('koppeling') }, './field-overlay-editor': { FieldOverlayEditor: vangOp('pdf') } })
Object.assign((nep.sonner as any).toast, { info: (t: string) => meldingen.push(t), warning: (t: string) => meldingen.push(t) })
const luister = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, {
  window: { ...luister, innerWidth: 1200, innerHeight: 900, location: { origin: 'http://app.test' } }, document: luister,
  // Een menu opent op de plaats van zijn knop: die heeft het nagebootste scherm niet.
  React: { ...React, createElement: (type: any, p: any, ...k: any[]) => { if (type === 'button' && p?.ref) p.ref.current = { getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 0 }) }; return (React.createElement as any)(type, p, ...k) } },
})

/** De schermen praten met de echte routes; `lees` geeft wat een scherm bij het openen ophaalt. */
let lees: (url: string) => unknown = () => ({})
const vraagRoute = async (url: string, methode: string, body?: unknown) => {
  const [eerste, tweede] = url.match(/[0-9a-f-]{36}/g) ?? [], params = { id: eerste, userId: tweede }
  const pad = url.split('?')[0].replace(/[0-9a-f-]{36}/g, (x) => (x === eerste ? '[id]' : '[userId]'))
  const r: Response = await require(`../app${pad}/route`)[methode](new NextRequest(`http://app.test${url}`, { method: methode, body: JSON.stringify(body) }), { params: Object.assign(Promise.resolve(params), params) })
  return { status: r.status, ...(await r.json()) } as Rij
}
let methode = 'GET'
const haal = globalThis.fetch
globalThis.fetch = ((url: string, init?: RequestInit) => { methode = init?.method ?? 'GET'; return haal(url, init) }) as typeof fetch
server.antwoord = async ({ url, body }) => {
  if (!body) return lees(url)
  const r = await vraagRoute(url, methode, body)
  return r.status === 200 ? r : new Error(r.error)
}
/** Wat de schermen lieten bewaren, zonder wat ze enkel ophaalden. */
const verstuurd = () => vragen.filter((v) => v.body).map((v) => v.body)
beforeEach(() => { meldingen.length = vragen.length = logboek.length = afgemeld = 0; lees = () => ({}) })

test('gebruiker van een klant: enkel de naam gaat mee, en een vinkje komt op de rechten die er nu staan', async () => {
  const { ClientUsers } = require('../app/admin/clients/[id]/client-users') as typeof import('../app/admin/clients/[id]/client-users')
  const u: Rij = { id: id(2), client_id: id(1), auth_user_id: id(3), name: 'Jan', email: adres('jan'), phone: null, role_label: 'Marketing', active: true, permissions: { contracts: { view: true } } }
  db = Object.assign(nepDatabank({ client_users: [u] }), { auth: { admin: { updateUserById: async () => ({ error: null }) } } })
  lees = () => ({ users: [structuredClone(u)] })
  const venster = async () => { const s = await open(h(ClientUsers, { clientId: id(1), clientName: 'Bakkerij Voorbeeld' })); await s.klik('Bewerk'); return s }
  const vink = async (s: Awaited<ReturnType<typeof venster>>, recht: string) => {
    const i = PORTAL_MODULES.flatMap((m) => MODULE_ACTIONS[m].map((a) => `${m}.${a}`)).indexOf(recht)
    s.velden().filter((v) => v.type === 'input' && v.props.type === 'checkbox')[i].props.onChange()
    await s.rust()
  }
  let s = await venster()
  // Intussen verbetert een collega het adres (de login) en mag deze gebruiker ook tekenen.
  Object.assign(u, { email: adres('jan.voorbeeld'), permissions: { contracts: { view: true, sign: true } } })
  await s.typ('Naam', 'Jan Voorbeeld'); await s.klik('Opslaan')
  assert.deepEqual([u.name, u.email, u.permissions, afgemeld, logboek], ['Jan Voorbeeld', adres('jan.voorbeeld'), { contracts: { view: true, sign: true } }, 0, ['Subaccount bijgewerkt']])

  s = await venster()
  u.permissions = { contracts: { view: true, download: true } }
  await vink(s, 'blogs.edit'); await s.klik('Opslaan')
  assert.deepEqual([u.permissions.contracts, u.permissions.blogs], [{ view: true, download: true }, { edit: true }])
})

test('kost: een stopgezet abonnement blijft gestopt, zonder wijziging vertrekt er niets, en nieuw stuurt alles', async () => {
  const { CostDialog } = require('../app/admin/revenue/cost-form') as typeof import('../app/admin/revenue/cost-form')
  const kost: Rij = { id: id(5), name: 'Adobe', category: 'Software', type: 'recurring', amount_excl: 60, vat_pct: 21, cost_date: null, start_date: '2026-10-01', end_date: null, billing_frequency: 'monthly', notes: null, client_id: null, opdracht_id: null }
  db = nepDatabank({ cost_entries: [kost] })
  const toen = structuredClone(kost)
  let dicht = 0
  const venster = (cost?: Rij) => open(h(CostDialog, { cost: cost as never, onClose: () => { dicht++ } }))
  // Een collega zet het abonnement intussen stop en verbetert het bedrag.
  Object.assign(kost, { end_date: '2026-12-31', amount_excl: 75 })
  let s = await venster(toen)
  await s.typ('Notitie', 'Jaarcontract'); await s.klik('Opslaan')
  assert.deepEqual({ ...kost }, { ...toen, end_date: '2026-12-31', amount_excl: 75, notes: 'Jaarcontract' })

  vragen.length = 0
  s = await venster(toen); await s.klik('Opslaan')
  assert.deepEqual([vragen, dicht], [[], 2])

  // Enkel de start komt mee: ze wordt nagekeken tegenover het einde dat er nu staat. Klant en project gaan samen.
  s = await venster(toen)
  await s.typ('Startdatum', '2027-02-01'); await s.klik('Opslaan')
  assert.match(s.tekst(), /Die datum ligt voor de startdatum/)
  await s.typ('Startdatum', '2026-10-01')
  deel.koppeling.onChange({ client_id: id(1), opdracht_id: null }); await s.rust(); await s.klik('Opslaan')
  assert.deepEqual([kost.start_date, kost.client_id, verstuurd().at(-1)], ['2026-10-01', id(1), { id: kost.id, client_id: id(1), opdracht_id: null }])

  s = await venster()
  await s.typ('Naam', 'Printer'); await s.typ('Bedrag excl. btw', '200'); await s.klik('Toevoegen')
  assert.deepEqual(Object.keys(verstuurd().at(-1)).sort(), ['amount_excl', 'category', 'client_id', 'cost_date', 'name', 'notes', 'opdracht_id', 'type', 'vat_pct'])
})

test('factuur bewerken, in beide vensters: enkel je notitie gaat mee, een andere datum neemt de vervaldatum mee', async () => {
  const { FactuurEditor } = require('../app/admin/invoices/factuur-editor') as typeof import('../app/admin/invoices/factuur-editor')
  const { FacturatieItemWizard } = require('../app/admin/invoices/item-wizard') as typeof import('../app/admin/invoices/item-wizard')
  const F = id(10), regel = { id: id(11), invoice_id: F, volgnr: 1, artikel: 'Beheer', omschrijving: 'Beheer januari', aantal: 1, eenheid: 'maand', prijs_excl: 979, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', opmerking: null }
  const klant = { id: id(1), naam: 'Voorbeeld BV', contact: null, email: null, facturatie_email: null, telefoon: null, btw: null, straat: null, postcode: null, gemeente: null, land: null }
  lees = (url) => (url.endsWith('/keuzes') ? { klanten: [{ id: klant.id, naam: klant.naam, btw: null }], contracten: [], instellingen: { standaard_btw_pct: 21, betalingstermijn_dagen: 30 } }
    : url.endsWith('/artikelen') ? { artikelen: [] } : url.includes('/klant?') ? { klant } : url.endsWith(F) ? vraagRoute(url, 'GET') : {})
  const dicht = { onClose() {}, onSaved() {} }, datumveld = (s: any) => s.velden().find((v: any) => v.type === 'input' && v.props.type === 'date')
  for (const [Venster, stappen] of [[FactuurEditor, 0], [FacturatieItemWizard, 3]] as [any, number][]) {
    db = nepDatabank({
      clients: [{ id: klant.id, company_name: klant.naam }], invoice_lines: [{ ...regel }],
      invoices: [{ id: F, client_id: klant.id, contract_id: null, status: 'te_versturen', description: 'Beheer januari', amount_excl: 979, amount_incl: 1184.59, vat_pct: 21, invoice_date: '2027-01-31', invoice_month: '2027-01', due_date: '2027-03-02', payment_term_days: 30, periode: '2027-01', reference: null, klant_referentie: null, note: null, factuur_type: 'eenmalig', extern_factuurnummer: null, sent_at: null }],
    })
    const factuur = db.tabellen.invoices[0]
    let s = await open(h(Venster, { invoiceId: F, ...dicht }))
    // Intussen zet een collega de bestelbon erop en geeft hij de klant een maand langer.
    Object.assign(factuur, { klant_referentie: 'PO-12', due_date: '2027-03-31' })
    for (let i = 0; i < stappen; i++) await s.klik('Volgende')
    await s.typ('Interne notitie', 'Eerst bellen'); await s.klik('Opslaan')
    assert.deepEqual([factuur.note, factuur.klant_referentie, factuur.due_date, meldingen.filter((m) => m.startsWith('fout'))], ['Eerst bellen', 'PO-12', '2027-03-31', []], Venster.name)
    s = await open(h(Venster, { invoiceId: F, ...dicht }))
    if (stappen) await s.klik('Volgende')
    datumveld(s).props.onChange({ target: { value: '2027-02-28' } }); await s.rust()
    for (let i = 1; i < stappen; i++) await s.klik('Volgende')
    await s.klik('Opslaan')
    assert.deepEqual([factuur.invoice_date, factuur.due_date, factuur.klant_referentie], ['2027-02-28', '2027-03-30', 'PO-12'], Venster.name)
  }
})

test('factuur bewerken: veranderde een collega intussen de datum of de termijn, dan volgt de vervaldatum wat er nu bewaard staat', async () => {
  const { FactuurEditor } = require('../app/admin/invoices/factuur-editor') as typeof import('../app/admin/invoices/factuur-editor')
  const F = id(12)
  lees = (url) => (url.endsWith('/keuzes') ? { klanten: [{ id: id(1), naam: 'Voorbeeld BV', btw: null }], contracten: [] } : url.endsWith(F) ? vraagRoute(url, 'GET') : {})
  const bewaar = async (intussen: Rij, doe: (s: Awaited<ReturnType<typeof open>>, zet: (veld: number, dag: string) => Promise<void>) => Promise<unknown>) => {
    db = nepDatabank({
      clients: [{ id: id(1), company_name: 'Voorbeeld BV' }],
      invoice_lines: [{ id: id(13), invoice_id: F, volgnr: 1, artikel: 'Beheer', omschrijving: 'Beheer januari', aantal: 1, eenheid: 'maand', prijs_excl: 979, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', opmerking: null }],
      invoices: [{ id: F, client_id: id(1), contract_id: null, status: 'te_versturen', description: 'Beheer januari', amount_excl: 979, amount_incl: 1184.59, vat_pct: 21, invoice_date: '2027-01-31', invoice_month: '2027-01', due_date: '2027-03-02', payment_term_days: 30, sent_at: null }],
    })
    const factuur = db.tabellen.invoices[0], s = await open(h(FactuurEditor, { invoiceId: F, onClose() {}, onSaved() {} }))
    Object.assign(factuur, intussen)
    await doe(s, async (veld, dag) => { s.velden().filter((v) => v.type === 'input' && v.props.type === 'date')[veld].props.onChange({ target: { value: dag } }); await s.rust() })
    await s.klik('Opslaan')
    return [factuur.invoice_date, factuur.payment_term_days, factuur.due_date]
  }
  assert.deepEqual(await bewaar({ invoice_date: '2027-02-28', due_date: '2027-03-30' }, (s) => s.typ('Betaaltermijn', '14')), ['2027-02-28', 14, '2027-03-14'])
  assert.deepEqual(await bewaar({ payment_term_days: 14, due_date: '2027-02-14' }, (_s, zet) => zet(0, '2027-02-28')), ['2027-02-28', 14, '2027-03-14'])
  // Een vervaldatum die je zelf kiest, gaat gewoon mee.
  assert.deepEqual(await bewaar({}, async (_s, zet) => { await zet(0, '2027-02-28'); await zet(1, '2027-04-15') }), ['2027-02-28', 30, '2027-04-15'])
})

test('contract stopzetten: de reden van een collega blijft staan, en de dag die de app invult gaat mee zolang er geen stond', async () => {
  const { LooptijdDetail } = require('../app/admin/contracts/looptijd') as typeof import('../app/admin/contracts/looptijd')
  const { dagBrussel } = require('../lib/personeel/tijd') as typeof import('../lib/personeel/tijd')
  const c: Rij = { id: id(20), title: 'Social media', looptijd_status: 'lopend', stop_datum: null, stop_reden: null }
  db = nepDatabank({ contracts: [c] })
  const venster = async () => {
    const s = await open(h(LooptijdDetail, { contractId: c.id, waarde: { ...c } })), knop = (n: number) => s.velden().filter((v) => v.type === 'button').at(n)!.props.onClick({ preventDefault() {}, stopPropagation() {} })
    knop(0); await s.rust() // de status zelf opent het menu
    knop(s.knoppen().lastIndexOf('Stopgezet')); await s.rust()
    return s
  }
  await (await venster()).klik('Stopzetten')
  assert.deepEqual([c.looptijd_status, c.stop_datum, c.stop_reden], ['stopgezet', dagBrussel(new Date()), null])

  const s = await venster()
  c.stop_reden = 'Klant stopt de samenwerking'
  await s.typ('Stopdatum', '2027-01-31'); await s.klik('Stopzetten')
  assert.deepEqual([c.stop_datum, c.stop_reden, meldingen.filter((m) => m.startsWith('fout'))], ['2027-01-31', 'Klant stopt de samenwerking', []])
})

test('contract stopzetten: loopt het intussen weer, dan bewaart een formulier dat nog openstond niets half', async () => {
  const { LooptijdDetail } = require('../app/admin/contracts/looptijd') as typeof import('../app/admin/contracts/looptijd')
  const c: Rij = { id: id(23), title: 'Social media', looptijd_status: 'stopgezet', stop_datum: '2027-01-31', stop_reden: null }
  db = nepDatabank({ contracts: [c] })
  let ververs = () => {}
  const Pagina = () => { const [waarde, zet] = React.useState({ ...c }); ververs = () => zet({ ...c }); return h(LooptijdDetail, { contractId: c.id, waarde }) }
  const s = await open(h(Pagina)), knop = (n: number) => s.velden().filter((v) => v.type === 'button').at(n)!.props.onClick({ preventDefault() {}, stopPropagation() {} })
  knop(0); await s.rust(); knop(s.knoppen().lastIndexOf('Stopgezet')); await s.rust()
  // Een collega laat het contract weer lopen, en de pagina ververst terwijl het formulier openstaat.
  Object.assign(c, { looptijd_status: 'lopend', stop_datum: null }); ververs(); await s.rust()
  await s.typ('Reden', 'Klant stopt'); await s.klik('Stopzetten')
  assert.deepEqual([c.looptijd_status, c.stop_datum, c.stop_reden, meldingen], ['lopend', null, null, [`fout: ${AANGEPAST}`]])
  assert.deepEqual([s.waarde('Stopdatum'), s.waarde('Reden')], ['2027-01-31', 'Klant stopt'])
  // Een tab van vroeger zegt niet wat hij toonde: dan zoals altijd.
  assert.equal((await vraagRoute(`/api/admin/contracts/${c.id}/looptijd`, 'PATCH', { looptijd_status: 'stopgezet', stop_reden: 'Klant stopt' })).status, 200)
})

test('velden en handtekeningen op een contract: enkel de zone die je versleept gaat mee, en velden die intussen veranderden blijven', async () => {
  const { SignatureZoneEditor } = require('../app/admin/contracts/[id]/setup/signature-zone-editor') as typeof import('../app/admin/contracts/[id]/setup/signature-zone-editor')
  const klant = { sig_page: 1, sig_x_pct: 5, sig_y_pct: 25, sig_width: 200, sig_height: 60 }, veld = { label: 'Naam', type: 'text', page_number: 1, x: 10, y: 20, width: 180, height: 22, required: true }
  const c: Rij = { id: id(21), status: 'concept', ...klant, ons_sig_page: null, detected_fields: [veld] }
  db = nepDatabank({ contracts: [c] })
  const s = await open(h(SignatureZoneEditor, { contractId: c.id, pdfUrl: null, initialZone: klant, initialFields: [veld], initialOns: { page: 1, x: 55, y: 25, w: 200, h: 60 } }))
  const bewaar = () => s.klik(s.knoppen().includes('Opgeslagen!') ? 'Opgeslagen!' : 'Alles opslaan')
  const sleep = async (x: number) => { deel.pdf.setZone((z: object) => ({ ...z, sig_x_pct: x })); await s.rust(); await bewaar() }
  // Onze standaardplaats is nog nergens bewaard: ze gaat mee, ook zonder ze te verslepen.
  await bewaar()
  assert.deepEqual([c.ons_sig_page, verstuurd().map((b) => Object.keys(b))], [1, [['ons']]])
  // Een collega zet onze handtekening op de volgende pagina; ik versleep die van de klant, en daarna terug naar waar ze stond.
  c.ons_sig_page = 2
  await sleep(40)
  assert.deepEqual([c.sig_x_pct, c.ons_sig_page], [40, 2])
  await sleep(5)
  assert.deepEqual([c.sig_x_pct, c.ons_sig_page], [5, 2])

  // Zelf twee keer na elkaar bewaren kan gewoon; zette een collega er intussen een veld bij, dan blijft dat en staat wat je typte er nog.
  for (const naam of ['Voornaam', 'Volledige naam']) { await s.typ('Label', naam); await bewaar(); assert.equal(c.detected_fields[0].label, naam) }
  const nieuw = [veld, { ...veld, label: 'Btw-nummer', y: 30 }]
  c.detected_fields = nieuw
  await s.typ('Label', 'Familienaam'); await bewaar()
  assert.deepEqual([c.detected_fields, meldingen.at(-1), s.waarde('Label')], [nieuw, `fout: ${AANGEPAST}`, 'Familienaam'])

  // Contractbibliotheek: ook wie bij het tekenen de velden aanpast, haalt dat veld niet weg.
  const a: Rij = { id: id(22), titel: 'Huur', velden: nieuw, veld_waarden: null }
  db = nepDatabank({ algemene_contracten: [a] })
  const teken = (gezien: object[]) => vraagRoute(`/api/admin/algemene-contracten/${a.id}/tekenen`, 'POST', { handtekening: null, veld_defs: [{ ...veld, x: 40 }], gezien })
  assert.deepEqual([await teken([veld]), db.schrijf], [{ status: 409, error: AANGEPAST }, []])
  assert.notEqual((await teken(nieuw)).error, AANGEPAST)
})

test('velden en handtekeningen: onze standaardplaats vult enkel een lege plaats, en Opgeslagen staat er pas als alles bewaard is', async () => {
  const { SignatureZoneEditor } = require('../app/admin/contracts/[id]/setup/signature-zone-editor') as typeof import('../app/admin/contracts/[id]/setup/signature-zone-editor')
  const klant = { sig_page: 1, sig_x_pct: 5, sig_y_pct: 25, sig_width: 200, sig_height: 60 }, veld = { label: 'Naam', type: 'text', page_number: 1, x: 10, y: 20, width: 180, height: 22, required: true }
  for (const [tabel, map] of [['contracts', 'contracts'], ['contract_templates', 'contract-templates']]) {
    const c: Rij = { id: id(24), status: 'concept', ...klant, ons_sig_page: null, detected_fields: [veld] }
    db = nepDatabank({ [tabel]: [c] })
    let ververs: (o: object) => void = () => {}
    const Pagina = () => { const [o, zet] = React.useState<object>({ initialOns: { page: 1, x: 55, y: 25, w: 200, h: 60 } }); ververs = zet; return h(SignatureZoneEditor, { contractId: c.id, apiBase: `/api/admin/${map}/${c.id}`, pdfUrl: null, initialZone: klant, initialFields: [veld], ...o }) }
    const venster = () => open(h(Pagina))
    const versleep = async (wie: 'setZone' | 'setOns', naar: object) => { deel.pdf[wie]((z: object) => ({ ...z, ...naar })); await s.rust(); await s.klik(s.knoppen().includes('Opgeslagen!') ? 'Opgeslagen!' : 'Alles opslaan') }
    let s = await venster()
    // De app zocht na het opladen nog naar onze plaats en vindt ze pas als dit scherm al openstaat. Is de link van de pdf verlopen, dan ververst de pagina.
    Object.assign(c, { ons_sig_page: 4, ons_sig_x_pct: 10 }); ververs({ initialOns: { page: 4, x: 10, y: 25, w: 200, h: 60 }, onsBewaard: true }); await s.rust()
    await versleep('setZone', { sig_x_pct: 40 })
    assert.deepEqual([c.sig_x_pct, c.ons_sig_page, c.ons_sig_x_pct, s.knoppen().includes('Opgeslagen!')], [40, 4, 10, true], tabel)
    // Versleep je onze plaats zelf, dan geldt dat.
    await versleep('setOns', { x: 60 })
    assert.deepEqual([c.ons_sig_page, c.ons_sig_x_pct], [1, 60], tabel)

    // Een van de twee lukt niet: dan staat er geen Opgeslagen.
    s = await venster(); meldingen.length = 0
    c.detected_fields = [{ ...veld, label: 'Btw-nummer' }]
    await s.typ('Label', 'Voornaam'); await s.klik('Alles opslaan')
    assert.deepEqual([meldingen, s.knoppen().includes('Opgeslagen!')], [[`fout: ${AANGEPAST}`], false], tabel)
  }
})

test('instellingen: enkel wat je zelf veranderde komt op wat er nu bewaard staat, ook als het scherm intussen ververste', async () => {
  const { bewaarPlanning } = require('../lib/financieel/planning/server') as typeof import('../lib/financieel/planning/server')
  const { leesPlan } = require('../lib/financieel/planning/model') as typeof import('../lib/financieel/planning/model')
  const { leesInstellingen } = require('../lib/fiscaal/model') as typeof import('../lib/fiscaal/model')
  const { InstellingenScherm } = require('../app/admin/fiscaal/instellingen') as typeof import('../app/admin/fiscaal/instellingen')
  // Planning: ik zet een loon klaar, een collega veranderde intussen het doel en zette zelf ook een loon klaar.
  const toen = leesPlan({}), mijn = structuredClone(toen), nu = structuredClone(toen)
  mijn.vennoten.bram.lonen.push({ vanaf: '2027-09', netto: 1500 })
  nu.doel_winst_jaar['2027'] = 360000; nu.vennoten.bram.lonen.push({ vanaf: '2027-06', netto: 1200 })
  db = nepDatabank({ app_settings: [{ key: 'financiele_planning', value: nu }] })
  const na = await bewaarPlanning(mijn, toen)
  assert.deepEqual([na.doel_winst_jaar['2027'], na.vennoten.bram.lonen.map((l) => l.vanaf)], [360000, ['2027-01', '2027-06', '2027-09']])

  // Fiscaal: ik typ een boekhouder, intussen komt er een bankrekening bij en ververst het scherm.
  const rij = { key: 'fiscaal', value: leesInstellingen({ bv: { ubo_laatste: '2026-01-10' } }) }
  db = nepDatabank({ app_settings: [rij], fiscale_taken: [] })
  let ververs: (d: unknown) => void = () => {}
  const Pagina = () => { const [d, zet] = React.useState<unknown>({ instellingen: rij.value }); ververs = zet; return h(InstellingenScherm, { data: d as never, onBewaard() {} }) }
  const s = await open(h(Pagina))
  await s.typ('Boekhouder', 'Kantoor Voorbeeld')
  rij.value = structuredClone(rij.value); rij.value.eenmanszaak.bankrekening = 'BE00'
  ververs({ instellingen: rij.value }); await s.rust()
  assert.deepEqual([s.waarde('Boekhouder'), s.waarde('Bankrekening')], ['Kantoor Voorbeeld', 'BE00'])
  // De eerste poging mislukt; intussen wordt de UBO-bevestiging afgevinkt in de agenda. Opnieuw bewaren doet het nog altijd.
  db.fout = (t, soort) => (t === 'app_settings' && soort === 'upsert' ? 'even niet' : undefined)
  await s.klik('Bewaren')
  assert.deepEqual([meldingen, rij.value.eenmanszaak.boekhouder], [['fout: even niet'], ''])
  db.fout = null; rij.value = structuredClone(rij.value); rij.value.bv.ubo_laatste = '2026-12-20'
  await s.klik('Bewaren')
  assert.deepEqual([rij.value.eenmanszaak.boekhouder, rij.value.eenmanszaak.bankrekening, rij.value.bv.ubo_laatste], ['Kantoor Voorbeeld', 'BE00', '2026-12-20'])
})

test('een concept-offerte die een collega intussen aanpaste, wordt niet overschreven', async () => {
  const { wijzigOpgemaakteOfferte } = require('../lib/offertes-opmaak-server') as typeof import('../lib/offertes-opmaak-server')
  const toen = '2026-12-20T10:00:00.123456+00:00', o: Rij = { id: id(30), bron: 'opgemaakt', status: 'concept', client_id: id(1), titel: 'Website', updated_at: toen }
  db = nepDatabank({ offertes: [o], clients: [{ id: id(1), company_name: 'Voorbeeld BV' }] })
  const bewaar = (versie: string) => wijzigOpgemaakteOfferte(db as never, o.id, { versie, inhoud: null })
  o.updated_at = '2026-12-20T11:30:00.654321+00:00'
  await assert.rejects(bewaar(toen), { message: AANGEPAST, status: 409 })
  // Met de versie van nu gaat hij gewoon verder met nakijken en bewaren.
  await assert.rejects(bewaar(o.updated_at), { message: 'Wie is verantwoordelijk voor deze offerte?' })
  assert.deepEqual(db.schrijf, [])
})

test('offertesjabloon: ververst de lijst terwijl je formulier openstaat, dan blijft de nieuwe naam van een collega', async () => {
  const { OffertesClient } = require('../app/admin/offertes/offertes-client') as typeof import('../app/admin/offertes/offertes-client')
  const sjabloon = (n: number, naam: string): Rij => ({ id: id(n), naam, merk: 'nextgenmedia', dienst: null, beschrijving: null, pdf_pad: `sjablonen/${id(n)}/a.pdf`, pdf_naam: 'a.pdf', actief: true, volgorde: n, updated_at: '2026-12-01T10:00:00Z' })
  const reel = sjabloon(31, 'Offerte reel'), website = sjabloon(32, 'Offerte website')
  db = nepDatabank({ offerte_sjablonen: [reel, website] })
  lees = (url) => vraagRoute(url, 'GET')
  const s = await open(h(OffertesClient, { tabStart: 'sjablonen', focus: null }))
  await s.klik('Wijzigen of pdf vervangen')
  // Een collega hernoemt het sjabloon; ik zet eerst nog een ander uit, dus de lijst laadt opnieuw.
  reel.naam = 'Offerte reel 2027'
  await s.klik('Uitzetten')
  await s.typ('Dienst', 'Video'); await s.klik('Bewaren')
  assert.deepEqual([website.actief, reel.naam, reel.dienst, reel.actief], [false, 'Offerte reel 2027', 'Video', true])
})

test('aankoop, materiaal en een map: enkel wat je veranderde gaat mee, de rest blijft zoals het nu bewaard staat', async () => {
  const { PurchaseForm } = require('../app/admin/purchases/purchase-form') as typeof import('../app/admin/purchases/purchase-form')
  const { ItemFormulier } = require('../app/admin/materiaal/dialogen') as typeof import('../app/admin/materiaal/dialogen')
  const p: Rij = { id: id(40), reference: 'AA-1', version: 1, status: 'pending', title: 'Laptop', description: null, amount_excl: 900, vat_pct: 21, supplier: null, category: 'Hardware', entry_date: '2026-12-01', bestel_link: null }
  const cat = { id: id(42), naam: 'Camera' }, item: Rij = { id: id(41), naam: 'Camera A', categorie_id: cat.id, merk: 'Sony', serienummer: null, aankoopwaarde: 1200, inhoud: ['batterij'], kenmerken: null }
  const map: Rij = { id: id(43), naam: 'Contracten', parent_id: null }, boven: Rij = { id: id(44), naam: 'Verzekeringen', parent_id: null }
  db = nepDatabank({ purchases: [p], materiaal_items: [item], algemene_contract_mappen: [map, boven], algemene_contracten: [] })
  let s = await open(h(PurchaseForm as any, { purchase: { ...p } }))
  // Een collega wist intussen het juiste bedrag en de leverancier.
  Object.assign(p, { amount_excl: 1450, supplier: 'Coolblue' })
  await s.typ('Omschrijving', 'Voor de montage'); await s.klik('Wijzigingen bekijken'); await s.klik('Wijzigingen opslaan')
  assert.deepEqual([p.description, p.amount_excl, p.supplier], ['Voor de montage', 1450, 'Coolblue'])

  const doe = async (actie: string, velden?: object) => { const r = await vraagRoute('/api/admin/materiaal', 'POST', { actie, ...velden }); assert.equal(r.status, 200, r.error); return r }
  s = await open(h(ItemFormulier, { data: { categorieen: [cat], kan: { beheren: true } } as never, item: { ...item } as never, doe: doe as never, onSluit() {} }))
  Object.assign(item, { serienummer: 'SN-1', inhoud: ['batterij', 'lader'] })
  await s.typ('Merk', 'Canon'); await s.klik('Opslaan')
  assert.deepEqual([item.merk, item.serienummer, item.inhoud, item.aankoopwaarde], ['Canon', 'SN-1', ['batterij', 'lader'], 1200])

  // Een map verslepen: de nieuwe naam die een collega intussen gaf, blijft.
  map.naam = 'Polissen'
  await vraagRoute('/api/admin/algemene-contracten/mappen', 'POST', { actie: 'hernoem', id: map.id, parent_id: boven.id })
  assert.deepEqual([map.naam, map.parent_id], ['Polissen', boven.id])
})

test('betaling van een partner: een opmerking erbij laat het bedrag en de datum van een collega staan', async () => {
  const { PartnerPayments } = require('../app/admin/partners/[id]/partner-payments') as typeof import('../app/admin/partners/[id]/partner-payments')
  const p: Rij = { id: id(51), freelancer_id: id(50), direction: 'we_pay_partner', amount: 500, paid_on: '2026-12-01', note: null, status: 'approved', created_by_role: 'admin', created_at: '2026-12-01T10:00:00Z' }
  db = nepDatabank({ partner_payments: [p] })
  const s = await open(h(PartnerPayments, { partnerId: id(50), payments: [{ ...p }] as never }))
  await s.klik('Bewerken')
  Object.assign(p, { amount: 850, paid_on: '2026-12-15' })
  await s.typ('Opmerking', 'Via de bank'); await s.klik('Opslaan')
  assert.deepEqual([p.amount, p.paid_on, p.note], [850, '2026-12-15', 'Via de bank'])
  // Zonder wijziging vertrekt er niets en gaat het venster gewoon dicht.
  vragen.length = 0
  await s.klik('Bewerken'); await s.klik('Opslaan')
  assert.deepEqual([vragen, s.knoppen().includes('Opslaan')], [[], false])
})
