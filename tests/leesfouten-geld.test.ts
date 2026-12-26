// Facturen, contracten, kosten, aankopen, offertes, vesting en fiscaal: antwoordt de databank even niet, dan zegt de app dat.
// Nooit "nog geen facturen", € 0 of "niet gevonden", en nooit een mail, handtekening of factuur op een leeg antwoord.
// Per route of functie de lezingen die vroeger stil leeg bleven ('tabel' of 'tabel kolom').
// Uitvoeren: npx tsx --test tests/leesfouten-geld.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { open, server } from './hulp-scherm'
import { nepDatabank } from './hulp-nepdatabank'
import { handtekening } from './hulp-handtekening'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import * as React from 'react'
import { NextRequest } from 'next/server'
import { PDFDocument } from 'pdf-lib'
import { companyDedupeKey } from '../lib/sales/dedupe'
import { normaliseerTarief } from '../lib/personeel/kost'
import { berekenKostenWinst } from '../lib/facturen/kosten-winst'

console.error = () => {}
Object.assign(process.env, { RESEND_API_KEY: 'test', ANTHROPIC_API_KEY: 'test' })
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const mail = (wie: string) => [wie, 'voorbeeld.test'].join('@')
const [IK, KLANT, CONTRACT, ANDER, FACTUUR, ANDERE, REEKS, REGEL, KOST, OPDRACHT, PARTNER] = [1, 20, 40, 41, 50, 51, 60, 70, 80, 90, 30].map(U)
const NU = '2026-12-01T10:00:00.000Z'

const INHOUD = { algemeen: { projectnaam: 'Website', datum: '2026-12-02', geldig_tot: '2099-01-01', offertenummer: 'OF-2026-001' }, diensten: ['website'], fiches: {}, prijs: { setup: '1000', btw: '21' }, extra: [] }

