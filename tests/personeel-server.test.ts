// Personeel op de server: koppelen op e-mailadres, op non-actief, tweede stap, meldingen, tarieven,
// beslissingen, nakijken en vertrek (security review, 25 dec 2026).
//   npx tsx --test tests/personeel-server.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { enigeOpEmail, magOpEmailKoppelen } from '../lib/personeel/koppel-regels'
import { leesControleRef } from '../lib/team/controle-ref'

type Rij = Record<string, unknown>
type Db = Record<string, Rij[]>
const mail = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// ── Een kleine nagebootste databank: ilike met echte jokers, hoogstens 1000 rijen per vraag ──
const jokers = (p: string) => new RegExp(`^${p.replace(/\\([\\%_])|([.+?^${}()|[\]])|(\*|%)|(_)|(\\)/g, (_h, esc, gewoon, veel, een) => (esc ? `\\u${esc.charCodeAt(0).toString(16).padStart(4, '0')}` : gewoon ? `\\${gewoon}` : veel ? '.*' : een ? '.' : '\\\\'))}$`, 'i')
let db: Db = {}
let faal: string[] = []
let voorUpdate: ((tabel: string) => void) | null = null
let vragen: string[] = []
function maakAdmin() {
  return {
    from(tabel: string) {
      const filters: ((r: Rij) => boolean)[] = []
      let modus: 'select' | 'update' | 'delete' | 'insert' = 'select'
      let waarden: Rij = {}, hoofd = false, van = 0, tot = 999, eenRij = false
      const q = {
        select(_k?: string, o?: { head?: boolean }) { hoofd = !!o?.head; return q },
        eq(k: string, v: unknown) { filters.push((r) => (k.includes('.') ? (db[k.split('.')[0]] ?? []).some((x) => x.item_id === r.id && x[k.split('.')[1]] === v) : r[k] === v)); return q },
        is(k: string, v: unknown) { filters.push((r) => (r[k] ?? null) === v); return q },
        in(k: string, vs: unknown[]) { filters.push((r) => vs.includes(r[k])); return q },
        not(k: string) { filters.push((r) => (r[k] ?? null) !== null); return q },
        ilike(k: string, p: string) { const re = jokers(p); filters.push((r) => re.test(String(r[k] ?? ''))); return q },
        order() { return q },
        limit(n: number) { tot = Math.min(999, n - 1); return q },
        range(a: number, b: number) { van = a; tot = Math.min(b, a + 999); return q },
        update(v: Rij) { modus = 'update'; waarden = v; return q },
        delete() { modus = 'delete'; return q },
        insert(v: Rij) { modus = 'insert'; waarden = v; return q },
        maybeSingle() { eenRij = true; return q },
        single() { eenRij = true; return q },
        uitvoer(): { data: unknown; error: { message: string } | null; count: number | null } {
          vragen.push(`${modus}:${tabel}`)
          const i = faal.indexOf(`${modus}:${tabel}`)
          if (i >= 0) { faal.splice(i, 1); return { data: null, error: { message: 'kapot' }, count: null } }
          if (modus === 'update') voorUpdate?.(tabel)
          const rijen = db[tabel] ?? (db[tabel] = [])
          const raak = rijen.filter((r) => filters.every((f) => f(r)))
          let uit: Rij[]
          if (modus === 'insert') {
            if (waarden.verzend_sleutel && rijen.some((r) => r.verzend_sleutel === waarden.verzend_sleutel)) return { data: null, error: { message: 'duplicate key' }, count: null }
            const r = { id: `n${rijen.length + 1}`, ...(tabel === 'nakijk_aanvragen' ? { status: 'wacht' } : {}), ...waarden }; rijen.push(r); uit = [r]
          } else if (modus === 'update') { raak.forEach((r) => Object.assign(r, waarden)); uit = raak }
          else if (modus === 'delete') { db[tabel] = rijen.filter((r) => !raak.includes(r)); uit = raak }
          else uit = raak.slice(van, tot + 1)
          if (hoofd) return { data: null, error: null, count: raak.length }
          if (eenRij) return uit.length > 1 ? { data: null, error: { message: 'meer dan een rij' }, count: null } : { data: uit[0] ? { ...uit[0] } : null, error: null, count: null }
          return { data: uit.map((r) => ({ ...r })), error: null, count: null }
        },
        then(ok: (v: unknown) => unknown, nok?: (e: unknown) => unknown) { return Promise.resolve().then(() => q.uitvoer()).then(ok, nok) },
      }
      return q
    },
    auth: { admin: {
      async updateUserById() { return banFout ? { data: { user: null }, error: { message: 'even niet' } } : { data: { user: {} }, error: null } },
      async getUserById() { return { data: { user: { banned_until: gebandTot } } } },
    } },
  }
}

