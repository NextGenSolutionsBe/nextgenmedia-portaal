// Antwoordt de mailprovider niet, of kreeg hij deze mail al, dan staat er een leesbare zin in beeld en nooit de
// technische tekst. Uitvoeren: npx tsx --test tests/mail-provider-teksten.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

console.error = () => {}
process.env.RESEND_API_KEY = 'proef'
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const vorige = M._load
M._load = function (req, ouder, main) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => ({}) }
  return vorige.call(this, req, ouder, main)
}
const { sendEmail } = require('../lib/email') as { sendEmail: (o: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; onzeker?: boolean }> }
const { looptNog, AL_GEKREGEN, GEEN_ANTWOORD } = require('../lib/email-poging') as { looptNog: (r: any) => boolean; AL_GEKREGEN: string; GEEN_ANTWOORD: string }

const echt = globalThis.fetch
afterEach(() => { globalThis.fetch = echt })
const mail = { to: ['jan', 'voorbeeld.test'].join('@'), subject: 'Proef', text: 'Dag' }
const antwoord = (status: number, body: object) => { globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch }

test('geen antwoord: niet zeker of de mail vertrok, en enkel met een vaste sleutel staat er dat nog eens proberen kan', async () => {
  globalThis.fetch = (async () => { throw new TypeError('fetch failed') }) as typeof fetch
  const los = await sendEmail(mail), vast = await sendEmail({ ...mail, idempotencyKey: 'a' })
  assert.deepEqual([los.ok, los.onzeker, los.error], [false, true, GEEN_ANTWOORD])
  assert.deepEqual([vast.ok, vast.onzeker], [false, true])
  assert.match(vast.error!, /er vertrekt geen tweede/)
  assert.ok(!looptNog(los) && !looptNog(vast))
})

test('kreeg de provider de mail al (of is hij er nog mee bezig), dan staat dat er in het Nederlands', async () => {
  for (const message of ['Same idempotency key used with a different request payload.', 'Same idempotency key used while original request is still in progress.']) {
    antwoord(409, { message })
    const r = await sendEmail({ ...mail, idempotencyKey: 'a' })
    assert.deepEqual([r.ok, r.error, looptNog(r)], [false, AL_GEKREGEN, true])
  }
})

test('een echte weigering blijft zeggen waarom, en een gelukte mail blijft gelukt', async () => {
  antwoord(422, { message: 'Invalid to field.' })
  assert.deepEqual(await sendEmail(mail), { ok: false, error: 'Invalid to field.', onzeker: false })
  antwoord(200, { id: 'm1' })
  assert.deepEqual(await sendEmail(mail), { ok: true, id: 'm1' })
})
