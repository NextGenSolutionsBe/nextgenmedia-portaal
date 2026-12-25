// Activatielinks van een klantaccount: één keer een wachtwoord gekozen (of het adres gewijzigd) en geen
// enkele andere link werkt nog (security review, 25 dec 2026). Uitvoeren: npx tsx --test tests/klant-activatie.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

const laad = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load
;(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (naam: unknown, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (/supabase\/server$/.test(String(naam))) return { createAdminSupabaseClient: () => null, cache: (f: unknown) => f }
  return laad.call(this, naam, ...rest)
}

type Rij = Record<string, unknown>
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const tabellen: Record<string, Rij[]> = {}
const accounts: Record<string, string> = {}
let gemaakt = 0

/** Net genoeg van supabase-js: select/insert/update met eq, is en gt. */
function tabel(naam: string) {
  const filters: ((r: Rij) => boolean)[] = []
  let patch: Rij | null = null
  const uit = () => {
    const rijen = (tabellen[naam] ??= []).filter((r) => filters.every((f) => f(r)))
    if (patch) rijen.forEach((r) => Object.assign(r, patch))
    return rijen
  }
  const q = {
    select: () => q,
    update: (p: Rij) => { patch = p; return q },
    insert: async (r: Rij) => { (tabellen[naam] ??= []).push({ id: `${naam}-${tabellen[naam].length + 1}`, gebruikt_op: null, geopend_op: null, ...r }); return { error: null } },
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q },
    is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q },
    gt: (k: string, v: string) => { filters.push((r) => String(r[k]) > v); return q },
    maybeSingle: async () => ({ data: uit()[0] ?? null, error: null }),
    then: (ok: (x: { data: Rij[]; error: null }) => unknown) => Promise.resolve({ data: uit(), error: null }).then(ok),
  }
  return q
}
const admin = {
  from: tabel,
  auth: { admin: {
    getUserById: async (id: string) => ({ data: { user: accounts[id] ? { id, email: accounts[id] } : null } }),
    generateLink: async () => { gemaakt++; return { data: { properties: { hashed_token: 'eenmalig' } }, error: null } },
  } },
}

beforeEach(() => {
  for (const k of Object.keys(tabellen)) delete tabellen[k]
  gemaakt = 0
  accounts.klant = adres('klant'); accounts.ander = adres('ander')
  tabellen.user_roles = [{ user_id: 'klant', role: 'client' }, { user_id: 'ander', role: 'client' }, { user_id: 'team', role: 'admin' }]
})

const stuur = async (wie: string, email: string) => {
  const { maakActivatie } = await import('../lib/klant-account-server')
  return (await maakActivatie(admin, { clientId: 'c1', userId: wie, email, door: null })).url.split('/').pop()!
}
const weigert = (p: Promise<unknown>, status: number) => assert.rejects(p, (e: { status?: number }) => e.status === status)

test('een link werkt voor het adres waar hij naartoe ging', async () => {
  const { wisselActivatie } = await import('../lib/klant-account-server')
  const token = await stuur('klant', ` ${adres('Klant')}`)
  assert.deepEqual(await wisselActivatie(admin, token), { tokenHash: 'eenmalig', email: adres('klant') })
  await weigert(wisselActivatie(admin, 'a'.repeat(43)), 404)
})

test('kreeg het account een ander adres, dan opent de oude link niets meer', async () => {
  const { wisselActivatie } = await import('../lib/klant-account-server')
  const token = await stuur('klant', adres('verkeerd'))
  await weigert(wisselActivatie(admin, token), 410)
  assert.equal(gemaakt, 0, 'er wordt geen eenmalige token gemaakt')
})

test('wachtwoord gekozen: ook een eerdere mail werkt niet meer, die van een ander account wel', async () => {
  const { wisselActivatie, rondActivatieAf } = await import('../lib/klant-account-server')
  const [eerste, tweede, ander] = [await stuur('klant', adres('klant')), await stuur('klant', adres('klant')), await stuur('ander', adres('ander'))]
  assert.equal(await rondActivatieAf(admin, tweede, 'ander'), false, 'enkel de eigenaar kan zijn link afsluiten')
  await wisselActivatie(admin, eerste)
  assert.equal(await rondActivatieAf(admin, tweede, 'klant'), true)
  await weigert(wisselActivatie(admin, eerste), 410)
  await weigert(wisselActivatie(admin, tweede), 410)
  await wisselActivatie(admin, ander)
})

test('wachtwoord of adres door ons gewijzigd: open links vervallen, gebruikte blijven gebruikt', async () => {
  const { wisselActivatie, laatActivatiesVervallen } = await import('../lib/klant-account-server')
  const token = await stuur('klant', adres('klant')), ander = await stuur('ander', adres('ander'))
  tabellen.klant_activaties.push({ id: 'oud', user_id: 'klant', gebruikt_op: '2026-01-01T00:00:00Z', verloopt_op: '2099-01-01T00:00:00Z' })
  await laatActivatiesVervallen(admin, 'klant')
  await weigert(wisselActivatie(admin, token), 410)
  await wisselActivatie(admin, ander)
  assert.equal(tabellen.klant_activaties.find((r) => r.id === 'oud')!.verloopt_op, '2099-01-01T00:00:00Z')
})

test('een link opent nooit een account van het team', async () => {
  const { wisselActivatie } = await import('../lib/klant-account-server')
  accounts.team = adres('team')
  await weigert(wisselActivatie(admin, await stuur('team', adres('team'))), 403)
})
