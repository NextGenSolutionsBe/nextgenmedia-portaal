// Klanten: looptijd per dienst bij een nieuwe klant, logins opruimen bij verwijderen,
// en wat er nooit in de browser of het maillogboek mag staan (25 dec 2026).
// Uitvoeren: npx tsx --test tests/klanten-opruiming.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bewaarDienstContracten, dienstContract, ontbrekendeKolom, plusMaanden, schrijfVeerkrachtig } from '../lib/klanten/dienst-contracten'
import { magLoginWeg, ruimLoginsOp } from '../lib/klanten/logins-opruimen'
import { formulierKlant } from '../lib/klanten/formulier'
import { zonderWachtwoord } from '../lib/klanten/toegangsmail'

// De echte kolommen van service_contracts.
const KOLOMMEN = ['client_id', 'service_slug', 'start_date', 'end_date', 'duration_months']
type Rij = Record<string, unknown>
function tabel() {
  const rijen: Rij[] = []
  let pogingen = 0
  return {
    rijen, pogingen: () => pogingen,
    insert: async (nieuw: Rij[]) => {
      pogingen++
      const vreemd = nieuw.flatMap((r) => Object.keys(r)).find((k) => !KOLOMMEN.includes(k))
      if (vreemd) return { error: { message: `Could not find the '${vreemd}' column of 'service_contracts' in the schema cache` } }
      rijen.push(...nieuw)
      return { error: null }
    },
  }
}

test('een nieuwe klant krijgt zijn looptijd, ook al bestaan niet alle kolommen', async () => {
  const t = tabel()
  const fout = await bewaarDienstContracten(t.insert, [
    dienstContract({ clientId: 'k', slug: 'social-media', start: '2027-01', maanden: 6, config: { posts: 8 } }),
    dienstContract({ clientId: 'k', slug: 'ads', start: '2027-02-14', maanden: 12, config: { budget: null } }),
  ])
  assert.equal(fout, null)
  assert.deepEqual(t.rijen, [
    { client_id: 'k', service_slug: 'social-media', start_date: '2027-01-01', end_date: '2027-07-01', duration_months: 6 },
    { client_id: 'k', service_slug: 'ads', start_date: '2027-02-01', end_date: '2028-02-01', duration_months: 12 },
  ])
})

test('een website met onderhoud: zonder kolom model blijft enkel de rij van het project', async () => {
  const t = tabel()
  const rijen = [
    dienstContract({ clientId: 'k', slug: 'webdesign', start: '2027-01', maanden: 3, config: {} }),
    dienstContract({ clientId: 'k', slug: 'webdesign', model: 'webdesign_maintenance', start: '2027-01', maanden: 12, config: {} }),
  ]
  assert.equal(await bewaarDienstContracten(t.insert, rijen), null)
  assert.equal(t.rijen.length, 1)
  assert.equal(t.rijen[0].duration_months, 3)
  assert.equal(rijen[0].model, 'webdesign_project', 'de invoer zelf verandert niet')
  // Bestaat de kolom wel, dan blijven beide rijen.
  const alles: Rij[] = []
  await bewaarDienstContracten(async (r) => { alles.push(...r); return { error: null } }, rijen)
  assert.deepEqual(alles.map((r) => r.model), ['webdesign_project', 'webdesign_maintenance'])
})

test('een echte fout komt terug en wordt niet eindeloos herhaald', async () => {
  let n = 0
  const fout = await bewaarDienstContracten(async () => { n++; return { error: { message: 'canceling statement due to statement timeout' } } }, [{ client_id: 'k' }])
  assert.match(String(fout?.message), /timeout/)
  assert.equal(n, 1)
  assert.equal((await schrijfVeerkrachtig(async () => ({ error: { message: 'stuk' } }), { a: 1 }))?.message, 'stuk')
})

test('elke schrijfwijze van een ontbrekende kolom, en maanden over de jaargrens', () => {
  assert.equal(ontbrekendeKolom({ message: "Could not find the 'model' column of 'service_contracts' in the schema cache" }), 'model')
  assert.equal(ontbrekendeKolom({ message: 'column "config" of relation "service_contracts" does not exist' }), 'config')
  assert.equal(ontbrekendeKolom({ message: 'column service_contracts.status does not exist' }), 'status')
  assert.equal(ontbrekendeKolom({ message: 'duplicate key' }), null)
  assert.equal(plusMaanden('2026-11-01', 3), '2027-02-01')
})

test('een login gaat enkel weg als hij nergens anders voor dient', () => {
  const niets = { rol: 'client', teamlid: false, subaccount: false, eigenaar: false, kantoor: false, personeel: false }
  assert.equal(magLoginWeg(niets), true)
  assert.equal(magLoginWeg({ ...niets, rol: null }), true)
  for (const anders of [{ rol: 'admin' }, { rol: 'freelancer' }, { teamlid: true }, { subaccount: true }, { eigenaar: true }, { kantoor: true }, { personeel: true }]) assert.equal(magLoginWeg({ ...niets, ...anders }), false, JSON.stringify(anders))
})

