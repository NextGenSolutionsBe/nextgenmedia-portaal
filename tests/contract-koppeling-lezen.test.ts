// Lukt het lezen van de kaart of deal niet, dan wordt er geen contract aan gehangen.
// Uitvoeren: npx tsx --test tests/contract-koppeling-lezen.test.ts
import Module from 'module'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only' || req === '@/lib/supabase/server') return {}
  // Een gebruiker zonder vast bedrijf.
  if (req === '@/lib/bedrijven/afscherming-server') return { vastVoor: async () => null, magKlantKoppelen: async () => true, magKaartZien: async () => true }
  return origineel.call(this, req, parent, isMain)
}

const A = '00000000-0000-4000-8000-000000000001', B = '00000000-0000-4000-8000-000000000002'

test('kaart of deal niet te lezen: een fout, nooit doorgaan alsof ze niet meer bestaat', async () => {
  const { controleerKoppeling } = await import('../lib/contracten/koppeling-server')
  const nep = (uit: { data: unknown; error: { message: string } | null }) => {
    const q = { select: () => q, eq: () => q, is: () => q, maybeSingle: async () => uit }
    return { from: () => q } as unknown as Parameters<typeof controleerKoppeling>[0]
  }
  const stuk = nep({ data: null, error: { message: 'even niet bereikbaar' } })
  await assert.rejects(controleerKoppeling(stuk, A, { clientId: A, opdrachtId: B }), /even niet bereikbaar/)
  await assert.rejects(controleerKoppeling(stuk, A, { clientId: A, opdrachtId: null, dealId: B }), /even niet bereikbaar/)
  assert.equal(await controleerKoppeling(nep({ data: null, error: null }), A, { clientId: A, opdrachtId: B }), null)
  assert.equal((await controleerKoppeling(nep({ data: { client_id: B }, error: null }), A, { clientId: A, opdrachtId: B }))?.status, 422)
})
