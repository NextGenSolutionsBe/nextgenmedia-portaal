// Klantapp, website: opslaan wacht op een foto die nog oplaadt, en een mislukte lezing is nooit "nog geen collecties".
// Het echte scherm met de echte route erachter. Uitvoeren: npx tsx --test tests/cms-scherm.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, meldingen } from './hulp-scherm'
import { nepDatabank } from './hulp-databank'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'

let mislukt: string | null = null, live = true
const bewaard: any[] = [], uploads: ((antwoord: Response) => void)[] = []
const items: any[] = []
const velden = [{ id: 'titel', name: 'Titel', type: 'string' }, { id: 'foto', name: 'Foto', type: 'image' }]
const db = nepDatabank({
  clients: [{ id: 'k1', cms_enabled: true }],
  cms_collections: [{ id: 'c1', client_id: 'k1', client_editable: true, framer_collection_id: 'f1', name: 'Projecten', slug: 'projecten', fields: velden, item_count: 0 }],
  cms_items: items,
}, { fout: (tabel) => tabel === mislukt && 'canceling statement due to statement timeout' })
Object.assign(nep, {
  'server-only': {},
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db },
  '@/lib/portal-auth': { requirePortalPermission: async () => ({ ok: true, session: { clientId: 'k1' } }) },
})
const { GET } = require('../app/api/portal/cms/route') as typeof import('../app/api/portal/cms/route')
const { PortalCms } = require('../app/portal/cms/portal-cms') as typeof import('../app/portal/cms/portal-cms')
globalThis.fetch = (async (url: string, init?: any) => {
  if (url.endsWith('/upload')) return new Promise((klaar) => uploads.push(klaar))
  if (url.endsWith('/publish')) return Response.json({ ok: true, summary: {}, published: live, publishWarning: live ? null : 'De website-publicatie is mogelijk niet voltooid.' })
  if (url.endsWith('/item')) { bewaard.push(JSON.parse(init.body)); return Response.json({ ok: true }) }
  return GET()
}) as any
beforeEach(() => { mislukt = null; meldingen.length = bewaard.length = uploads.length = 0 })

test('opslaan kan pas als de foto opgeladen is, en dan zit ze erbij', async () => {
  const s = await open(h(PortalCms))
  await s.klik('Nieuw item')
  const kies = async () => { s.velden().find((v) => v.props.type === 'file')!.props.onChange({ target: { files: [new File(['x'], 'foto.jpg')] } }); await s.rust() }
  await kies()
  await assert.rejects(s.klik('Opslaan'), /staat uit/)
  // Mislukt het opladen, dan kan je weer gewoon verder.
  uploads[0](Response.json({ error: 'Opladen mislukt.' }, { status: 400 }))
  await s.rust()
  assert.deepEqual(meldingen, ['fout: Opladen mislukt.'])
  await kies()
  await assert.rejects(s.klik('Opslaan'), /staat uit/)
  uploads[1](Response.json({ url: 'https://voorbeeld.test/foto.jpg' }))
  await s.rust()
  await s.klik('Opslaan')
  assert.deepEqual(bewaard.map((b) => b.values), [{ foto: 'https://voorbeeld.test/foto.jpg' }])
})

test('raakt de inhoud niet geladen, dan zegt het scherm dat en kan je opnieuw proberen', async () => {
  for (const tabel of ['clients', 'cms_collections', 'cms_items']) {
    mislukt = tabel
    const s = await open(h(PortalCms))
    assert.doesNotMatch(s.tekst(), /nog geen bewerkbare collecties/, tabel)
    mislukt = null
    await s.klik('Opnieuw proberen')
    assert.match(s.tekst(), /Projecten/)
  }
})

test('kwam de website niet live, dan blijft dat staan en kan je nog eens publiceren zonder iets te wijzigen', async () => {
  Object.assign(nep.sonner as any, { toast: { ...(nep.sonner as any).toast, warning: () => {} } })
  live = false
  items.push({ id: 'i1', collection_id: 'c1', framer_item_id: 'f1', slug: 'a', field_data: {}, status: 'synced' })
  const s = await open(h(PortalCms))
  // Nog eens live zetten kan altijd: na herladen, of door een collega, weet het scherm niet meer dat het vorige keer niet lukte.
  await s.klik('Opslaan & publiceren')
  items[0].status = 'dirty'
  const t = await open(h(PortalCms))
  await t.klik('Opslaan & publiceren (1)')
  assert.match(t.tekst(), /mogelijk niet voltooid/)
  items[0].status = 'synced'
  await t.klik('Opslaan & publiceren (1)')
  live = true
  await t.klik('Opslaan & publiceren')
  assert.doesNotMatch(t.tekst(), /mogelijk niet voltooid/)
})