const RIJEN: Record<string, any[]> = {
  user_roles: [{ user_id: IK, role: 'admin' }],
  clients: [{ id: KLANT, company_name: 'Atelier Voorbeeld', email: mail('klant'), contact_name: 'Jan Voorbeeld', btw_nummer: 'BE0123456749', adres_straat: 'Dorpsstraat 1', adres_postcode: '3500', adres_gemeente: 'Hasselt', adres_land: 'België', created_at: NU }, { id: U(21), company_name: 'Test' }],
  contracts: [{ id: CONTRACT, client_id: KLANT, title: 'Contract', status: 'getekend', bedrijf: 'nextgenmedia', contract_waarde_excl: 1000, created_at: NU }, { id: ANDER, client_id: KLANT, title: 'Ander', status: 'signed', signed_at: NU, pdf_path: 'a.pdf', signed_pdf_path: 'b.pdf', tegengetekend_op: null, access_token: 'token', detected_fields: [] }, { id: U(42), client_id: U(21), title: 'Proef', status: 'signed' }],
  contract_signatures: [{ id: U(45), contract_id: CONTRACT, signer_name: 'Jan Voorbeeld', ip_address: '192.0.2.7', signed_at: NU }],
  opdrachten: [{ id: U(95), contract_id: CONTRACT, client_id: KLANT, verantwoordelijke: 'Bram' }, { id: U(96), contract_id: ANDER, client_id: KLANT, merk: 'nextgensolutions', verantwoordelijke: 'Marco' }],
  invoices: [{ id: FACTUUR, client_id: KLANT, contract_id: CONTRACT, status: 'te_versturen', description: 'Beheer', amount_excl: 100, vat_pct: 21, amount_incl: 121, invoice_date: '2026-12-31', invoice_month: '2026-12' }, { id: ANDERE, client_id: KLANT, contract_id: CONTRACT, status: 'te_versturen', amount_excl: 100, vat_pct: 21, invoice_month: '2026-11' }],
  invoice_lines: [{ id: REGEL, invoice_id: FACTUUR, volgnr: 1, artikel: 'Beheer', omschrijving: 'Beheer', aantal: 1, prijs_excl: 100, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst' }],
  invoice_costs: [{ id: KOST, invoice_id: FACTUUR, omschrijving: 'Montage', bedrag_excl: 20 }],
  recurring_invoices: [{ id: REEKS, client_id: KLANT, contract_id: CONTRACT, start_month: '2026-12', amount_excl: 100, vat_pct: 21, active: true }],
  cost_entries: [{ id: KOST, name: 'Montage', bron: 'video_editing', cost_date: '2026-12-01', berekening: { uren: 2, loon_uur: 14, totaal_uur: 14 } }],
  personeel: [{ id: U(110), voornaam: 'Sam', achternaam: 'Voorbeeld', type: 'student', actief: true }],
  app_settings: [{ key: 'vesting_vennoten', value: { bram: { naam: 'Bram', user_ids: [IK] } } }, { key: 'fiscaal_agenda', value: { space_id: U(160), lijsten: { eenmanszaak: U(161), bv: U(162), beide: U(163) } } }],
  vennoot_uitgaven: [{ id: U(120), vennoot: 'bram', datum: '2026-12-01', omschrijving: 'Lunch', bedrag: 20, bewijs_pad: `bonnen/${U(120)}/bon.pdf` }],
  vennoot_regels: [{ id: U(121), versie: 1, regels: ['Regel een'], maandbudget: 250, start_maand: '2026-11' }],
  vesting_regels: [{ id: U(122), versie: 1, regels: ['Regel een'] }],
  vesting_registraties: [{ id: U(123), soort: 'inkomst', datum: '2026-12-01', bedrag: 100, bewijs_pad: `bewijs/${U(123)}/a.pdf` }],
  vesting_contracten: [{ id: U(124), nr: 1, klant: 'Atelier', contract_id: CONTRACT, contractwaarde: 1000, ondertekend_op: '2026-12-01' }],
  vesting_contract_termijnen: [{ id: U(125), contract_id: U(124), volgnr: 1, factuurdatum: '2026-12-31', bedrag_excl: 100, btw_pct: 21, status: 'gepland' }],
  vesting_wam: [{ id: U(126), nr: 'CW-1', klant: 'Atelier', client_id: KLANT }],
  vesting_wam_termijnen: [{ id: U(127), wam_id: U(126), volgnr: 1, periode: '2026-12-01', factuurdatum: '2026-12-31', bedrag_excl: 100, btw_pct: 21, status: 'gepland' }],
  algemene_contracten: [{ id: U(130), titel: 'Huur', client_id: KLANT, map_id: null, versie: 1, created_at: NU }],
  purchases: [{ id: U(131), title: 'Lens', status: 'pending', amount_excl: 800, vat_pct: 21, version: 1, needs_approval: true, requester_email: mail('collega') }],
  aankoop_facturen: [{ id: U(132), status: 'te_verwerken', leverancier: 'Winkel', pad: 'a.pdf', bestandsnaam: 'a.pdf', ontvangen_op: NU, factuurdatum: '2026-12-01', bedrag_incl: 20 }],
  offertes: [{ id: U(133), status: 'concept', titel: 'Offerte', token: 'token', merk: 'nextgenmedia', client_id: KLANT, klant_naam: 'Atelier', pdf_pad: 'a.pdf', bron: 'pdf' }, { id: U(139), status: 'concept', titel: 'Website', token: 'token-2', merk: 'nextgenmedia', client_id: KLANT, klant_naam: 'Atelier', pdf_pad: 'b.pdf', bron: 'opgemaakt', offertenummer: 'OF-2026-001', verantwoordelijke: 'bram', updated_at: NU, inhoud: INHOUD }],
  partner_commission_deals: [{ id: U(134), freelancer_id: PARTNER, label: 'Deal', start_date: '2026-01-01', pct_year_1: 10, pct_year_2: 5, pct_year_3: 5, direction: 'we_pay_partner' }],
  partner_commission_sales: [{ id: U(135), deal_id: U(134), freelancer_id: PARTNER, sale_amount: 100, sale_date: '2026-12-01' }],
  partner_ledger_entries: [{ id: U(136), freelancer_id: PARTNER, amount: 50, direction: 'we_pay_partner', status: 'pending', kind: 'manual' }],
  partner_settlements: [{ id: U(137), freelancer_id: PARTNER, status: 'paid' }],
  partner_payments: [{ id: U(138), freelancer_id: PARTNER, status: 'cancelled', amount: 10, direction: 'we_pay_partner' }],
  kantoor_bedrijven: [{ id: U(140), naam: 'Eigen', is_eigen: true, actief: true }, { id: U(141), naam: 'Kantoor', is_eigen: false, actief: true }, { id: U(147), naam: 'Oud kantoor', is_eigen: false }],
  kantoor_leden: [{ id: U(142), bedrijf_id: U(141), email: mail('lid'), naam: 'Lid', actief: true }],
  kantoor_opdrachten: [{ id: U(143), factureert_id: U(140), ontvangt_id: U(141), omschrijving: 'Project', soort: 'opdracht', status: 'lopend', bedrag: 100, created_at: NU }],
  materiaal_items: [{ id: U(145), naam: 'Lens' }],
  materiaal_ontleners: [{ id: U(146), voornaam: 'Sam' }],
  financiele_planning_facturen: [{ id: U(150), factuurnummer: '2026-099', factuurdatum: '2026-11-01', bedrag_excl: 100, btw_pct: 21, verwijderd_op: NU }],
  ag_spaces: [{ id: U(160) }],
  ag_lijsten: [161, 162, 163].map((n) => ({ id: U(n), space_id: U(160) })),
  ag_personen: [{ id: U(164), naam: 'Bram', user_id: IK, actief: true }],
  founders_videos: [{ id: U(170), embed: null }],
  sales_clients: [{ id: U(180), status: 'active' }],
  sales_companies: [{ id: U(181), sales_client_id: U(180), name: 'Acme', dedupe_key: companyDedupeKey('Acme', null) }],
  sales_leads: [{ id: U(182), company_id: U(181), pipeline_id: U(183), archived_at: null, stage_key: 'nieuw', labels: [], updated_at: NU }],
  harrie_instellingen: [{ id: true, pipeline_id: U(183) }],
  freelancers: [{ id: PARTNER, name: 'Partner', user_id: U(2) }],
  freelancer_assignments: [{ id: OPDRACHT, title: 'Montage', freelancer_id: PARTNER, client_id: KLANT }],
  email_messages: [{ id: U(100), kind: 'contract', contract_id: CONTRACT, to_client_id: KLANT, to_email: mail('klant'), subject: 'Contract', status: 'sent', created_at: NU }],
}

const STORING = 'canceling statement due to statement timeout'
const leegPdf = async () => { const d = await PDFDocument.create(); d.addPage(); return new Blob([(await d.save()) as unknown as BlobPart]) }
let db: any, buiten: string[] = []
/** De gegevens van hierboven, telkens vers. `stuk` = de lezing die nu mislukt: 'tabel', 'tabel kolom', 'tabel =enkel deze kolommen' of 'tabel #2' (de tweede keer); 'tabel.update' is een schrijfactie. */
function begin(stuk = '') {
  const [waar, ...rest] = stuk.split(' '), [tabel, actie = 'select'] = waar.split('.'), welke = rest.join(' '), keer = welke.startsWith('#') ? Number(welke.slice(1)) : 0
  let n = 0
  buiten = []
  const d = nepDatabank(structuredClone(RIJEN)), van = d.from
  // Een filter die deze databank niet kent, laat alles door; ilike zoekt zoals de echte.
  const lijkt = (x: unknown, patroon: string) => new RegExp(`^${patroon.replace(/\\(.)/g, '$1').replace(/[.+()]/g, '\\$&').replace(/%/g, '.*')}$`, 'i').test(String(x ?? ''))
  const ruim = (q: any, t: string): any => { const p: any = new Proxy(q, { get: (_d, k: string) => (k === 'then' ? q.then : (...a: any[]) => { if (k === 'ilike') q.in(a[0], (d.tabellen[t] ?? []).map((r) => r[a[0]]).filter((x) => lijkt(x, a[1]))); else q[k]?.(...a); return p }) }); return p }
  db = Object.assign(d, {
    from: (t: string) => ruim(van(t), t), rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://bestand.test/a.pdf' }, error: null }), download: async () => ({ data: await leegPdf(), error: null }), upload: async () => ({ error: null }), remove: async () => ({ error: null }), list: async (_m: string, o?: { search?: string }) => ({ data: o?.search ? [{ name: o.search, metadata: { size: 10 } }] : [], error: null }) }) },
    auth: { getUser: async () => ({ data: { user: ik } }), admin: { updateUserById: async () => ({ error: null }), createUser: async () => ({ data: { user: { id: U(3) } }, error: null }), listUsers: async () => (tabel === 'logins' ? { data: { users: [] }, error: { message: STORING } } : { data: { users: [] }, error: null }) } },
  })
  db.fout = (t: string, soort: string, kolommen: string) => (t === tabel && soort === actie && (keer ? ++n === keer : welke.startsWith('=') ? kolommen === welke.slice(1) : kolommen.includes(welke)) ? STORING : undefined)
}

const ik = { id: IK, userId: IK, email: mail('ik'), naam: 'Ik', isAdmin: true }
const nep: Record<string, any> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, createClient: async () => db, createServerSupabaseClient: async () => db, getSessionUser: async () => ik,
    requireAdmin: async () => ik, requireStaff: async () => ik, isActiveStaff: async () => true, getUserRole: async () => 'admin',
  },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 } }), leesPersoon: async () => ik, magIk: async () => ik },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null, magRijZien: async () => true, magKlantZien: async () => true, magKaartZien: async () => true, magItemZien: async () => true, magKlantKoppelen: async () => true, rijVanVast: () => true },
  '@/lib/personeel/server': { magFinancieel: async () => true, laadTarieven: async () => [normaliseerTarief({ id: 't', geldig_vanaf: '2026-01-01', basis_uur: 14, lijnen: [] })] },
  '@/lib/aankopen/goedkeuring-server': { aankoopRegels: async () => ({ goedkeurders: [ik.email] }) },
  '@/lib/kantoor/auth': { resolveKantoorSessie: async () => ({ userId: IK, isAdmin: true, bedrijven: [{ id: U(140), naam: 'Eigen', is_eigen: true }] }), actiefBedrijf: (x: any) => x.bedrijven[0], magHandelenAls: () => true },
  '@/lib/opdrachten-contracten': { kaartVoorContract: async () => null },
  '@/lib/offerte-pdf': { maakOffertePdf: async () => new Uint8Array([1]) },
  '@/lib/founders': { FOUNDERS: [{ email: mail('vennoot'), name: 'Vennoot' }] },
  '@/lib/bedrijven/weergave': { leesBedrijfFilter: async () => 'alles', lijstWeergave: async () => ({}) },
  '@/lib/bedrijven/pagina-blok': { bedrijfBlok: async () => null, vastBlok: async () => null },
  '@/components/ngm-merk': {}, '@/components/ngs-merk': {},
  '@/lib/twofa/server': { uitloggenNaNieuwAdres: async () => undefined },
  '@/lib/clickup': { clickupConfigured: () => true, listClickupMembers: async () => [], matchPartnerToMember: async () => null },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, h: unknown) => h },
  '@/lib/facturatie/factuur-taken-server': { metFactuurTaken: (h: unknown) => h },
  '@vercel/functions': { waitUntil: () => {} },
  'next/headers': { cookies: () => ({ get: () => undefined }), headers: () => new Headers() },
  'next/navigation': { useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), redirect: (u: string) => { throw new Error(`doorgestuurd naar ${u}`) }, notFound: () => { throw new Error('niet gevonden') } },
}
nep['./bedrijven/afscherming-server'] = nep['@/lib/bedrijven/afscherming-server']
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, origineel = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (!(req in nep)) return origineel.call(this, req, ...rest)
  return new Proxy(nep[req], { get: (doel, k) => (k in doel ? doel[k] : k === '__esModule' ? undefined : async () => null) })
}
const schermFetch = globalThis.fetch
/** Wat naar buiten ging (een mail): bij een leesfout is dat niets. */
Object.assign(globalThis, { React, fetch: async (u: unknown) => { buiten.push(new URL(String(u)).host); return Response.json({ id: 'm1', content: [{ type: 'text', text: JSON.stringify({ algemeen: { projectnaam: 'Website' }, diensten: [{ fiche: 'website', velden: {} }] }) }] }) } })