let gebruiker: { id: string; email: string } | null = null
let tweedeStap = true, uitgelogd = true, beheerder: Rij | null = null, banFout = false, gebandTot: string | null = null
let mails: string[] = [], ingetrokken: string[] = [], audits: string[] = []
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const laad = M._load
const nep: Record<string, unknown> = {
  'server-only': {},
  react: { cache: (f: unknown) => f },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => maakAdmin(), getSessionUser: async () => gebruiker },
  '@/lib/twofa/server': { tweedeStapVoltooid: async () => tweedeStap, trekAlleSessiesIn: async (id: string) => { ingetrokken.push(id); return uitgelogd } },
  '@/lib/instellingen/laden': { magIk: async () => beheerder, leesPersoon: async () => null, leesInstellingen: async () => ({ werking: STANDAARD_WERKING }) },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async (o: { subject: string }) => { mails.push(o.subject); return { ok: true, id: 'x' } } },
  '@/lib/audit': { logAudit: async (a: { action: string }) => { audits.push(a.action) } },
  '@/lib/agenda/app-taken-server': { maakAppTaak: async () => null },
}
M._load = function (req: string, parent: unknown, isMain: boolean) { return req in nep ? nep[req] : laad.call(this, req, parent, isMain) }
/* eslint-disable @typescript-eslint/no-require-imports */
const { STANDAARD_WERKING } = require('../lib/werking/instellingen') as typeof import('../lib/werking/instellingen')
const P = require('../lib/personeel/server') as typeof import('../lib/personeel/server')
const K = require('../lib/personeel/koppeling') as typeof import('../lib/personeel/koppeling')
const T = require('../lib/team/medewerkers-server') as typeof import('../lib/team/medewerkers-server')
const N = require('../lib/team/nakijken-server') as typeof import('../lib/team/nakijken-server')
const R = require('../lib/team/rollen-server') as typeof import('../lib/team/rollen-server')
const A = require('../app/api/admin/personeel/[id]/account/route') as typeof import('../app/api/admin/personeel/[id]/account/route')
/* eslint-enable @typescript-eslint/no-require-imports */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const admin = () => maakAdmin() as any

beforeEach(() => {
  db = {}; faal = []; voorUpdate = null; gebruiker = null; tweedeStap = true; banFout = false; gebandTot = null
  mails = []; ingetrokken = []; audits = []; vragen = []; uitgelogd = true; beheerder = null
})
const dossier = (over: Rij = {}): Rij => ({ id: 'd1', voornaam: 'Jan', achternaam: 'Peeters', email: mail('jan.peeters'), auth_user_id: null, actief: true, account_status: 'geen', ...over })

test('regels: enkel exact hetzelfde adres, en nooit voor een klant of partner', () => {
  assert.equal(enigeOpEmail([{ email: mail('jan.peeters') }], mail('jan_peeters')), null)
  assert.ok(enigeOpEmail([{ email: ` ${mail('Jan.Peeters')} ` }], mail('jan.peeters')))
  assert.equal(enigeOpEmail([{ email: mail('a') }, { email: mail('A') }], mail('a')), null)
  assert.equal(enigeOpEmail([{ email: null }], null), null)
  assert.deepEqual([undefined, null, 'admin', 'client', 'freelancer'].map(magOpEmailKoppelen), [true, true, true, false, false])
})

