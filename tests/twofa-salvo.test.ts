// Tweestapsverificatie: ook een salvo van gelijktijdige foute codes raakt niet voorbij de limiet,
// en juiste codes tellen nog altijd nooit mee (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/twofa-salvo.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { controleerFactor, bevestigSetup, herbevestigAdmin, FOUT_CODE, FOUT_TE_VEEL, type Kern, type TotpRij } from '../lib/twofa/kern'
import { nieuwGeheim, codeVoor } from '../lib/twofa/totp'
import { versleutel } from '../lib/twofa/geheimen'

const A = '11111111-1111-4111-8111-111111111111'
const wacht = () => new Promise((r) => setImmediate(r))

/** Een nagebootste teller zoals rate_limit_hits: elke stap geeft de andere pogingen de kans om ertussen te komen. */
function omgeving() {
  let klok = Date.parse('2026-12-25T10:00:00Z'), nr = 0
  const rijen: { id: number; k: string; t: number }[] = []
  const tel = (k: string, sec: number) => rijen.filter((r) => r.k === k && r.t > klok - sec * 1000).length
  const sleutel = randomBytes(32), geheim = nieuwGeheim()
  const rij: TotpRij = { user_id: A, secret_enc: versleutel(sleutel, geheim), actief: true, geactiveerd_op: null, laatste_stap: null, setup_secret_enc: null, setup_gestart_op: null }
  const kern: Kern = {
    sleutel, nu: () => klok,
    opslag: {
      async lees() { await wacht(); return { ...rij } }, async bewaarSetup() { return true }, async activeer() { return true }, async vervangGeheim() { return true },
      async claimStap(_u, stap) { await wacht(); if (rij.laatste_stap !== null && stap <= rij.laatste_stap) return false; rij.laatste_stap = stap; return true },
      async verwijder() {}, async vervangHerstelcodes() {}, async gebruikHerstelcode() { return false }, async aantalHerstelcodes() { return 0 },
    },
    limiet: async () => true,
    kijk: async (k, limiet, sec) => { await wacht(); return tel(k, sec) < limiet },
    tel: async () => assert.fail('met plekken wordt er niet nog eens geteld'),
    reserveer: async (k, limiet, sec) => { await wacht(); const id = ++nr; rijen.push({ id, k, t: klok }); await wacht(); if (tel(k, sec) > limiet) { rijen.splice(rijen.findIndex((r) => r.id === id), 1); return null } return id },
    geefVrij: async (ids) => { for (const id of ids) { const i = rijen.findIndex((r) => r.id === id); if (i >= 0) rijen.splice(i, 1) } },
  }
  return { kern, geheim, rij, rijen, nu: () => klok, tik: (sec: number) => { klok += sec * 1000 } }
}
const juist = (o: ReturnType<typeof omgeving>) => codeVoor(o.geheim, o.nu())
const fout = (o: ReturnType<typeof omgeving>) => { const goed = new Set([-3, -2, -1, 0, 1, 2, 3].map((d) => codeVoor(o.geheim, o.nu() + d * 30_000))); let c = '000000', n = 0; while (goed.has(c)) c = String(++n).padStart(6, '0'); return c }

test('honderd gelijktijdige foute codes: hoogstens vijf worden nagekeken', async () => {
  const o = omgeving()
  const uit = await Promise.all(Array.from({ length: 100 }, () => controleerFactor(o.kern, A, { code: fout(o) })))
  const nagekeken = uit.filter((r) => !r.ok && r.fout === FOUT_CODE).length
  assert.ok(nagekeken <= 5, `${nagekeken} nagekeken`)
  assert.ok(uit.every((r) => !r.ok)); assert.ok(uit.filter((r) => !r.ok && r.fout === FOUT_TE_VEEL).length >= 95)
})

test('na elkaar: vijf foute codes mogen, de zesde niet, en na vijf minuten weer wel', async () => {
  const o = omgeving()
  for (let i = 0; i < 5; i++) assert.equal((await controleerFactor(o.kern, A, { code: fout(o) }) as { fout: string }).fout, FOUT_CODE)
  assert.equal((await controleerFactor(o.kern, A, { code: juist(o) }) as { fout: string }).fout, FOUT_TE_VEEL)
  o.tik(301); assert.equal((await controleerFactor(o.kern, A, { code: juist(o) })).ok, true)
})

test('juiste codes laten niets achter, ook niet na elkaar of samen met een fout wachtwoord', async () => {
  const o = omgeving()
  for (let i = 0; i < 12; i++) { assert.equal((await controleerFactor(o.kern, A, { code: juist(o) })).ok, true); o.tik(30) }
  assert.equal(o.rijen.length, 0)
  assert.equal((await herbevestigAdmin(o.kern, A, { wachtwoordOk: false, code: juist(o) })).ok, false)
  assert.equal(o.rijen.length, 1, 'enkel het foute wachtwoord telt')
})

test('een geweigerde poging verlengt de wachttijd niet, een storing geeft de plek terug', async () => {
  const o = omgeving()
  for (let i = 0; i < 5; i++) await controleerFactor(o.kern, A, { code: fout(o) })
  const na = o.rijen.length
  for (let i = 0; i < 10; i++) await controleerFactor(o.kern, A, { code: fout(o) })
  assert.equal(o.rijen.length, na)
  const p = omgeving(); p.kern.opslag.lees = async () => { throw new Error('databank weg') }
  await assert.rejects(controleerFactor(p.kern, A, { code: '123456' })); assert.equal(p.rijen.length, 0)
})

test('zonder lopende instelling telt een code niet mee', async () => {
  const o = omgeving(); o.rij.actief = false
  assert.equal((await bevestigSetup(o.kern, A, '123456')).ok, false); assert.equal(o.rijen.length, 0)
})