/** Een verzoek aan een route: het antwoord, of haar foutmelding als fout. */
const route = (pad: string, methode: string, o: { params?: object; zoek?: string; body?: object } = {}) => async () => {
  const verzoek = new NextRequest(`https://app.test/api/${pad}${o.zoek ?? ''}`, { method: methode, ...(o.body ? { body: JSON.stringify(o.body) } : {}) })
  const r: Response = await require(`../app/api/${pad}/route`)[methode](verzoek, { params: Promise.resolve(o.params ?? {}) })
  const j = await r.json().catch(() => null)
  if (r.status >= 400) throw new Error(j?.error ?? `status ${r.status}`)
  return j
}

/** Een pagina die de server tekent. */
const pagina = (pad: string, props: object) => async () => { const el = await require(`../app/${pad}`).default(props); return el && 'getekend' }
const lib = (pad: string) => require(`../lib/${pad}`)
const partner = (wat: string, methode: string, o: object) => route(`admin/partners/[id]/${wat}`, methode, { params: { id: PARTNER }, ...o })
const facturatie = (body: object) => route('admin/contracts/[id]/facturatie', 'POST', { params: { id: CONTRACT }, body })

const GEVALLEN: [naam: string, lezingen: string[], doe: () => Promise<unknown>][] = [
  // ── Contracten ──
  ['bijlagen van een contract', ['contract_bijlagen'], route('admin/contracts/[id]/bijlagen', 'GET', { params: { id: CONTRACT } })],
  ['facturen van een contract', ['invoices'], route('admin/contracts/[id]/invoices', 'GET', { params: { id: CONTRACT } })],
  ['contracttemplates', ['contract_templates'], route('admin/contract-templates', 'GET')],
  ['contracten bij Legal', ['contract_archief'], route('admin/contracts/legal-verzending', 'GET')],
  ['mails van contracten', ['contracts', 'clients'], route('admin/contracts/mails', 'GET')],
  ['contract verwijderen: wat hangt eraan', ['invoices', 'recurring_invoices', 'opdrachten', 'vesting_contracten', 'contract_archief'], route('admin/contracts/[id]/verwijder-info', 'GET', { params: { id: CONTRACT } })],
  ['regels van een factuur verdelen', ['invoice_lines'], facturatie({ action: 'regels_van', invoice_id: FACTUUR })],
  ['contractwaarde aanpassen', ['contracts contract_waarde_excl'], facturatie({ action: 'waarde', waarde: 1200 })],
  ['deel binnen de contractwaarde', ['invoices'], facturatie({ action: 'verdeling', invoice_id: ANDERE, contract_bedrag_excl: 80 })],
  ['regel bij een ander contract', ['contracts id, client_id'], facturatie({ action: 'regel', line_id: REGEL, contract_id: ANDER })],
  ['vermindering registreren', ['invoices'], facturatie({ action: 'wijziging.maak', soort: 'geannuleerd', bedrag_excl: 50, invoice_id: FACTUUR })],
  ['contractmail', ['clients', 'email_messages'], route('admin/contracts/[id]/send-mail', 'POST', { params: { id: CONTRACT }, body: { subject: 'Contract', body: 'Dag Jan', verzend_sleutel: 'sleutel-0001' } })],
  // ── Facturen ──
  ['één factuur', ['invoice_wijzigingen', 'clients', 'contracts'], route('admin/invoices/[id]', 'GET', { params: { id: FACTUUR } })],
  ['artikelen', ['factuur_artikelen'], route('admin/invoices/artikelen', 'GET')],
  ['bijlagen van een factuur', ['invoice_bijlagen'], route('admin/invoices/bijlagen', 'GET', { zoek: `?invoice_id=${FACTUUR}` })],
  ['geen dubbel', ['app_settings'], route('admin/invoices/dubbels', 'GET')],
  ['keuzes van de factuurwizard', ['clients', 'contracts'], route('admin/invoices/keuzes', 'GET')],
  ['een reeks', ['recurring_invoices', 'clients', 'contracts'], route('admin/invoices/recurring/[id]', 'GET', { params: { id: REEKS } })],
  ['maand van een reeks annuleren', ['recurring_invoices'], route('admin/invoices/planner', 'POST', { body: { actie: 'annuleer', id: `rec:${REEKS}:2026-12` } })],
  ['facturatiegegevens van de klant', ['clients'], route('admin/invoices/klant', 'PATCH', { body: { id: KLANT, gemeente: 'Hasselt' } })],
  ['facturen van een maand', ['invoices', 'recurring_invoices', 'recurring_invoice_months', 'revenue_entries', 'clients'], route('admin/invoices', 'GET', { zoek: '?month=2026-12' })],
  ['nieuwe factuur bij een contract', ['contracts'], route('admin/invoices', 'POST', { body: { action: 'aanmaken', client_id: KLANT, contract_id: CONTRACT, invoice_date: '2026-12-31', regels: [{ artikel: 'Beheer', omschrijving: 'Beheer', aantal: 1, prijs_excl: 100, btw_pct: 21 }] } })],
  ['factuur bij een ander contract zetten', ['contracts =id'], route('admin/invoices/[id]', 'PATCH', { params: { id: FACTUUR }, body: { contract_id: ANDER } })],
  ['factuur bij een andere klant zetten', ['clients =id'], route('admin/invoices/[id]', 'PATCH', { params: { id: FACTUUR }, body: { client_id: U(21) } })],
  ['kosten van een factuur', ['invoice_cost_log', 'vesting_contracten'], route('admin/invoices/kosten', 'GET', { zoek: `?invoice_id=${FACTUUR}` })],
  ['kost aanpassen', ['invoice_costs'], route('admin/invoices/kosten', 'POST', { body: { action: 'kost_wijzigen', cost_id: KOST, bedrag_excl: 30 } })],
  // ── Kosten, omzet en aankopen ──
  ['keuzes bij video editing', ['personeel', 'clients'], route('admin/costs/video-editing', 'GET')],
  ['kost video editing aanpassen', ['cost_entries'], route('admin/costs/video-editing', 'PATCH', { body: { id: KOST, uren: 3 } })],
  ['prognoses van een klant', ['revenue_entries', 'invoices'], route('admin/revenue/match', 'GET', { zoek: `?client_id=${KLANT}&month=2026-12` })],
  ['prognoses', ['clients'], route('admin/revenue', 'GET')],
  ['prognose toevoegen', ['clients'], route('admin/revenue', 'POST', { body: { type: 'one_time', client_id: KLANT, amount: 100, transaction_month: '2026-12-01' } })],
  ['projecten van een klant bij een kost', ['opdrachten', 'clients'], route('admin/purchases/projecten', 'GET', { zoek: `?client_id=${KLANT}` })],
  ['materiaal', ['materiaal_items', 'materiaal_categorieen', 'materiaal_ontleners', 'materiaal_uitleningen', 'materiaal_activiteiten'], route('admin/materiaal', 'GET')],
  ['materiaal uitlenen', ['materiaal_items'], route('admin/materiaal', 'POST', { body: { actie: 'uitlenen', item_ids: [U(145)], ontlener_id: U(146), sleutel: 'sleutel-0006' } })],
  // ── Vennoten, vesting en contractbibliotheek ──
  ['uitgaven vennoten', ['app_settings', 'vennoot_regels_handtekeningen'], () => lib('vennoot-uitgaven-server').laadVennotenData(db, IK)],
  ['regels vennoten: wie tekende wat', ['vennoot_regels_handtekeningen'], () => lib('vennoot-uitgaven-server').regelsGeschiedenis(db)],
  ['regels vennoten aanpassen', ['vennoot_regels'], () => lib('vennoot-uitgaven-server').nieuweRegels(db, { regels: ['Regel twee'], maandbudget: 300, start_maand: '2026-11' }, null)],
  ['regels vennoten tekenen', ['app_settings', 'vennoot_regels'], () => lib('vennoot-uitgaven-server').tekenRegels(db, U(121), { userId: IK, handtekening: handtekening() })],
  ['bonnetje bekijken', ['vennoot_uitgaven'], route('admin/vennoten/bon', 'GET', { zoek: `?pad=bonnen/${U(120)}/bon.pdf` })],
  ['regels vesting: wie tekende wat', ['vesting_regels_handtekeningen'], () => lib('vesting-regels-server').vestingRegelsGeschiedenis(db)],
  ['regels vesting', ['app_settings', 'vesting_regels_handtekeningen'], () => lib('vesting-regels-server').laadVestingRegels(db, IK)],
  ['regels vesting aanpassen', ['vesting_regels'], () => lib('vesting-regels-server').nieuweVestingRegels(db, { regels: ['Regel twee'] }, null)],
  ['regels vesting tekenen', ['app_settings', 'vesting_regels'], () => lib('vesting-regels-server').tekenVestingRegels(db, U(122), { userId: IK, handtekening: handtekening() })],
  ['vesting', ['vesting_revenue', 'clients', 'vesting_contract_termijnen', 'vesting_certificaten', 'invoices betaalstatus'], () => lib('vesting-data-server').laadVestingData(db)],
  ['termijn van vesting splitsen', ['vesting_contract_termijnen volgnr'], route('admin/vesting', 'POST', { body: { resource: 'contracttermijn', action: 'splits', id: U(125), bedrag_excl: 40 } })],
  ['factuur voor een termijn van WAM', ['clients'], route('admin/vesting', 'POST', { body: { resource: 'termijn', action: 'factuur', id: U(127) } })],
  ['voorstel inbound of outbound', ['contracts', 'opdrachten'], route('admin/vesting/lead-voorstel', 'GET', { zoek: `?contract=${CONTRACT}` })],
  ['bewijsstuk van vesting', ['vesting_registraties'], route('admin/vesting/bewijs', 'GET', { zoek: `?pad=bewijs/${U(123)}/a.pdf` })],
  ['contractbibliotheek', ['clients'], () => lib('algemene-contracten/server').laadOverzicht(db)],
  ['contracten op de klantfiche', ['algemene_contracten', 'algemene_contract_mappen'], () => lib('algemene-contracten/server').contractenVanKlant(db, KLANT)],
  ['tijdlijn in de contractbibliotheek', ['algemene_contract_events'], () => lib('algemene-contracten/server').tijdlijn(db, U(130))],
  ['mail uit de contractbibliotheek', ['email_messages'], () => lib('algemene-contracten/server').verstuurMail(db, U(130), { to_email: mail('klant'), subject: 'Huur', body: 'Dag Jan', verzend_sleutel: 'sleutel-0007' }, { userId: IK, email: null })],
  // ── Aankopen, aankoopfacturen en offertes ──
  ['aankoop weigeren', ['purchase_approvals #1'], route('admin/purchases', 'PATCH', { body: { purchase_id: U(131), action: 'decide', decision: 'rejected' } })],
  ['bewijs van een aankoop', ['purchases'], () => lib('aankopen/bewijs').bevestigAankoop(db, U(131), null)],
  ['aankoopfacturen', ['aankoop_facturen =id', 'aankoop_factuur_scan', 'aankoop_gmail', 'aankoop_portalen', 'app_settings', 'aankoop_overgeslagen'], route('admin/aankoopfacturen', 'GET')],
  ['pdf van een aankoopfactuur', ['aankoop_facturen'], route('admin/aankoopfacturen', 'GET', { zoek: `?bestand=${U(132)}` })],
  ['overgeslagen bijlagen', ['aankoop_overgeslagen'], route('admin/aankoopfacturen', 'GET', { zoek: '?overgeslagen=1' })],
  ['offerte', ['offertes', 'offerte_events'], route('admin/offertes/[id]', 'GET', { params: { id: U(133) } })],
  ['offertemail', ['offertes', 'email_messages'], route('admin/offertes/[id]/send-mail', 'POST', { params: { id: U(133) }, body: { to_email: mail('klant'), subject: 'Offerte', body: 'Dag Jan', verzend_sleutel: 'sleutel-0002' } })],
  ['contactpersonen op een offerte', ['personeel'], route('admin/offertes/instellingen', 'GET')],
  // ── Partners en Kantoor ──
  ['verkoop van een doorverwijzing aanpassen', ['partner_commission_deals', 'partner_commission_sales'], partner('commission-deals', 'PATCH', { body: { deal_id: U(134), action: 'edit_sale', sale_id: U(135), sale_amount: 200 } })],
  ['login van een partner', ['freelancers'], partner('credentials', 'PATCH', { body: { password: 'wachtwoord' } })],
  ['post van een partner aanpassen', ['partner_ledger_entries'], partner('ledger', 'PATCH', { body: { entry_id: U(136), amount: 60 } })],
  ['afrekening van een partner', ['partner_settlements'], partner('settle', 'PATCH', { body: { settlement_id: U(137), status: 'paid' } })],
  ['afrekening van een partner verwijderen', ['partner_settlements'], partner('settle', 'DELETE', { zoek: `?settlement_id=${U(137)}` })],
  ['betaling van een partner verwijderen', ['partner_payments'], partner('payments', 'DELETE', { zoek: `?payment_id=${U(138)}` })],
  ['opdracht van een partner naar ClickUp', ['freelancer_assignments', 'freelancers', 'clients'], route('admin/assignments/[id]/clickup-sync', 'GET', { params: { id: OPDRACHT } })],
  ['Kantoor', ['kantoor_bedrijven'], route('kantoor/opdrachten', 'GET')],
  ['bedrijven en logins van Kantoor', ['kantoor_leden', 'logins'], route('kantoor/bedrijven', 'GET')],
  ['partner in Kantoor uitnodigen', ['kantoor_bedrijven', 'logins'], route('kantoor/bedrijven', 'POST', { body: { actie: 'uitnodigen', bedrijf_id: U(141), email: mail('nieuw'), wachtwoord: 'wachtwoord-1' } })],
  ['wachtwoord van een lid in Kantoor', ['kantoor_leden', 'logins'], route('kantoor/bedrijven', 'POST', { body: { actie: 'wachtwoord', lid_id: U(142), wachtwoord: 'wachtwoord-1' } })],
  ['bedrijf uit Kantoor halen', ['kantoor_bedrijven'], route('kantoor/bedrijven', 'DELETE', { zoek: `?bedrijf=${U(147)}` })],
  // ── Tekenen, factureren en doorsturen ──
  ['IP-adres uit een getekende pdf halen', ['contracts', 'contract_signatures'], () => lib('contracten/ip-weghalen-server').ipVanContractPdf(db, CONTRACT, { toepassen: false })],
  ['contract tegentekenen', ['opdrachten'], () => lib('contracten/tegenhandtekening-server').tegenteken(db, ANDER, { handtekening: handtekening(), zone: { page: 1 }, naam: 'Ik Voorbeeld', documentVersie: lib('contracten/tekenlink').documentVersie('b.pdf'), door: { userId: IK, email: null } })],
  ['verantwoordelijke van een contract', ['opdrachten'], () => lib('contracten/verantwoordelijke-server').zetContractVerantwoordelijke(db, CONTRACT, 'Bram', null)],
  ['facturen uit het contract van de testklant', ['clients #1'], () => lib('facturatie/contract-plan-server').planFacturenUitContract(db, U(42))],
  ['facturatie-item', ['invoice_bijlagen'], () => lib('facturatie/item-server').laadFactuurItem(db, `inv:${FACTUUR}`)],
  ['facturen samen op één factuur', ['invoices #1', 'invoices #2', 'invoices #4', 'invoices =gebundeld_in'], () => lib('facturen/bundel-server').bundelStand(db, FACTUUR)],
  ['factuur in Clearfacts', ['factuur_clearfacts #1', 'factuur_clearfacts #2'], () => lib('facturen/clearfacts-verkoop-server').clearfactsStand(db, { nummer: '2027-0001', itemIds: [`inv:${FACTUUR}`] })],
  ['factuur maken', ['factuur_links =nummer, item_id, invoice_id', 'factuur_peppol =nummer, item_id, invoice_id'], () => lib('facturen/factuur-server').bereidFactuur(db, { id: `inv:${FACTUUR}`, veld: '2027-0001', merk: 'nextgenmedia' })],
  ['mails van een factuur', ['factuur_links'], () => lib('facturen/factuur-mail-server').factuurMails(db, [`inv:${FACTUUR}`])],
  ['factuurmail', ['factuur_links #1'], async () => { const r = await lib('facturen/factuur-mail-server').verstuurFactuurMail(db, { id: `inv:${FACTUUR}`, nummer: '2027-0001', merk: 'nextgenmedia', aan: mail('klant'), onderwerp: 'Factuur', tekst: 'Dag Jan', knop: 'Bekijk', sleutel: 'sleutel-0003', magUitreiken: true, door: { id: IK, email: null } }); if (r.status !== 200) throw new Error(r.body.error); return r }],
  ['staat dit factuurnummer al ergens', ['recurring_invoice_months =recurring_id, month'], () => lib('facturatie/factuurnummer-server').nummerAlGebruikt(db, '2027-0001', { invoice_id: FACTUUR })],
  ['kost video editing boeken', ['cost_entries #1'], route('admin/costs/video-editing', 'POST', { body: { personeel_id: U(110), datum: '2026-12-10', uren: 2, sleutel: 'sleutel-0004' } })],
  ['kopie van een offerte', ['offerte_events'], route('admin/offertes/[id]/opmaken', 'POST', { params: { id: U(139) }, body: { actie: 'kopie' } })],
  ['voorbeeld van een offerte', ['clients'], () => lib('offertes-opmaak-server').voorbeeldPdf(db, { client_id: KLANT, inhoud: INHOUD })],
  ['offerte inspreken', ['clients', 'app_settings'], () => lib('offerte-inspreken-server').leesOfferteInspraak(db, 'Een website voor Atelier Voorbeeld', { userId: IK, spreker: null })],
  // ── Planning, fiscaal en capaciteit ──
  ['Financiën', ['fiscal_settings'], () => lib('finance-data').loadCore(2026)],
  ['financiële planning', ['app_settings #1', 'app_settings #3', 'vennoot_regels', 'factuur_peppol', 'invoices id, sent_at', 'recurring_invoice_months recurring_id, month, sent_at', 'financiele_planning_facturen', 'contracts id, title, client_id, status'], () => lib('financieel/planning/server').laadPlanning(null)],
  ['weggehaalde factuur terugzetten', ['financiele_planning_facturen #1', 'financiele_planning_facturen #2'], () => lib('financieel/planning/server').zetHandFactuurWeg(U(150), false, null)],
  ['BV-transitie', ['bv_rechten', 'bv_kosten', 'bv_winstverdeling', 'ez_fiscaal', 'ez_aannames'], route('admin/bv-transitie', 'GET')],
  ['fiscale taken in de agenda', ['ag_items'], () => lib('fiscaal/server').zetAgenda(db, [{ id: U(165), sleutel: 'btw:ez:2027-Q1', onderneming: 'eenmanszaak', titel: 'Btw', status: 'nog_te_doen', actief: true, ag_item_id: null, checklist: [], herinneringen: [], labels: [], aangepast: [] }])],
  ['bouwcapaciteit', ['app_settings', 'ngs_workflows'], () => lib('werk/capaciteit-v3-server').bouwNu(db)],
  ['tijd om aan te werven', ['app_settings #1'], () => lib('werk/capaciteit-v3-server').aanwervenMeldingVoor(db, 'Bram')],
  ['accounts van de zaakvoerders', ['logins'], route('admin/founders', 'GET')],
  ['accounts van de zaakvoerders maken', ['logins', 'user_roles'], route('admin/founders', 'POST', { body: { password: 'wachtwoord-1' } })],
  ['video van Founders ophalen', ['founders_videos.update #1'], () => lib('founders-media-server').kopieerInstagramMedia(db, U(170))],
  ['instellingen van Harrie', ['harrie_instellingen'], () => lib('harrie/contacts').harrieInstellingen()],
  ['contacten voor Harrie', ['kantoor_bedrijven'], () => lib('harrie/contacts').haalContacten({ updatedSince: null, cursor: null, limit: 50 })],
  ['bericht van Harrie', ['harrie_events', 'harrie_instellingen', 'sales_contacts', 'sales_companies id, ondernemingsnummer', 'sales_companies id, email', 'sales_companies =id', 'sales_leads =id', 'sales_leads id, stage_key'], () => lib('harrie/events').verwerkGebeurtenis({ idempotencyKey: 'sleutel-0005', type: 'sent', prospect: { company: 'Acme', email: mail('acme'), kbo: 'BE0123456749' } })],
  // ── Pagina's ──
  ['pagina BV-transitie', ['bv_rechten', 'bv_kosten', 'bv_winstverdeling', 'ez_fiscaal', 'ez_aannames'], pagina('admin/revenue/bv-transitie/page', { searchParams: Promise.resolve({}) })],
  ['contractpagina', ['clients id, company_name, contact_name'], pagina('admin/contracts/[id]/page', { params: { id: CONTRACT } })],
  ['pagina van een contract in de bibliotheek', ['clients'], pagina('admin/algemene-contracten/[id]/page', { params: { id: U(130) }, searchParams: {} })],
  ['contracten op de klantfiche, de pagina', ['algemene_contracten'], pagina('admin/clients/[id]/page', { params: Promise.resolve({ id: KLANT }) })],
  ['ondertekeningsbewijs', ['clients'], pagina('sign/[token]/receipt/page', { params: { token: 'token' } })],
]