/** Nagebootste databank: per tabel de rijen die bij een gebruiker horen, en tabellen die niet te lezen zijn. */
function nepAdmin(data: Record<string, Rij[]>, stuk: string[] = [], authStuk: string[] = []) {
  const weg: string[] = []
  const admin = {
    from: (t: string) => ({
      select: () => ({
        eq: (kolom: string, waarde: string) => {
          const rijen = (data[t] ?? []).filter((r) => r[kolom] === waarde)
          const error = stuk.includes(t) ? { message: 'timeout' } : null
          return { maybeSingle: async () => ({ data: error ? null : rijen[0] ?? null, error }), limit: async () => ({ data: error ? null : rijen, error }) }
        },
      }),
    }),
    auth: { admin: { deleteUser: async (id: string) => { if (authStuk.includes(id)) throw new Error('auth'); weg.push(id); return { error: null } } } },
  }
  return { admin: admin as unknown as Parameters<typeof ruimLoginsOp>[0], weg }
}

test('subaccounts van een verwijderde klant: weg, behalve wie nog ergens hoort', async () => {
  const { admin, weg } = nepAdmin({
    user_roles: [{ user_id: 'a', role: 'client' }, { user_id: 'baas', role: 'admin' }, { user_id: 'elders', role: 'client' }],
    staff_members: [{ id: 1, auth_user_id: 'team', active: false }],
    client_users: [{ id: 2, auth_user_id: 'elders' }],
    clients: [{ id: 3, owner_user_id: 'eigenaar' }],
    kantoor_leden: [{ id: 4, auth_user_id: 'partner' }],
    personeel: [{ id: 5, auth_user_id: 'student' }],
  }, [], ['kapot'])
  const bleef: string[] = []
  assert.equal(await ruimLoginsOp(admin, ['a', 'a', null, 'baas', 'team', 'elders', 'eigenaar', 'partner', 'student', 'kapot', 'b'], bleef), 2)
  assert.deepEqual(weg, ['a', 'b'])
  // Enkel wat weg moest en bleef staan komt in de melding, niet wie nog ergens hoort.
  assert.deepEqual(bleef, ['kapot'])
})

test('lukt een controle niet, dan blijft de login staan', async () => {
  for (const t of ['user_roles', 'staff_members', 'client_users', 'clients', 'kantoor_leden', 'personeel']) {
    const { admin, weg } = nepAdmin({}, [t]), bleef: string[] = []
    assert.equal(await ruimLoginsOp(admin, ['a'], bleef), 0, t)
    assert.deepEqual([weg, bleef], [[], ['a']])
  }
})

test('het formulier op de klantfiche krijgt enkel zijn eigen velden', () => {
  const k = formulierKlant({ id: 'k', company_name: 'Voorbeeld', niche: 'bouw', btw_nummer: undefined, framer_api_key: 'geheim', owner_user_id: 'u', revenue_value: 5 })
  assert.deepEqual(Object.keys(k).sort(), ['adres_gemeente', 'adres_land', 'adres_postcode', 'adres_straat', 'appointment_setter', 'btw_nummer', 'company_name', 'contact_name', 'customer_since', 'facturatie_email', 'id', 'niche', 'sales_verantwoordelijke', 'website_url'])
  assert.equal(k.niche, 'bouw'); assert.equal(k.btw_nummer, null)
  assert.ok(!JSON.stringify(k).includes('geheim'))
})

test('een wachtwoord in een toegangsmail komt niet in het logboek', () => {
  const mail = 'Beste Jan,\n\nLogin: jan\nTijdelijk wachtwoord: Ab c!9$1\n\nLog in en wijzig daarna je wachtwoord.\n\nGroet'
  assert.equal(zonderWachtwoord(mail), 'Beste Jan,\n\nLogin: jan\nTijdelijk wachtwoord: (niet bewaard)\n\nLog in en wijzig daarna je wachtwoord.\n\nGroet')
  assert.equal(zonderWachtwoord('Wachtwoord: x1\r\nDag'), 'Wachtwoord: (niet bewaard)\r\nDag')
  const gewoon = 'Je kiest zelf een wachtwoord: dat kan via de knop.\n\nDag'
  assert.equal(zonderWachtwoord(gewoon), gewoon)
})

/** De handlers (GET, POST …) van een route, elk met zijn eigen code. */
function handlers(pad: string): [string, string][] {
  const code = readFileSync(join(__dirname, '..', 'app/api/admin', pad, 'route.ts'), 'utf8')
  return code.split(/^export async function /m).slice(1).map((d) => [d.slice(0, d.indexOf('(')), d])
}

test('elke route onder een klant kijkt na of je die klant mag zien', () => {
  for (const pad of ['tasks', 'clients/klantcall', 'clients/[id]/framer', 'clients/[id]/framer/analyze', 'clients/[id]/framer/collection', 'clients/[id]/framer/diag', 'clients/[id]/clickup-sync', 'clients/[id]/kalender-rol']) {
    const h = handlers(pad)
    assert.ok(h.length > 0, pad)
    for (const [naam, code] of h) assert.match(code, /magKlantZien\(|magTaak\(|requireAdmin\(/, `${pad} ${naam}`)
  }
})

test('de schrijftest van Framer loopt nooit via GET, en enkel voor een beheerder', () => {
  const h = new Map(handlers('clients/[id]/framer/diag'))
  assert.doesNotMatch(h.get('GET')!, /probeWriteFramer/)
  assert.match(h.get('POST')!, /requireAdmin\(\)[\s\S]*probeWriteFramer/)
})

test('bedrijf of dienst van één record zetten: wie aan één bedrijf vastzit enkel op wat hij mag zien', () => {
  const code = readFileSync(join(__dirname, '..', 'app/api/admin/bedrijven/route.ts'), 'utf8')
  const zet = code.slice(code.indexOf("b.actie === 'zet'"))
  assert.ok(zet.indexOf('magZetten(') > 0 && zet.indexOf('magZetten(') < zet.indexOf('zetBedrijfOfDienst('))
})
