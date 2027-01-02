// Het Pipeline-blok bij een offerte of contract: wie een offerte mag maken, moet ook kunnen kiezen op welke kaart ze komt.
// Met enkel Klanten liep het vast op "Dit kon even niet geladen worden", want de route weigerde.
// Uitvoeren: npx tsx --test tests/opdrachten-keuze-route.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

let rechten: string[] = [], gevraagd: any[] = [], laatste: any = null
const KLANT = '3f2b6c1e-0000-4000-8000-000000000001'
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (/supabase\/server$/.test(req)) return { createAdminSupabaseClient: () => ({}) }
  if (/instellingen\/laden$/.test(req)) return { magIk: async (m: string, a: string) => (rechten.includes(`${m}/${a}`) ? { userId: 'ik' } : null) }
  if (/bedrijven\/afscherming-server$/.test(req)) return { magKaartZien: async () => true, magKlantZien: async () => true }
  if (/opdrachten-keuze-server$/.test(req)) return {
    klantVoorKaart: async (_a: unknown, id: string | null) => (id ? { id, naam: 'Bakkerij Voorbeeld', ontbreekt: [] } : null),
    kaartenVoorKeuze: async (_a: unknown, o: any) => { gevraagd.push({ klant: o.clientId, q: o.q }); return [] },
  }
  return vorige.call(this, req, ...rest)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const { GET } = require('../app/api/admin/opdrachten/keuze/route') as typeof import('../app/api/admin/opdrachten/keuze/route')
const { modulesForApiPath, modulesForPagePath } = require('../lib/staff') as typeof import('../lib/staff')
const vraag = async (vraagstuk: string) => { gevraagd = []; const r = await GET(new NextRequest(`http://x/api/admin/opdrachten/keuze?${vraagstuk}`)); laatste = await r.json(); return [r.status, gevraagd] as const }

test('met enkel Klanten: de klant en zijn kaarten, zonder te zoeken in heel de Pipeline', async () => {
  rechten = ['clients/toevoegen']
  assert.deepEqual(await vraag(`voor=offerte&client=${KLANT}&q=bakker`), [200, [{ klant: KLANT, q: null }]])
  // Het scherm moet weten dat zoeken hier niets doet, anders staat er een zoekveld dat nooit iets vindt.
  assert.equal(laatste.zoeken, false)
  rechten = ['clients/bekijken']
  assert.equal((await vraag(`voor=offerte&client=${KLANT}`))[0], 403)
  rechten = []
  assert.equal((await vraag('voor=offerte'))[0], 403)
})

test('met Offertes, Klantovereenkomsten of de Pipeline: ook zoeken', async () => {
  for (const r of ['offertes/toevoegen', 'contracts/toevoegen', 'opdrachten/bekijken']) {
    rechten = [r]
    assert.deepEqual(await vraag(`voor=offerte&client=${KLANT}&q=bakker`), [200, [{ klant: KLANT, q: 'bakker' }]], r)
    assert.equal(laatste.zoeken, true, r)
  }
})

test('wie het scherm Offerte opmaken mag openen, mag ook de kaarten vragen', () => {
  const api = modulesForApiPath('/api/admin/opdrachten/keuze')!
  for (const m of modulesForPagePath('/admin/offertes/opmaken')!) assert.ok(api.includes(m), m)
})