/** Opkuis die los van het antwoord loopt. */
const OPKUIS = ['invoices.delete', 'materiaal_ontleners.upsert']
/** Zo zegt de app dat het niet gelezen kon worden: de fout zelf (die een route of foutpagina omzet) of een eigen zin. */
const GEZEGD = /statement timeout|Er ging iets mis\. Probeer het opnieuw|kon(den)? (even |nu |nog )?niet (gelezen|geladen) worden|kon niet starten|Niet gelukt voor/
for (const [naam, lezingen, doe] of GEVALLEN) {
  test(`${naam}: werkt gewoon, en raakt er iets niet gelezen, dan zegt de app dat`, async () => {
    begin()
    await doe()
    const stil: string[] = []
    for (const lezing of lezingen) {
      begin(lezing)
      const zegt = await doe().then((r) => `niets, enkel ${JSON.stringify(r)?.slice(0, 200)}`, (e) => String(e?.message))
      const gedaan = [...db.schrijf.filter((x: string) => !OPKUIS.includes(x)), ...buiten]
      if (!GEZEGD.test(zegt) || gedaan.length) stil.push(`${lezing}: ${zegt} ${gedaan.join(' ')}`.trim())
    }
    assert.deepEqual(stil, [])
  })
}

test('is het al gebeurd (map bewaard, getekend, via Peppol verstuurd), dan geeft een lezing daarna geen fout meer', async () => {
  begin('algemene_contracten')
  await route('admin/algemene-contracten/mappen', 'POST', { body: { actie: 'maak', naam: 'Huur' } })()
  assert.deepEqual(db.schrijf, ['algemene_contract_mappen.insert'])
  const { naTegentekenen, tegentekenSleutel } = lib('contracten/tegenhandtekening-server')
  begin('opdrachten')
  db.tabellen.opdracht_taken = [{ id: U(191), aanvraag_sleutel: tegentekenSleutel(ANDER), afgerond_op: null }]
  await naTegentekenen(db, ANDER, { userId: IK, email: null, naam: 'Ik' })
  assert.ok(db.tabellen.opdracht_taken[0].afgerond_op, 'de taak om te tekenen gaat dicht')
  begin('factuur_links #1')
  db.tabellen.factuur_peppol = [{ id: U(190), item_id: `inv:${FACTUUR}`, invoice_id: FACTUUR, nummer: '2027-0001', status: 'verstuurd', created_at: NU, verstuurd_op: NU }]
  assert.deepEqual(await lib('facturen/factuur-mail-server').peppolBevestiging(db, { id: `inv:${FACTUUR}`, nummer: '2027-0001', merk: 'nextgenmedia', verzendingId: U(190), door: { id: IK, email: null }, naam: 'Ik' }), { ok: true, aan: mail('klant') })
})

