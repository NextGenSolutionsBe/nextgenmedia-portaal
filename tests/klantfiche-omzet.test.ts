// De omzet van een klant op zijn fiche: enkel voor wie Facturen of Financiën mag bekijken (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/klantfiche-omzet.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { maakAdmin, stand } from './hulp-pipeline-nep'
import Module from 'node:module'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

;(globalThis as any).React = React

let modules: string[] = []
const mag = async (m: string, a: string) => (stand.ik === 'baas' || (a === 'bekijken' && modules.includes(m)) ? { userId: stand.ik } : null)
const M = Module as any
const vorige = M._load
M._load = function (req: string, ouder: any, ...rest: unknown[]) {
  if (req === '@/lib/instellingen/laden') return { magIk: mag }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: maakAdmin, getSessionUser: async () => ({ id: stand.ik }), requireAdmin: async () => (stand.ik === 'baas' ? { id: 'baas' } : null), getUserRole: async (u: string) => (u === 'baas' ? 'admin' : undefined), getStaffRow: async () => null }
  if (req === '@/lib/bedrijven/afscherming-server') return { vastVoor: async () => null, magKlantZien: async () => true }
  if (req === '@/lib/algemene-contracten/server') return { contractenVanKlant: async () => [] }
  // Van de fiche zelf telt hier enkel de kaart Omzet; de andere blokken staan leeg, het overzicht test apart.
  const opFiche = String(ouder?.filename).endsWith('/clients/[id]/page.tsx')
  if (opFiche && req === './client-hub') return { ...vorige.call(this, req, ouder, ...rest), ClientHub: () => null }
  // De tegels van het overzicht zijn links die kijken wat je mag openen: die lopen echt mee.
  if ((req.startsWith('@/components/') && req !== '@/components/admin/mijn-modules') || (opFiche && req.startsWith('./'))) return new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : () => null) })
  return vorige.call(this, req, ouder, ...rest)
}
const { ClientHub } = require('../app/admin/clients/[id]/client-hub') as typeof import('../app/admin/clients/[id]/client-hub')
const { default: Fiche } = require('../app/admin/clients/[id]/page') as typeof import('../app/admin/clients/[id]/page')

const tekst = (el: unknown) => renderToStaticMarkup(el as React.ReactElement).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const hub = async () => tekst(await ClientHub({ clientId: 'k' }))
const fiche = async () => tekst(await Fiche({ params: Promise.resolve({ id: 'k' }) }))

beforeEach(() => {
  modules = ['clients']; stand.ik = 'sofie'; stand.faal = () => false
  stand.db = {
    clients: [{ id: 'k', company_name: 'Klant', status: 'actief', created_at: '2026-12-01T10:00:00Z', revenue_value: 777, revenue_type: null }],
    invoices: [{ id: 'f1', client_id: 'k', status: 'verstuurd', amount_excl: 1000 }, { id: 'f2', client_id: 'k', status: 'te_factureren', amount_excl: 234 }],
    contracts: [{ id: 'c1', client_id: 'k', title: 'Contract', status: 'signed', created_at: '2026-12-01T10:00:00Z' }],
  }
})

test('enkel het recht Klanten: geen omzet, geen te versturen, en de facturen worden niet gelezen', async () => {
  const gelezen: string[] = []
  stand.faal = (_modus, tabel) => { gelezen.push(tabel); return false }
  const t = await hub()
  assert.doesNotMatch(t, /€|omzet|te versturen/)
  assert.match(t, /1 contracten · 1 getekend/)
  assert.match(t, /gebruikers/)
  assert.ok(!gelezen.includes('invoices'))
  assert.doesNotMatch(await fiche(), /777|Omzet/)
})

test('een tegel naar een pagina die je niet hebt, is geen link; het blok met gebruikers staat enkel bij een zaakvoerder', async () => {
  const { MijnModules } = require('../components/admin/mijn-modules') as typeof import('../components/admin/mijn-modules')
  const links = async (mag: string[] | null, metGebruikers: boolean) => {
    const html = renderToStaticMarkup(React.createElement(MijnModules, { modules: mag, children: await ClientHub({ clientId: 'k', metGebruikers }) }))
    return { html, naar: [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]) }
  }
  const medewerker = await links(['clients', 'aanvragen'], false)
  assert.deepEqual(medewerker.naar, ['/admin/clients/k#taken', '/admin/aanvragen?klant=k'])
  // De cijfers zelf blijven staan.
  assert.match(tekst(React.createElement('div', { dangerouslySetInnerHTML: { __html: medewerker.html } })), /1 contracten · 1 getekend/)
  assert.doesNotMatch(medewerker.html, /gebruikers/)
  const baas = await links(null, true)
  for (const pad of ['/admin/contracts', '/admin/clients/k#gebruikers', '/admin/services/website', '/admin/aanvragen?klant=k']) assert.ok(baas.naar.includes(pad), pad)
})

