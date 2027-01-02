// Remote control (13 dec 2026): status, koppelcodes, versies, protocol, release-token.
//   npx tsx tests/remote.test.ts
import assert from 'node:assert/strict'
import {
  CODE_TEKENS, codeLeesbaar, duurTekst, isGeldigeCode, isMachineHash, laatstGezienTekst, laptopStatus, maakCode,
  normaliseerCode, opschonenNaam, vergelijkVersie, type ApparaatStand,
} from '../lib/remote/model'
import { TIJD, apparaatUitKanaal, kanaalVoor, leesBericht, tussen01, type AgentPresence } from '../lib/remote/protocol'
import { claimsGeldig } from '../lib/remote/release-regels'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }
const NU = Date.parse('2026-12-13T10:00:00Z')
const ID = '3f2b8a54-1c2d-4e5f-8a9b-0c1d2e3f4a5b'

const stand = (x: Partial<ApparaatStand> = {}): ApparaatStand => ({
  laatst_gezien: new Date(NU - 10_000).toISOString(), remote_aan: true, vergrendeld: false, rechten: { scherm: 'ok', toegankelijkheid: 'ok' }, agent_versie: '0.2.0', ...x,
})
const presence = (x: Partial<AgentPresence> = {}): AgentPresence => ({
  rol: 'agent', remote_aan: true, vergrendeld: false, rechten: { scherm: 'ok', toegankelijkheid: 'ok' }, sessie_id: null,
  versie: '0.2.0', platform: 'mac', schermen: [], update_nodig: false, ...x,
})

test('status: heartbeat jonger dan 45 s = online, ouder = offline', () => {
  assert.equal(laptopStatus(stand(), { nu: NU }), 'klaar')
  assert.equal(laptopStatus(stand({ laatst_gezien: new Date(NU - TIJD.offlineNaMs - 1).toISOString() }), { nu: NU }), 'offline')
  assert.equal(laptopStatus(stand({ laatst_gezien: null }), { nu: NU }), 'offline')
  // Presence (live) telt ook zonder recente heartbeat.
  assert.equal(laptopStatus(stand({ laatst_gezien: null }), { presence: presence(), nu: NU }), 'klaar')
})

test('status: volgorde update, sessie, gepauzeerd, vergrendeld, rechten', () => {
  assert.equal(laptopStatus(stand(), { minimumVersie: '0.3.0', nu: NU }), 'update_nodig')
  assert.equal(laptopStatus(stand(), { presence: presence({ update_nodig: true }), nu: NU }), 'update_nodig')
  assert.equal(laptopStatus(stand(), { actieveSessie: true, nu: NU }), 'in_sessie')
  assert.equal(laptopStatus(stand(), { presence: presence({ sessie_id: ID }), nu: NU }), 'in_sessie')
  // Presence gaat voor de databank: geen sessie live = geen sessie.
  assert.equal(laptopStatus(stand(), { presence: presence(), actieveSessie: true, nu: NU }), 'klaar')
  assert.equal(laptopStatus(stand({ remote_aan: false }), { nu: NU }), 'gepauzeerd')
  assert.equal(laptopStatus(stand(), { presence: presence({ remote_aan: false }), nu: NU }), 'gepauzeerd')
  assert.equal(laptopStatus(stand({ vergrendeld: true }), { nu: NU }), 'vergrendeld')
  assert.equal(laptopStatus(stand({ rechten: { scherm: 'nodig', toegankelijkheid: 'ok' } }), { nu: NU }), 'rechten_nodig')
  assert.equal(laptopStatus(stand(), { presence: presence({ rechten: { scherm: 'ok', toegankelijkheid: 'nodig' } }), nu: NU }), 'rechten_nodig')
  // Windows: rechten 'nvt' zijn in orde.
  assert.equal(laptopStatus(stand({ rechten: { scherm: 'nvt', toegankelijkheid: 'nvt' } }), { nu: NU }), 'klaar')
})

test('versies vergelijken', () => {
  assert.equal(vergelijkVersie('0.2.0', '0.10.0'), -1)
  assert.equal(vergelijkVersie('1.0.0', '1.0.0'), 0)
  assert.equal(vergelijkVersie('v2.1.3', '2.1.2'), 1)
})