test('koppelen: een adres met een joker neemt nooit het dossier van iemand anders', async () => {
  for (const naam of ['jan_peeters', 'jan%', 'jan*']) {
    db = { personeel: [dossier()], user_roles: [], staff_members: [] }
    gebruiker = { id: 'vreemd', email: mail(naam) }
    assert.equal(await P.leesTeamLid(), null, naam)
    assert.equal(db.personeel[0].auth_user_id, null, naam)
  }
})

test('koppelen: het eigen adres wel, ook met hoofdletters in het dossier of een underscore', async () => {
  db = { personeel: [dossier({ email: mail('Jan.Peeters') })], user_roles: [], staff_members: [] }
  gebruiker = { id: 'jan', email: mail('jan.peeters') }
  assert.equal((await P.leesTeamLid())?.auth_user_id, 'jan')
  assert.equal(db.personeel[0].account_status, 'actief')
  db = { personeel: [dossier({ email: mail('an_b') }), dossier({ id: 'd2', email: mail('anxb') })], user_roles: [], staff_members: [] }
  gebruiker = { id: 'an', email: mail('an_b') }
  assert.equal((await P.leesTeamLid())?.id, 'd1')
})

test('koppelen: een klant met hetzelfde adres niet, een beheerder wel; rol onleesbaar = niet', async () => {
  db = { personeel: [dossier()], user_roles: [{ user_id: 'x', role: 'client' }], staff_members: [] }
  gebruiker = { id: 'x', email: mail('jan.peeters') }
  assert.equal(await P.leesTeamLid(), null)
  assert.equal(db.personeel[0].auth_user_id, null)
  faal = ['select:user_roles']
  db.user_roles = []
  assert.equal(await P.leesTeamLid(), null)
  assert.equal(db.personeel[0].auth_user_id, null)
  db.user_roles = [{ user_id: 'x', role: 'admin' }]
  assert.equal((await P.leesTeamLid())?.id, 'd1')
})

test('koppelen: een ander verzoek van dezelfde persoon was net voor', async () => {
  db = { personeel: [dossier()], user_roles: [], staff_members: [] }
  gebruiker = { id: 'jan', email: mail('jan.peeters') }
  voorUpdate = () => { db.personeel[0].auth_user_id = 'jan' }
  assert.equal((await P.leesTeamLid())?.id, 'd1')
  db = { personeel: [dossier()], user_roles: [], staff_members: [] }
  voorUpdate = () => { db.personeel[0].auth_user_id = 'iemand anders' }
  assert.equal(await P.leesTeamLid(), null)
})

test('op non-actief als werknemer: geen Mijn werk meer; zonder werknemersrij verandert er niets', async () => {
  db = { personeel: [dossier({ auth_user_id: 'jan', account_status: 'actief' })], user_roles: [], staff_members: [{ auth_user_id: 'jan', active: false }] }
  gebruiker = { id: 'jan', email: mail('jan.peeters') }
  assert.equal(await P.leesTeamLid(), null)
  db.staff_members[0].active = true
  assert.equal((await P.leesTeamLid())?.id, 'd1')
  db.staff_members = []
  assert.equal((await P.leesTeamLid())?.id, 'd1')
  // Een oude, inactieve werknemersrij sluit een beheerder niet buiten.
  db.staff_members = [{ auth_user_id: 'jan', active: false }]; db.user_roles = [{ user_id: 'jan', role: 'admin' }]
  assert.equal((await P.leesTeamLid())?.id, 'd1')
})