// De schermen erachter: weigert de route, dan staat er dat laden niet lukte. Geen leeg formulier, geen "nog niets", geen wieltje dat blijft draaien.
// Antwoordt ze daarna wel (`goed`), dan brengt Opnieuw proberen het scherm zoals altijd.
const KOP = { omzet_excl: 100, btw_pct: 21, omschrijving: 'Beheer', factuurstatus: 'te_versturen', client_id: null, contract_id: null, bevestigd: false }
const KOSTEN = { kop: KOP, lijnen: [], kosten: [], log: [], raaktVesting: false, berekend: berekenKostenWinst({ ...KOP, lijnen: [], kosten: [], geenDirecteKostenBevestigd: false }) }
const PEPPOL = { gekoppeld: true, koppeling: null, reden: null, ontvanger: null, bereikbaar: null, verzending: null, mails: [] }
const SCHERMEN: [naam: string, pad: string, onderdeel: string, props: object, knop?: string, goed?: object][] = [
  ['nieuw facturatie-item', 'app/admin/invoices/item-wizard', 'FacturatieItemWizard', {}],
  ['nieuwe factuur', 'app/admin/invoices/factuur-editor', 'FactuurEditor', { invoiceId: null }],
  ['Kosten en winst', 'app/admin/invoices/kosten-en-winst', 'KostenEnWinstDialoog', { factuur: { invoice_id: FACTUUR }, titel: 'Beheer', clientId: null }, undefined, KOSTEN],
  ['Kosten en winst bij de factuur', 'app/admin/invoices/kosten-en-winst', 'KostenSamenvatting', { invoiceId: FACTUUR }, undefined, KOSTEN],
  ['Factuur maken', 'app/admin/invoices/factuur-maken', 'FactuurMaken', { itemId: `inv:${FACTUUR}`, nummer: '2027-0001' }, 'Factuur maken', PEPPOL],
  ['Kantoor', 'app/kantoor/kantoor-client', 'KantoorClient', {}],
  ['partners van Kantoor', 'app/admin/kantoor/partner-beheer', 'PartnerBeheer', {}],
  ['project bij een kost', 'components/admin/klant-project-kiezer', 'KlantProjectKiezer', { clientId: KLANT, opdrachtId: null, onChange() {} }],
  ['contract verwijderen', 'app/admin/contracts/[id]/contract-actions', 'ContractActions', { contract: { id: CONTRACT, status: 'draft', access_token: 'token' } }, 'Contract verwijderen'],
]
for (const [naam, pad, onderdeel, props, knop, goed = {}] of SCHERMEN) {
  test(`${naam}: weigert de route, dan zegt het scherm dat`, async () => {
    Object.assign(globalThis, { fetch: schermFetch, window: { addEventListener() {}, removeEventListener() {} } })
    server.antwoord = () => new Error('Er ging iets mis.')
    const s = await open(React.createElement('div', null, React.createElement(require(`../${pad}`)[onderdeel], { onClose() {}, onSaved() {}, onOpen() {}, ...props })))
    if (knop) await s.klik(knop)
    assert.match(s.tekst(), /Opnieuw proberen|kon niet nagekeken worden/)
    if (!s.knoppen().includes('Opnieuw proberen')) return
    server.antwoord = () => goed
    await s.klik('Opnieuw proberen')
    assert.doesNotMatch(s.tekst(), /Opnieuw proberen|Er ging iets mis/)
  })
}