test('koppelcode: 8 tekens zonder 0/O/1/I/L, leesbaar met streepje, overtypen mag slordig', () => {
  for (const t of '01IOL') assert.ok(!CODE_TEKENS.includes(t), t)
  const c = maakCode(new Uint8Array([0, 1, 2, 3, 250, 251, 252, 255]))
  assert.equal(c.length, 8)
  assert.ok(isGeldigeCode(c))
  assert.equal(codeLeesbaar('k7qmtxp4'), 'K7QM-TXP4')
  assert.equal(normaliseerCode(' k7qm-txp4 '), 'K7QMTXP4')
  assert.equal(isGeldigeCode(normaliseerCode('K7QM-TXP0')), false)
  assert.equal(isGeldigeCode('K7QM'), false)
  assert.throws(() => maakCode(new Uint8Array(4)))
})

test('invoer van de agent opkuisen', () => {
  assert.equal(opschonenNaam('  MacBook\u0007 Pro\n van  Bram '), 'MacBook Pro van Bram')
  assert.equal(opschonenNaam(''), null)
  assert.equal(opschonenNaam(42), null)
  assert.equal((opschonenNaam('x'.repeat(200)) ?? '').length, 60)
  assert.equal(isMachineHash('a'.repeat(64)), true)
  assert.equal(isMachineHash('A'.repeat(64)), false)
  assert.equal(isMachineHash('abc'), false)
})

test('kanaal en berichten', () => {
  assert.equal(kanaalVoor(ID), `remote:apparaat:${ID}`)
  assert.equal(apparaatUitKanaal(kanaalVoor(ID)), ID)
  assert.equal(apparaatUitKanaal('remote:apparaat:../x'), null)
  assert.equal(apparaatUitKanaal('iets:anders'), null)
  assert.deepEqual(leesBericht('{"e":"mv","x":0.5,"y":0.25}'), { e: 'mv', x: 0.5, y: 0.25 })
  assert.equal(leesBericht('{"x":1}'), null)
  assert.equal(leesBericht('geen json'), null)
  assert.equal(tussen01(-0.2), 0)
  assert.equal(tussen01(1.7), 1)
  assert.equal(tussen01(NaN), 0)
})

test('tekst voor laatst gezien en duur', () => {
  assert.equal(laatstGezienTekst(new Date(NU - 20_000).toISOString(), NU), 'zonet')
  assert.equal(laatstGezienTekst(new Date(NU - 5 * 60_000).toISOString(), NU), '5 min geleden')
  assert.match(laatstGezienTekst(new Date(NU - 3 * 3600_000).toISOString(), NU), /^vandaag \d\d:\d\d$/)
  assert.match(laatstGezienTekst(new Date(NU - 26 * 3600_000).toISOString(), NU), /^gisteren \d\d:\d\d$/)
  assert.equal(laatstGezienTekst(null, NU), 'nog nooit')
  assert.equal(duurTekst(40_000), '40 s')
  assert.equal(duurTekst(12 * 60_000), '12 min')
  assert.equal(duurTekst(65 * 60_000), '1 u 05 min')
})

test('release-token van GitHub: enkel deze repo, de release-workflow en een tag agent-v* of main', () => {
  const nu = 1_800_000_000
  const goed = {
    iss: 'https://token.actions.githubusercontent.com', aud: 'ngm-remote-release', exp: nu + 300, nbf: nu - 5,
    repository: 'NextGenSolutionsBe/nextgenmedia-portaal', ref: 'refs/tags/agent-v0.1.0',
    workflow_ref: 'NextGenSolutionsBe/nextgenmedia-portaal/.github/workflows/remote-agent-release.yml@refs/tags/agent-v0.1.0',
  }
  assert.equal(claimsGeldig(goed, nu), true)
  assert.equal(claimsGeldig({ ...goed, ref: 'refs/heads/main' }, nu), true)
  assert.equal(claimsGeldig({ ...goed, ref: 'refs/heads/feature' }, nu), false)
  assert.equal(claimsGeldig({ ...goed, repository: 'iemand/anders' }, nu), false)
  assert.equal(claimsGeldig({ ...goed, workflow_ref: 'NextGenSolutionsBe/nextgenmedia-portaal/.github/workflows/ci.yml@refs/heads/main' }, nu), false)
  assert.equal(claimsGeldig({ ...goed, aud: 'iets' }, nu), false)
  assert.equal(claimsGeldig({ ...goed, exp: nu - 1 }, nu), false)
  assert.equal(claimsGeldig({ ...goed, iss: 'https://evil.example' }, nu), false)
})

console.log(`\n${n} tests geslaagd`)
