// Pagina's die de server tekent: antwoordt de databank even niet, dan zegt de pagina dat (error.tsx, "Opnieuw proberen").
// Nooit "er staan nog geen offertes voor je klaar", "geen toegang" of een saldo van € 0 terwijl we het gewoon niet weten.
// Uitvoeren: npx tsx --test tests/paginas-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import * as React from 'react'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [IK, KLANT, PARTNER, CONTRACT] = [1, 20, 30, 40].map(U)
const db = Object.assign(nepDatabank({
  clients: [{ id: KLANT, company_name: 'Atelier', cms_enabled: true, metricool_blog_id: '7', maintenance_included: true, ngs_diensten: ['ai_software'] }],
  client_services: [{ client_id: KLANT, service_slug: 'webdesign', active: true }, { client_id: KLANT, service_slug: 'ads', active: true }],
  cms_collections: [{ id: 'c1', client_id: KLANT, client_editable: true }], blog_accounts: [{ id: 'b1', client_id: KLANT, name: 'Blog' }],
  user_roles: [{ user_id: IK, role: 'freelancer' }], freelancers: [{ id: PARTNER, user_id: IK, name: 'Partner A', active: true }],
  freelancer_assignments: [{ id: 'a1', freelancer_id: PARTNER, client_id: KLANT, status: 'open' }],
  contracts: [{ id: CONTRACT, client_id: KLANT, title: 'Contract', status: 'signed', pdf_path: 'a.pdf' }, { id: U(41), client_id: KLANT, title: 'Volgend', status: 'signed', pdf_path: 'b.pdf' }],
  contract_signatures: [{ contract_id: CONTRACT }], purchases: [{ id: 'p1', client_id: KLANT, title: 'Lens' }],
}), { storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://x.test/a.pdf' } }), list: async () => ({ data: [] }) }) } })
const sessie = { active: true, clientId: KLANT, isOwner: true, permissions: {} }, ik = { id: IK, email: ['ik', 'voorbeeld.test'].join('@') }
const nep: Record<string, any> = {
  'server-only': {},
  'next/navigation': { redirect: (u: string) => { throw new Error(`doorgestuurd naar ${u}`) }, notFound: () => { throw new Error('niet gevonden') }, useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams() },
  'next/headers': { cookies: () => ({ get: () => undefined }), headers: () => new Headers() }, '@vercel/functions': { waitUntil: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, createClient: async () => db, createServerSupabaseClient: async () => db, getSessionUser: async () => ik, requireAdmin: async () => ik, requireStaff: async () => ik },
  '@/lib/portal-auth': { requirePortalView: async () => sessie, resolvePortalSession: async () => sessie, sessionCan: () => true, canAccessContract: () => true, magOfferteAanvaarden: () => true, naarLogin: async () => '/login' },
  '@/lib/i18n-server': { getLang: async () => 'nl' },
  '@/lib/bedrijven/pagina-blok': { bedrijfBlok: async () => null, vastBlok: async () => null },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null, klantenVoor: async () => new Set(), magRijZien: async () => true, magKlantZien: async () => true },
  '@/lib/bedrijven/weergave': { leesBedrijfFilter: async () => 'alles', lijstWeergave: async () => ({}) },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({}), leesPersoon: async () => ({ userId: IK, isAdmin: true }), magIk: async () => ik },
  '@/lib/aankopen/goedkeuring-server': { aankoopRegels: async () => ({ goedkeurders: [] }) },
}
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, origineel = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (!(req in nep)) return origineel.call(this, req, ...rest)
  return new Proxy(nep[req], { get: (doel, k) => (k in doel ? doel[k] : k === '__esModule' ? undefined : async () => null) })
}
;(globalThis as any).React = React