test('Facturen of Financiën bekijken, of zaakvoerder: alles zoals het was', async () => {
  for (const [ik, extra] of [['sofie', 'invoices'], ['sofie', 'finance'], ['baas', '']]) {
    stand.ik = ik; modules = ['clients', extra]
    const t = await hub()
    assert.match(t, /1\.234[^0-9]*omzet/, `${ik} ${extra}`)
    assert.match(t, /1 te versturen/)
    assert.match(await fiche(), /Omzet[^0-9]*777/)
  }
})

test('te versturen telt de open facturen, en gefactureerde maanden van een reeks horen bij de omzet', async () => {
  stand.ik = 'baas'
  Object.assign(stand.db, {
    invoices: [
      { id: 'f1', client_id: 'k', status: 'verstuurd', amount_excl: 1000 }, { id: 'f2', client_id: 'k', status: 'te_versturen', amount_excl: 234.5 },
      { id: 'f3', client_id: 'k', status: 'te_versturen', amount_excl: 0 }, { id: 'f4', client_id: 'k', status: 'geannuleerd', amount_excl: 5000 }, { id: 'f5', client_id: 'k', status: 'verstuurd', amount_excl: 9000, kind: 'wam' },
    ],
    recurring_invoices: [{ id: 'r', client_id: 'k' }, { id: 'ander', client_id: 'x' }],
    recurring_invoice_months: [
      { id: 'm1', recurring_id: 'r', month: '2026-11', status: 'verstuurd', amount_excl: 65 }, { id: 'm2', recurring_id: 'r', month: '2026-12', status: 'te_versturen', amount_excl: 65 },
      // Deze maand werd een eigen factuur (f1): die telt daar al.
      { id: 'm3', recurring_id: 'r', month: '2026-10', status: 'verstuurd', amount_excl: 65, invoice_id: 'f1' }, { id: 'm4', recurring_id: 'ander', month: '2026-11', status: 'verstuurd', amount_excl: 700 },
    ],
  })
  const t = await hub()
  assert.match(t, /2 te versturen/)
  assert.match(t, /1\.300[^0-9]*omzet/)
})

test('een open factuur van een contract dat niet getekend is, is nog niet te versturen en geen omzet', async () => {
  stand.ik = 'baas'
  Object.assign(stand.db, {
    contracts: [{ id: 'c1', client_id: 'k', title: 'Contract', status: 'signed' }, { id: 'c2', client_id: 'k', title: 'Nieuw', status: 'sent' }],
    invoices: [['f1', 'c1', 'te_versturen', 100], ['f2', 'c2', 'te_versturen', 5000], ['f3', 'c2', 'verstuurd', 20], ['f4', null, 'te_versturen', 3]]
      .map(([id, contract_id, status, amount_excl]) => ({ id, client_id: 'k', contract_id, status, amount_excl })),
  })
  const t = await hub()
  assert.match(t, /2 te versturen/); assert.match(t, /€\s?123[^0-9]*omzet/)
})

test('zijn de facturen of de maanden even niet te lezen, dan staat er geen bedrag (een te laag bedrag lijkt gewoon juist)', async () => {
  stand.ik = 'baas'
  Object.assign(stand.db, {
    // Gecrediteerd telt niet mee, zoals bij Klantwaarde.
    invoices: [{ id: 'f1', client_id: 'k', status: 'verstuurd', amount_excl: 1000 }, { id: 'f2', client_id: 'k', status: 'gecrediteerd', amount_excl: 5000 }],
    recurring_invoices: [{ id: 'r', client_id: 'k' }], recurring_invoice_months: [{ id: 'm1', recurring_id: 'r', month: '2026-11', status: 'verstuurd', amount_excl: 650 }],
  })
  assert.match(await hub(), /1\.650[^0-9]*omzet/)
  for (const [tabel, teVersturen] of [['invoices', '–'], ['recurring_invoices', '–'], ['recurring_invoice_months', '–']]) {
    stand.faal = (_modus, t) => t === tabel
    const t = await hub()
    assert.match(t, /– omzet/, tabel); assert.match(t, new RegExp(`${teVersturen} te versturen`), tabel)
    assert.match(t, /1 contracten · 1 getekend/, tabel)
  }
})

test('een open maand met een eigen factuur volgt het contract van haar reeks, en een maand zonder eigen bedrag telt voor dat van de reeks', async () => {
  stand.ik = 'baas'
  const met = (status: string) => Object.assign(stand.db, {
    contracts: [{ id: 'c', client_id: 'k', title: 'Hosting', status }],
    invoices: [{ id: 'f1', client_id: 'k', status: 'te_versturen', amount_excl: 300, contract_id: null }],
    recurring_invoices: [{ id: 'r', client_id: 'k', contract_id: 'c', amount_excl: 145 }],
    recurring_invoice_months: [
      { id: 'm1', recurring_id: 'r', month: '2026-12', status: 'te_versturen', amount_excl: null, invoice_id: 'f1' },
      { id: 'm2', recurring_id: 'r', month: '2026-11', status: 'verstuurd', amount_excl: null, invoice_id: null },
    ],
  })
  met('sent')
  assert.match(await hub(), /€\s?145[^0-9]*omzet 0 te versturen/)
  met('signed')
  assert.match(await hub(), /€\s?445[^0-9]*omzet 1 te versturen/)
})