test('tweede stap: verplicht voor beheerders en werknemers, niet voor wie enkel een dossier heeft', async () => {
  db = { personeel: [dossier({ auth_user_id: 'jan', account_status: 'actief' })], user_roles: [], staff_members: [{ auth_user_id: 'jan', active: true }] }
  gebruiker = { id: 'jan', email: mail('jan.peeters') }
  tweedeStap = false
  const g = await P.eisTeamLid()
  assert.equal(g.ok, false)
  if (!g.ok) assert.equal(g.response.status, 401)
  tweedeStap = true
  assert.equal((await P.eisTeamLid()).ok, true)
  tweedeStap = false
  db.staff_members = []
  assert.equal((await P.eisTeamLid()).ok, true)
  db.user_roles = [{ user_id: 'jan', role: 'admin' }]
  assert.equal((await P.eisTeamLid()).ok, false)
})

test('koppeling met Werknemers: exact op e-mailadres', async () => {
  db = { personeel: [dossier()], staff_members: [{ id: 's1', auth_user_id: 'an', email: mail('jan.peeters'), verwijderd_at: null }] }
  assert.equal((await K.internAccount(admin(), { auth_user_id: null, email: mail('jan_peeters') })).kandidaat, null)
  assert.equal((await K.internAccount(admin(), { auth_user_id: null, email: mail('Jan.Peeters') })).kandidaat?.id, 's1')
  assert.equal((await K.dossierVoorWerknemer(admin(), { id: 's2', auth_user_id: 'y', email: mail('jan_peeters'), name: 'Jan P' }, null))?.nieuw, true)
  assert.equal(db.personeel[0].auth_user_id, null)
  assert.deepEqual(await K.dossierVoorWerknemer(admin(), { id: 's1', auth_user_id: 'an', email: mail('jan.peeters'), name: 'Jan' }, null), { id: 'd1', nieuw: false })
})

test('melding enkel per mail: dezelfde herinnering vertrekt één keer', async () => {
  const zet = (inapp: boolean, email: boolean) => { db = { app_settings: [{ key: 'personeel_meldingen', value: { documenten: { inapp, email } } }], personeel: [dossier()], personeel_meldingen: [], email_messages: [] }; mails = [] }
  const m = { personeel_id: 'd1', event: 'documenten' as const, titel: 'Vervalt', sleutel: 'doc:1' }
  zet(false, true)
  await P.meld(admin(), m); await P.meld(admin(), m)
  assert.equal(mails.length, 1)
  assert.equal(db.email_messages[0].status, 'sent')
  assert.equal(db.personeel_meldingen.length, 0, 'in de app staat uit')
  await P.meld(admin(), { ...m, sleutel: undefined }); await P.meld(admin(), { ...m, sleutel: undefined })
  assert.equal(mails.length, 3, 'zonder sleutel zoals vroeger')
  zet(true, true)
  await P.meld(admin(), m)
  assert.deepEqual([mails.length, db.email_messages.length, db.personeel_meldingen.length], [1, 0, 1])
  zet(false, false)
  await P.meld(admin(), m)
  assert.deepEqual([mails.length, db.email_messages.length], [0, 0])
})

test('tarief: mislukt het toevoegen, dan loopt het vorige gewoon door', async () => {
  db = { personeel_tarieven: [{ id: 't1', personeel_id: 'd1', geldig_vanaf: '2026-01-01', geldig_tot: null }] }
  const bestaand = await P.laadTarievenStrikt(admin(), 'd1')
  const af = [{ id: 't1', geldig_tot: '2026-12-31' }], rij = { personeel_id: 'd1', geldig_vanaf: '2027-01-01' }
  faal = ['insert:personeel_tarieven']
  await assert.rejects(P.voegTariefToe(admin(), bestaand, af, rij))
  assert.equal(db.personeel_tarieven[0].geldig_tot, null)
  assert.ok((await P.voegTariefToe(admin(), bestaand, af, rij)).id)
  assert.equal(db.personeel_tarieven[0].geldig_tot, '2026-12-31')
  faal = ['select:personeel_tarieven']
  await assert.rejects(P.laadTarievenStrikt(admin(), 'd1'))
})

