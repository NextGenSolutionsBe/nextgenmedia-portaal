// Social media in de admin: lukt het lezen niet, dan krijg je de foutpagina met "Opnieuw proberen" (app/admin/error.tsx)
// en nooit een lege kalender. Uitvoeren: npx tsx --test tests/contentkalender-pagina.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import * as React from 'react'
import { nepDatabank } from './hulp-databank'

const U = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
let mislukt: string | null = null
const db = nepDatabank({
  clients: [{ id: U(1), company_name: 'Atelier' }, { id: U(2), company_name: 'Bakkerij' }, { id: U(3), company_name: 'Zonder social media' }],
  client_services: [{ client_id: U(1), service_slug: 'social-media', active: true }],
  social_content_items: [1, 2, 2].map((klant, i) => ({ id: `p${i}`, client_id: U(klant), planned_date: '2027-01-10', platforms: ['instagram'] })),
  social_content_interne_notities: [{ item_id: 'p1', notitie: 'Eerst bellen' }],
}, { fout: (tabel) => tabel === mislukt && 'canceling statement due to statement timeout' })
const Scherm = () => null
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db },
  '@/lib/bedrijven/pagina-blok': { bedrijfBlok: async () => null },
  './social-media-admin': { SocialMediaAdmin: Scherm },
}
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, origineel = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : origineel.call(this, req, ...rest) }
;(globalThis as any).React = React
const { default: Pagina } = require('../app/admin/services/social-media/page') as typeof import('../app/admin/services/social-media/page')

/** Wat de pagina aan het scherm geeft: de klanten in het menu, de gekozen klant en hoeveel posts. */
async function open(client?: string) {
  const zoek = (x: any): any => (Array.isArray(x) ? x.map(zoek).find(Boolean) : x?.type === Scherm ? x.props : x?.props && zoek(x.props.children))
  const p = zoek(await Pagina({ searchParams: Promise.resolve({ client }) }))
  posts = p.initialItems
  return [p.clients.map((c: any) => c.company_name), p.initialClientId, p.initialItems.length]
}
let posts: any[] = []

test('de kalender opent met de posts van de gekozen klant, zonder (geldige) keuze die van de eerste', async () => {
  const menu = ['Atelier', 'Bakkerij']
  assert.deepEqual(await open(U(2)), [menu, U(2), 2])
  assert.deepEqual(await open(), [menu, U(1), 1])
  assert.deepEqual(await open('onbekend'), [menu, U(1), 1])
})

test('raakt er iets niet gelezen, dan geeft de pagina een fout in plaats van een lege kalender', async () => {
  for (mislukt of ['social_content_items', 'clients', 'client_services']) {
    await assert.rejects(open(U(2)), /timeout/, mislukt)
    await assert.rejects(open(), /timeout/, mislukt)
  }
})

test('de interne notitie staat er meteen bij; is ze niet te lezen, dan opent de pagina niet met een leeg vak', async () => {
  mislukt = null
  await open(U(2))
  assert.deepEqual(posts.map((p) => [p.id, p.interne_notitie]), [['p1', 'Eerst bellen'], ['p2', null]])
  mislukt = 'social_content_interne_notities'
  await assert.rejects(open(U(2)), /timeout/)
})
