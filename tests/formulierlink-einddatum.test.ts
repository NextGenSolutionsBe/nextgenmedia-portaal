// Een gekozen dag is een Belgische dag, in de winter en in de zomer: een formulierlink werkt tot het einde van
// haar laatste dag, en leads uit een blad tellen vanaf middernacht van hun eerste.
// Uitvoeren: npx tsx --test tests/formulierlink-einddatum.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { afterEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { nepDatabank } from './hulp-databank'
import { linkStatusVan } from '../lib/formulieren/model'
import { nieuwGenoeg } from '../lib/leads/meta-sheet'

const [FORMULIER, LINK] = [1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`)
let t: Record<string, any[]> = {}
const nep: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': { createAdminSupabaseClient: () => nepDatabank(t), requireAdmin: async () => ({ id: 'u' }) },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/leads/meta-leads-server': {},
  '@/lib/bedrijven/afscherming-server': { magKlantKoppelen: async () => true },
  '@/lib/formulieren/server': { formulierGuard: async () => ({ ok: true, actor: { userId: 'u', email: null } }), migratieAntwoord: () => null, nieuwToken: () => 'token', isUuid: (v: unknown) => /^[0-9a-f-]{36}$/.test(String(v)) },
}
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }
const origineel = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : origineel.call(this, req, ...rest) }
const route = require('../app/api/admin/formulieren/[id]/links/route') as typeof import('../app/api/admin/formulieren/[id]/links/route')
const leads = require('../app/api/admin/leads/bronnen/route') as typeof import('../app/api/admin/leads/bronnen/route')

const ctx = { params: Promise.resolve({ id: FORMULIER }) }
/** De bewaarde vervaldatum, of de fout van de route. `begin` = wat er al op de link stond. */
async function zet(methode: 'POST' | 'PATCH', verloopt_op: unknown, begin: string | null = null): Promise<string | null> {
  t = { formulieren: [{ id: FORMULIER, titel: 'Intake' }], formulier_links: methode === 'PATCH' ? [{ id: LINK, formulier_id: FORMULIER, label: null, client_id: null, verloopt_op: begin, eenmalig: false }] : [] }
  const r = await route[methode](new NextRequest('https://app.test/x', { method: methode, body: JSON.stringify({ link_id: LINK, verloopt_op }) }), ctx)
  return r.status === 200 ? t.formulier_links[0].verloopt_op : (await r.json()).error
}
const status = (verloopt_op: string | null, nu: string) => linkStatusVan({ verloopt_op }, { status: 'actief', instellingen: { meerdere_inzendingen: true } }, 0, new Date(nu))
const klok = (nu: string) => mock.timers.enable({ apis: ['Date'], now: new Date(nu) })
afterEach(() => mock.timers.reset())

for (const methode of ['POST', 'PATCH'] as const) {
  test(`${methode}: open tot 23:59 Belgische tijd, winter en zomer`, async () => {
    klok('2026-12-25T10:00:00Z')
    const winter = await zet(methode, '2027-01-15')
    assert.equal(winter, '2027-01-15T22:59:00.000Z')
    assert.equal(status(winter, '2027-01-15T23:30:00+01:00'), 'ok')
    assert.equal(status(winter, '2027-01-16T00:01:00+01:00'), 'verlopen')
    const zomer = await zet(methode, '2027-07-15')
    assert.equal(zomer, '2027-07-15T21:59:00.000Z')
    assert.equal(status(zomer, '2027-07-15T23:30:00+02:00'), 'ok')
    assert.equal(status(zomer, '2027-07-16T00:01:00+02:00'), 'verlopen')
  })

  test(`${methode}: vandaag als laatste dag kan ook 's avonds laat in de winter`, async () => {
    klok('2027-01-15T23:30:00+01:00')
    assert.equal(await zet(methode, '2027-01-15'), '2027-01-15T22:59:00.000Z')
    assert.equal(await zet(methode, '2027-01-14'), 'De vervaldatum ligt in het verleden.')
  })

  test(`${methode}: leeg blijft leeg, een dag die niet bestaat wordt geweigerd`, async () => {
    klok('2026-12-25T10:00:00Z')
    for (const leeg of [null, '']) assert.equal(await zet(methode, leeg, '2027-01-15T22:59:00.000Z'), null)
    for (const fout of ['15/01/2027', '2027-02-30', '2027-13-01', 'morgen']) assert.equal(await zet(methode, fout), 'Ongeldige vervaldatum', fout)
  })
}

test('een link aanpassen zonder de datum te veranderen laat ze exact staan, ook als ze voorbij is', async () => {
  klok('2026-12-25T10:00:00Z')
  assert.equal(await zet('PATCH', '2026-11-20', '2026-11-20T21:59:59.000Z'), '2026-11-20T21:59:59.000Z')
})

test('leads vanaf een dag: vanaf middernacht Belgische tijd, bij een nieuw blad en bij het aanpassen', async () => {
  const stuur = async (body: object) => {
    const r = await leads.POST(new NextRequest('https://app.test/x', { method: 'POST', body: JSON.stringify(body) }))
    assert.equal(r.status, 200, await r.clone().text())
    return t.lead_bronnen[0].vanaf
  }
  const link = `https://docs.google.com/spreadsheets/d/${'a'.repeat(44)}/edit`
  for (const [dag, vanaf] of [['2027-01-15', '2027-01-14T23:00:00.000Z'], ['2027-07-01', '2027-06-30T22:00:00.000Z']]) {
    t = { lead_bronnen: [] }
    assert.equal(await stuur({ actie: 'nieuw', link, vanaf: dag }), vanaf)
    t = { lead_bronnen: [{ id: LINK, vanaf: null }] }
    assert.equal(await stuur({ actie: 'wijzig', id: LINK, vanaf: dag }), vanaf)
  }
  // Een lead van een halfuur na middernacht hoort bij die dag, een van de avond ervoor niet.
  const om = (tijd: string) => nieuwGenoeg({ aangemaakt: new Date(tijd).toISOString() }, t.lead_bronnen[0].vanaf)
  assert.deepEqual([om('2027-07-01T00:30:00+02:00'), om('2027-06-30T23:30:00+02:00')], [true, false])
})