test('tarief weghalen: niet kunnen tellen = niet weghalen', async () => {
  const zet = () => { db = { personeel_tarieven: [{ id: 't1', geldig_tot: '2026-12-31' }, { id: 't2', geldig_tot: null }], personeel_sessies: [] } }
  zet(); faal = ['select:personeel_sessies']
  await assert.rejects(P.verwijderTarief(admin(), 't2', 't1'))
  assert.equal(db.personeel_tarieven.length, 2)
  zet(); faal = ['delete:personeel_tarieven']
  await assert.rejects(P.verwijderTarief(admin(), 't2', 't1'))
  assert.equal(db.personeel_tarieven[0].geldig_tot, '2026-12-31', 'de vorige gaat pas open als de laatste weg is')
  zet(); db.personeel_sessies = [{ id: 's', tarief_id: 't2' }]
  assert.equal(await P.verwijderTarief(admin(), 't2', 't1'), 'in_gebruik')
  zet()
  assert.equal(await P.verwijderTarief(admin(), 't2', 't1'), 'ok')
  assert.deepEqual(db.personeel_tarieven, [{ id: 't1', geldig_tot: null }])
})

const ik = { userId: 'z', isAdmin: true, naam: 'An Baas', email: null }
const verlof = (over: Rij = {}): Rij => ({ id: u(1), personeel_id: 'd1', soort: 'verlof', van: '2099-01-05', tot: '2099-01-06', status: 'aangevraagd', goedkeurder_user_id: null, ...over })

test('verlof: een mislukte of ingehaalde beslissing geeft geen melding', async () => {
  const zet = (r: Rij) => { db = { personeel_afwezigheid: [r], personeel: [dossier()], personeel_meldingen: [] }; audits = []; voorUpdate = null }
  zet(verlof()); faal = ['update:personeel_afwezigheid']
  await assert.rejects(T.beslisVerlof(admin(), ik, { id: u(1), goedkeuren: true }))
  assert.deepEqual([db.personeel_meldingen.length, audits.length], [0, 0])
  zet(verlof()); voorUpdate = () => { db.personeel_afwezigheid[0].status = 'ingetrokken' }
  await assert.rejects(T.beslisVerlof(admin(), ik, { id: u(1), goedkeuren: true }), /intussen gewijzigd/)
  assert.equal(db.personeel_meldingen.length, 0)
  // Dubbele klik: dezelfde beslissing, geen fout en geen tweede melding.
  zet(verlof()); voorUpdate = () => { db.personeel_afwezigheid[0].status = 'goedgekeurd' }
  assert.deepEqual(await T.beslisVerlof(admin(), ik, { id: u(1), goedkeuren: true }), { status: 'goedgekeurd' })
  assert.equal(db.personeel_meldingen.length, 0)
  zet(verlof())
  assert.deepEqual(await T.beslisVerlof(admin(), ik, { id: u(1), goedkeuren: true }), { status: 'goedgekeurd' })
  assert.equal(db.personeel_meldingen.length, 1)
})

test('verlof intrekken overschrijft geen beslissing van net ervoor', async () => {
  db = { personeel_afwezigheid: [verlof()] }
  voorUpdate = () => { db.personeel_afwezigheid[0].status = 'afgekeurd' }
  await assert.rejects(T.trekVerlofIn(admin(), { id: 'd1' }, u(1)), /intussen gewijzigd/)
  assert.equal(db.personeel_afwezigheid[0].status, 'afgekeurd')
  db = { personeel_afwezigheid: [verlof({ status: 'goedgekeurd' })] }; voorUpdate = null
  await T.trekVerlofIn(admin(), { id: 'd1' }, u(1))
  assert.equal(db.personeel_afwezigheid[0].status, 'ingetrokken')
})

test('nakijken: de sleutel moet bij de soort horen', () => {
  assert.deepEqual(leesControleRef('media_content', `content:${u(1)}:2027-01`), { wat: 'content', clientId: u(1), maand: '2027-01' })
  for (const [s, r] of [['media_content', `content:${u(1)}:2027-13`], ['media_content', `audit:${u(1)}`], ['solutions_audit', `workflow:${u(1)}`], ['media_oplevering', `workflow:${u(1)}`], ['solutions_oplevering', 'workflow:onbekend'], ['solutions_audit', 5]] as const) assert.equal(leesControleRef(s, r), null, String(r))
  assert.equal(leesControleRef('solutions_oplevering', `workflow:${u(1)}`)?.wat, 'workflow')
  assert.equal(leesControleRef('solutions_oplevering', `oplevering:${u(1)}`)?.wat, 'oplevering')
})

