/**
 * Beveiligingsmails, logboekregels en tellers lopen na het antwoord verder: de server blijft er wakker voor, en een fout
 * stopt nooit wat al gelukt is.
 * Draaien: npx tsx --test tests/na-antwoord.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { naAntwoord } from '../lib/na-antwoord'

test('het werk wordt aangemeld bij de server, ook een vraag die pas vertrekt als iemand erop wacht', async () => {
  const wacht: Promise<unknown>[] = []
  const sleutel = Symbol.for('@vercel/request-context')
  ;(globalThis as Record<symbol, unknown>)[sleutel] = { get: () => ({ waitUntil: (p: Promise<unknown>) => { wacht.push(p) } }) }
  const fouten: string[] = []
  const vorige = console.error
  console.error = (...x: unknown[]) => { fouten.push(x.join(' ')) }
  try {
    let vertrokken = 0
    // Zoals de databankclient: de vraag vertrekt pas bij .then().
    const lui = { then: (goed: (v: unknown) => void) => { vertrokken++; goed({ error: null }) } } as unknown as PromiseLike<unknown>
    naAntwoord(lui)
    naAntwoord(Promise.reject(new Error('mail weg')), 'beveiligingsmail')
    assert.equal(wacht.length, 2)
    await Promise.all(wacht) // gooit niets
    assert.equal(vertrokken, 1)
    assert.deepEqual(fouten, ['[na antwoord] beveiligingsmail: mail weg'])
  } finally { console.error = vorige; delete (globalThis as Record<symbol, unknown>)[sleutel] }
})

test('buiten Vercel (lokaal, tests) loopt het gewoon door', async () => {
  let klaar = false
  naAntwoord(Promise.resolve().then(() => { klaar = true }))
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(klaar, true)
})

test('geen enkele route laat een beveiligingsmail of een logboekregel los lopen', () => {
  const los: string[] = []
  const loop = (map: string) => {
    for (const x of readdirSync(map, { withFileTypes: true })) {
      const pad = join(map, x.name)
      if (x.isDirectory()) loop(pad)
      else if (/\.tsx?$/.test(x.name)) readFileSync(pad, 'utf8').split('\n').forEach((r, i) => { if (/\bvoid (?:logAudit|stuurBeveiligingsmelding|sendEmail\w*|logPortalAction)\(/.test(r)) los.push(`${pad}:${i + 1}`) })
    }
  }
  loop('app'); loop('lib')
  assert.deepEqual(los, [])
})
