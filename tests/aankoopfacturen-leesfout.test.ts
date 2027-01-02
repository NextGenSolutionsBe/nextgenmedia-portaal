// Aankoopfacturen: kan de app iets even niet lezen of bewaren, dan komt er geen tweede factuur bij, blijft de koppeling met Gmail
// staan en zegt ze eerlijk of een factuur naar Clearfacts vertrok. De rondes over de mailboxen: aankoopfacturen-weigering.test.ts.
// Uitvoeren: npx tsx --test tests/aankoopfacturen-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { db, leegDb, rijen, strengeAi } from './hulp-postgrest'

const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
const GMAIL = ['facturen', 'gmail.test'].join('@'), CLEARFACTS = ['aankoop-1', 'kantoor.clearfacts.be'].join('@')
const mails: any[] = []
const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'server-only' || naam === './gmail') return {}
  if (naam === '@/lib/email') return { sendEmail: async (m: any) => { mails.push(m); return { ok: true, id: 'mail-1' } } }
  return laad.call(this, naam, ...rest)
}
process.env.ANTHROPIC_API_KEY = 'x'
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { bewaarGmail, stuurNaarClearfacts, verwerkOpgeladen } = require('../lib/aankoopfacturen/server') as typeof import('../lib/aankoopfacturen/server')
const admin = createAdminSupabaseClient()

// Uit de opslag komt altijd dezelfde pdf.
const databank = globalThis.fetch
globalThis.fetch = (async (u: any, i: any = {}) => (String(u).includes('/storage/') && (i.method ?? 'GET') === 'GET' ? new Response('%PDF-1.4\n%%EOF\n') : databank(u, i))) as typeof fetch

beforeEach(() => {
  leegDb()
  mails.length = 0
  db.buiten = strengeAi(() => new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ is_factuur: true, zekerheid: 0.95, leverancier: 'Leverancier', factuurnummer: 'F1', klant_btw: 'BE1044961303' }) }] })))
})

test('opladen: niet te zien of de factuur er al staat = niets bewaard, daarna gewoon herkend', async () => {
  // Dezelfde factuur kwam al binnen als een andere pdf.
  rijen('aankoop_facturen').push({ id: 'f0', sha256: 'andere pdf', sleutel: 'leverancier|f1', leverancier: 'Leverancier', factuurnummer: 'F1', status: 'verwerkt' })
  const laadOp = () => verwerkOpgeladen(admin, 'opgeladen/00000000-0000-4000-8000-000000000001-factuur.pdf', 'factuur.pdf', 'Team')
  db.leesfout = (t) => (t === 'aankoop_facturen' ? TIMEOUT : null)
  await assert.rejects(laadOp())
  assert.equal(rijen('aankoop_facturen').length, 1)
  db.leesfout = null
  assert.equal((await laadOp()).dubbel?.factuurnummer, 'F1')
})

test('Gmail opnieuw koppelen: de bewaarde sleutel wordt nooit leeggemaakt', async () => {
  rijen('aankoop_gmail').push({ account_email: GMAIL, access_token: 'oud', refresh_token: 'sleutel' })
  const koppel = (refresh_token: string | null) => bewaarGmail(admin, { account_email: GMAIL, access_token: 'nieuw', refresh_token, token_verloopt_op: '2026-12-25T10:00:00Z' }, 'Team')
  const stand = () => [rijen('aankoop_gmail')[0].access_token, rijen('aankoop_gmail')[0].refresh_token]
  db.leesfout = (t) => (t === 'aankoop_gmail' ? TIMEOUT : null)
  await assert.rejects(koppel(null))
  assert.deepEqual(stand(), ['oud', 'sleutel'])
  // Gaf Google zelf een nieuwe sleutel, dan is de oude niet nodig.
  await koppel('sleutel 2')
  assert.deepEqual(stand(), ['nieuw', 'sleutel 2'])
  db.leesfout = null
  await koppel(null)
  assert.deepEqual(stand(), ['nieuw', 'sleutel 2'])
})

test('Clearfacts: de mail is weg maar niet bewaard = dat zeggen we, nooit "gestuurd" en nooit "probeer opnieuw"', async () => {
  rijen('app_settings').push({ key: 'aankoopfacturen', value: { clearfacts: { bv: { adres: CLEARFACTS } } } })
  rijen('aankoop_facturen').push({ id: 'f1', status: 'te_verwerken', entiteit: 'bv', leverancier: 'Leverancier', factuurnummer: 'F1', pad: 'f1.pdf', clearfacts_status: null })
  const stuur = () => stuurNaarClearfacts(admin, 'f1', { door: 'Team', auto: false })
  // De factuur vastzetten lukt niet: er vertrekt niets.
  db.weiger = (t) => (t === 'aankoop_facturen' ? TIMEOUT : null)
  const niets = await stuur()
  assert.deepEqual([niets.ok, mails.length], [false, 0])
  assert.match(niets.fout!, /Probeer het opnieuw/)
  // De mail vertrekt, maar "verwerkt" kan niet bewaard worden.
  db.weiger = (t, r) => (t === 'aankoop_facturen' && r.status === 'verwerkt' ? TIMEOUT : null)
  const half = await stuur()
  assert.deepEqual([half.ok, mails.length, rijen('aankoop_facturen')[0].status], [false, 1, 'te_verwerken'])
  assert.match(half.fout!, /is naar Clearfacts gemaild.*Stuur ze niet opnieuw/)
})
