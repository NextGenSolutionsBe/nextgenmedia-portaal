/**
 * Uitloggen: de pagina laadt echt opnieuw (geen terugknop die nog iets toont), wat het tabblad onthield is weg, en ook
 * als de loginserver niet antwoordt is de sessie uit deze browser.
 * Draaien: npx tsx --test tests/uitloggen.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

let antwoord: () => Promise<{ error: unknown }> = async () => ({ error: null })
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }
const vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  return req === '@/lib/supabase/client' ? { createClient: () => ({ auth: { signOut: () => antwoord() } }) } : vorige.call(this, req, ...rest)
}

async function logUit(signOut: typeof antwoord, twofa: () => Promise<unknown> = async () => Response.json({ ok: true })) {
  antwoord = signOut
  const stappen: string[] = [], gewist: string[] = []
  Object.assign(globalThis, {
    fetch: async (u: string) => { stappen.push(u); return twofa() },
    document: { get cookie() { return 'sb-abc-auth-token.0=x; sb-abc-auth-token.1=y; ngm-bedrijf=alles; sb-abc-auth-token-code-verifier=z' }, set cookie(v: string) { gewist.push(v) } },
    sessionStorage: { clear: () => stappen.push('tabblad leeg') },
    window: { location: { replace: (p: string) => stappen.push(`laadt ${p}`) } },
  })
  const { uitloggen } = await import('../lib/uitloggen')
  await uitloggen()
  return { stappen, gewist }
}

test('eerst de tweede stap weg, dan de login, en de pagina laadt echt opnieuw', async () => {
  const { stappen, gewist } = await logUit(async () => ({ error: null }))
  assert.deepEqual(stappen, ['/api/auth/2fa/logout', 'tabblad leeg', 'laadt /login'])
  assert.deepEqual(gewist, [])
})

test('antwoordt de loginserver niet, dan is de sessie toch uit deze browser', async () => {
  for (const s of [async () => ({ error: new Error('503') }), async () => { throw new Error('geen verbinding') }]) {
    const { stappen, gewist } = await logUit(s as typeof antwoord, async () => { throw new Error('geen verbinding') })
    assert.equal(stappen.at(-1), 'laadt /login')
    assert.deepEqual(gewist, ['sb-abc-auth-token.0=; path=/; max-age=0', 'sb-abc-auth-token.1=; path=/; max-age=0'])
  }
})