test('nakijken: titel en link komen uit het werk zelf', async () => {
  db = {
    clients: [{ id: u(1), company_name: 'Klant B' }], ngs_deals: [{ id: u(2), bedrijf: 'Acme' }], ngs_workflows: [{ id: u(3), naam: 'Mails', project_id: u(9) }],
    oplevering_versies: [{ id: u(4), oplevering_id: u(5) }], opleveringen: [{ id: u(5), titel: 'Reel', bedrijf: 'nextgenmedia' }], nakijk_aanvragen: [],
  }
  assert.deepEqual(await N.controleUitRef(admin(), 'media_content', `content:${u(1)}:2027-01`), { soort: 'media_content', ref: `content:${u(1)}:2027-01`, titel: 'Contentkalender Klant B, januari 2027', href: `/admin/services/social-media?client=${u(1)}` })
  assert.equal((await N.controleUitRef(admin(), 'solutions_audit', `audit:${u(2)}`))?.titel, 'Auditrapport Acme')
  assert.equal((await N.controleUitRef(admin(), 'solutions_oplevering', `workflow:${u(3)}`))?.href, `/admin/nextgensolutions/levering?project=${u(9)}`)
  assert.deepEqual(await N.controleUitRef(admin(), 'media_oplevering', `oplevering:${u(4)}`), { soort: 'media_oplevering', ref: `oplevering:${u(4)}`, titel: 'Reel', href: `/admin/opleveringen?oplevering=${u(5)}` })
  assert.equal(await N.controleUitRef(admin(), 'solutions_oplevering', `oplevering:${u(4)}`), null, 'een oplevering van Media hoort niet bij Solutions')
  assert.equal(await N.controleUitRef(admin(), 'solutions_audit', `audit:${u(8)}`), null)
  await assert.rejects(T.vraagControle(admin(), ik, null), /Wat moet nagekeken worden/)
  const c = await N.controleUitRef(admin(), 'solutions_audit', `audit:${u(2)}`)
  const a = await T.vraagControle(admin(), ik, c), b = await T.vraagControle(admin(), ik, c)
  assert.equal(a.id, b.id)
})

test('de weigering (409) en de aanvraag geven precies hetzelfde werk', async () => {
  db = { clients: [{ id: u(1), company_name: 'Klant B' }], user_roles: [], personeel: [dossier({ auth_user_id: 'jan', groeifase: 'start' })], nakijk_aanvragen: [], nakijk_terugzettingen: [] }
  const w = await N.contentMaandenControle(admin(), 'jan', u(1), ['2027-02'])
  assert.ok(w?.body.controle)
  assert.deepEqual(await N.controleUitRef(admin(), w!.body.controle!.soort, w!.body.controle!.ref), w!.body.controle)
})

test('vertrek: een geweigerde blokkering heet niet "geblokkeerd", en open sessies stoppen', async () => {
  const zet = () => { db = { staff_members: [{ id: 's1', auth_user_id: 'jan', email: null, active: true }], ag_personen: [], personeel: [], onboarding_stappen: [] }; ingetrokken = [] }
  const o = { eind_datum: null, notitie: null, blokkeren: true, icalIntrekken: false }
  zet(); banFout = true
  assert.deepEqual(await R.offboarden(admin(), 's1', o, 'An', 'z'), [R.BLOKKEREN_MISLUKT])
  assert.equal(db.staff_members[0].active, false)
  assert.deepEqual(ingetrokken, ['jan'])
  assert.equal((await R.offboardingVan(admin(), 's1')).stand.login, true, 'het scherm zegt dat inloggen nog kan')
  zet(); banFout = false
  assert.deepEqual(await R.offboarden(admin(), 's1', o, 'An', 'z'), ['login geblokkeerd'])
  gebandTot = '2099-01-01T00:00:00Z'
  assert.equal((await R.offboardingVan(admin(), 's1')).stand.login, false)
  zet()
  await R.offboarden(admin(), 's1', { ...o, blokkeren: false }, 'An', 'z')
  assert.deepEqual([ingetrokken.length, db.staff_members[0].active], [0, true])
})