const PAGINAS: [pad: string, tabellen: string[], props?: object][] = [
  ['portal/page', ['clients', 'client_services', 'service_contracts', 'contracts', 'social_content_items']],
  ['portal/offertes/page', ['offertes']], ['portal/tasks/page', ['client_tasks']], ['portal/contracts/page', ['contracts']],
  ['portal/website/page', ['client_services', 'webdesign_change_requests', 'clients']], ['portal/cms/page', ['clients', 'cms_collections']],
  ['portal/blogs/page', ['blog_accounts', 'blogs']], ['portal/metricool/page', ['clients'], { searchParams: { tab: 'planning' } }], ['portal/partners/page', ['onze_partners']],
  ['partner/layout', ['user_roles', 'freelancers']], ['partner/assignments/page', ['freelancers', 'freelancer_assignments', 'clients']],
  ['partner/page', ['freelancers', 'freelancer_assignments', 'clients', 'partner_ledger_entries', 'partner_payments', 'partner_commission_deals', 'partner_commission_sales']],
  ['partner/settlements/page', ['freelancers', 'partner_ledger_entries', 'partner_payments']],
  ['admin/settlements/page', ['freelancers', 'partner_ledger_entries', 'partner_payments']], ['admin/assignments/page', ['freelancer_assignments', 'freelancers', 'clients']], ['admin/partners/page', ['freelancers']],
  ['admin/partners/[id]/page', ['freelancers', 'freelancer_assignments', 'clients', 'partner_ledger_entries', 'partner_settlements', 'partner_commission_deals', 'partner_commission_sales', 'partner_payments'], { params: { id: PARTNER } }],
  ['admin/services/website/page', ['webdesign_change_requests', 'clients', 'client_services']], ['admin/services/ads/page', ['client_services', 'clients']],
  ['admin/metricool/page', ['clients'], { searchParams: {} }], ['admin/metricool/page', ['clients'], { searchParams: { klant: KLANT } }],
  ['admin/blog-calendar/page', ['blogs', 'blog_accounts'], { searchParams: {} }], ['admin/email/notifications/page', ['admin_notify_state', 'email_messages']],
  ['admin/contracts/templates/page', ['contract_templates', 'clients']],
  ['admin/contracts/page', ['contracts', 'clients', 'contract_templates', 'invoices', 'email_messages', 'opdrachten', 'contract_signatures'], { searchParams: {} }],
  ['admin/contracts/[id]/page', ['contracts', 'contract_signatures', 'contract_events', 'clients', 'opdrachten'], { params: { id: CONTRACT } }],
  ['admin/contracts/[id]/tegentekenen/page', ['contracts', 'opdrachten', 'clients'], { params: { id: CONTRACT }, searchParams: { van: 'Bram' } }],
  ['admin/purchases/page', ['purchases', 'purchase_approvals', 'purchase_certificates', 'purchase_edits', 'clients'], { searchParams: {} }],
  ['admin/clients/page', ['clients', 'client_services', 'opdrachten', 'contracts', 'invoices'], { searchParams: {} }],
]
for (const [pad, tabellen, props = {}] of PAGINAS) {
  test(`${pad}: opent gewoon, en raakt er iets niet gelezen, dan zegt ze dat`, async () => {
    const { default: Pagina } = require(`../app/${pad}`)
    db.fout = null
    await Pagina(props)
    for (const t of tabellen) {
      db.fout = (tabel) => (tabel === t ? 'canceling statement due to statement timeout' : undefined)
      await assert.rejects(async () => Pagina(props), /timeout/, `${pad}: ${t}`)
    }
  })
}

test('contract buiten de app getekend: niet te lezen bijlagen zijn nooit "nog geen bijlage"', async () => {
  const { GetekendBuitenApp } = require('../app/admin/contracts/[id]/manueel-getekend')
  const { renderToStaticMarkup } = require('react-dom/server') as typeof import('react-dom/server')
  const kaart = (bijlagen: unknown) => renderToStaticMarkup(React.createElement(GetekendBuitenApp, { contractId: CONTRACT, getekend: true, signedAt: null, door: null, notitie: null, bijlagen, heeftOrigineel: false }))
  assert.match(kaart([]), /Nog geen bijlage/)
  assert.match(kaart(null), /konden niet geladen worden/)
  assert.doesNotMatch(kaart(null), /Nog geen bijlage/)
})