test('vertrek: alle open taken, ook bij meer dan 1000 toewijzingen', async () => {
  db = { staff_members: [{ id: 's1', auth_user_id: 'jan', email: null, active: true }], ag_personen: [{ id: 'p', user_id: 'jan' }], personeel: [], onboarding_stappen: [], ag_ical_links: [], ag_items: [], ag_toegewezen: [] }
  for (let i = 0; i < 1300; i++) { db.ag_items.push({ id: `i${i}`, titel: `T${i}`, status: i < 1000 ? 'klaar' : 'open', verwijderd_op: null }); db.ag_toegewezen.push({ item_id: `i${i}`, persoon_id: 'p' }) }
  db.ag_items.push({ id: 'ander', titel: 'x', status: 'open', verwijderd_op: null })
  const r = await R.offboardingVan(admin(), 's1')
  assert.equal(r.stand.openTaken, 300)
  assert.deepEqual(r.taken[0], { id: 'i1000', titel: 'T1000' })
})

test('Mijn werk leest de rol en de werknemersrij één keer per verzoek', async () => {
  db = { personeel: [dossier({ auth_user_id: 'jan', account_status: 'actief' })], user_roles: [], staff_members: [{ auth_user_id: 'jan', active: true }] }
  gebruiker = { id: 'jan', email: mail('jan.peeters') }
  assert.equal((await P.eisTeamLid()).ok, true)
  assert.deepEqual(vragen.sort(), ['select:personeel', 'select:staff_members', 'select:user_roles'])
  faal = ['select:staff_members']
  const g = await P.eisTeamLid()
  assert.equal(!g.ok && g.response.status, 503)
})

test('een beslissing op wat al anders beslist of ingetrokken is, is geen succes', async () => {
  for (const status of ['ingetrokken', 'afgekeurd']) {
    db = { personeel_afwezigheid: [verlof({ status })], personeel: [dossier()], personeel_meldingen: [] }
    await assert.rejects(T.beslisVerlof(admin(), ik, { id: u(1), goedkeuren: true }), (e: { status?: number }) => e.status === 409)
    assert.equal(db.personeel_afwezigheid[0].status, status)
  }
  assert.deepEqual(await T.beslisVerlof(admin(), ik, { id: u(1), goedkeuren: false }), { status: 'afgekeurd' })
  const aanvraag = (status: string): Rij => ({ id: u(1), soort: 'media_content', ref: 'x', titel: 'x', status, aanvrager_user_id: 'jan' })
  db = { nakijk_aanvragen: [aanvraag('teruggestuurd')] }
  await assert.rejects(T.beoordeel(admin(), ik, { id: u(1), goedkeuren: true }), (e: { status?: number }) => e.status === 409)
  db = { nakijk_aanvragen: [aanvraag('goedgekeurd')] }
  assert.deepEqual(await T.beoordeel(admin(), ik, { id: u(1), goedkeuren: true }), { status: 'goedgekeurd' })
  assert.equal(audits.length, 0)
})

test('controle intrekken en ziekte aanpassen: een mislukte wijziging is een fout', async () => {
  const jan = { ...ik, userId: 'jan', isAdmin: false }
  const zet = (status: string) => { db = { nakijk_aanvragen: [{ id: u(1), status, aanvrager_user_id: 'jan' }] } }
  zet('wacht'); faal = ['update:nakijk_aanvragen']
  await assert.rejects(T.trekControleIn(admin(), jan, u(1)))
  await T.trekControleIn(admin(), jan, u(1))
  assert.equal(db.nakijk_aanvragen[0].status, 'ingetrokken')
  await T.trekControleIn(admin(), jan, u(1)) // dubbele klik
  zet('goedgekeurd')
  await assert.rejects(T.trekControleIn(admin(), jan, u(1)), /intussen gewijzigd/)
  db = { personeel_afwezigheid: [verlof({ soort: 'ziekte', status: 'goedgekeurd' })] }
  for (const b of [{ weg: true }, { tot: '2099-01-08' }]) { faal = ['update:personeel_afwezigheid']; await assert.rejects(T.wijzigZiekte(admin(), ik, { id: u(1), ...b })) }
  await T.wijzigZiekte(admin(), ik, { id: u(1), tot: '2099-01-08' })
  assert.deepEqual([db.personeel_afwezigheid[0].tot, db.personeel_afwezigheid[0].status], ['2099-01-08', 'goedgekeurd'])
  await T.wijzigZiekte(admin(), ik, { id: u(1), weg: true })
  assert.deepEqual([db.personeel_afwezigheid[0].tot, db.personeel_afwezigheid[0].status], ['2099-01-08', 'ingetrokken'])
})

test('tarief weghalen: lukt het vorige openzetten niet, dan is er niets weg', async () => {
  db = { personeel_tarieven: [{ id: 't1', geldig_tot: '2026-12-31' }, { id: 't2', geldig_tot: null }], personeel_sessies: [] }
  faal = ['update:personeel_tarieven']
  await assert.rejects(P.verwijderTarief(admin(), 't2', 't1'))
  assert.deepEqual(db.personeel_tarieven, [{ id: 't1', geldig_tot: '2026-12-31' }, { id: 't2', geldig_tot: null }])
})

test('vertrek: niet kunnen uitloggen staat erbij', async () => {
  db = { staff_members: [{ id: 's1', auth_user_id: 'jan', email: null, active: true }] }
  uitgelogd = false
  assert.deepEqual(await R.offboarden(admin(), 's1', { eind_datum: null, notitie: null, blokkeren: true, icalIntrekken: false }, 'An', 'z'), [R.UITLOGGEN_MISLUKT])
})

test('login van een dossier blokkeren: eerst het dossier dicht, en nooit een vals succes', async () => {
  beheerder = { userId: 'z', email: null, isAdmin: true }
  const zet = (account_status: string) => { db = { personeel: [dossier({ id: u(1), auth_user_id: 'jan', account_status })], staff_members: [], personeel_audit: [] }; ingetrokken = [] }
  const doe = async (actie: string) => (await A.POST(new Request('https://app.test', { method: 'POST', body: JSON.stringify({ actie }) }) as never, { params: Promise.resolve({ id: u(1) }) })).status
  const stand = () => db.personeel[0].account_status
  zet('actief'); faal = ['update:personeel']
  assert.equal(await doe('blokkeren'), 400)
  assert.deepEqual([stand(), ingetrokken.length, db.personeel_audit.length], ['actief', 0, 0])
  db.mcp_oauth_tokens = [{ user_id: 'jan', revoked_at: null }, { user_id: 'an', revoked_at: null }]
  assert.equal(await doe('blokkeren'), 200)
  assert.deepEqual([stand(), ingetrokken], ['geblokkeerd', ['jan']])
  // Zijn Claude-connector werkt meteen niet meer, die van een ander wel.
  assert.deepEqual(db.mcp_oauth_tokens.map((r: { revoked_at: string | null }) => !!r.revoked_at), [true, false])
  zet('actief'); banFout = true
  assert.equal(await doe('blokkeren'), 502)
  assert.equal(stand(), 'geblokkeerd')
  assert.equal(await doe('deblokkeren'), 400)
  assert.equal(stand(), 'geblokkeerd')
  banFout = false; faal = ['update:personeel']
  assert.equal(await doe('deblokkeren'), 400)
  assert.equal(await doe('deblokkeren'), 200)
  assert.equal(stand(), 'actief')
})
