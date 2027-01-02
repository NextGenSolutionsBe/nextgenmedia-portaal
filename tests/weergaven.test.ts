import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { LIJSTEN, leesNaam, leesStand, opStandaard, verschil, zelfde } from '../lib/weergaven'
import { TOETS_GROEPEN, groepenVoor, isVraagteken } from '../lib/sneltoetsen'
import { emailStand } from '../lib/veld-stand'
import { STAFF_API_WHITELIST } from '../lib/staff'

const lees = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const STANDAARD = { filter: 'alles', zoek: '', wie: null as string | null, archief: false, jaar: 2027 }

test('enkel wat afwijkt van de beginstand telt als keuze', () => {
  assert.deepEqual(verschil(STANDAARD, STANDAARD), {})
  assert.deepEqual(verschil({ ...STANDAARD, filter: 'verstuurd' }, STANDAARD), { filter: 'verstuurd' })
  // "Iedereen" kiezen terwijl je normaal je eigen kaarten ziet, is ook een keuze.
  assert.deepEqual(verschil({ ...STANDAARD, wie: '' }, { ...STANDAARD, wie: 'Bram' }), { wie: '' })
})

test('een weergave past op de filters van nu, ook als het scherm intussen veranderde', () => {
  const s = opStandaard({ filter: 'verstuurd', bestaat_niet: 'x', archief: 'ja', wie: 'Marco' }, STANDAARD)
  assert.deepEqual(s, { ...STANDAARD, filter: 'verstuurd', wie: 'Marco' })
  assert.equal(zelfde(s, { wie: 'Marco', filter: 'verstuurd' }, STANDAARD), true)
  assert.equal(zelfde(s, { filter: 'verstuurd' }, STANDAARD), false)
})

test('de server bewaart enkel gewone filterwaarden en korte namen', () => {
  assert.deepEqual(leesStand({ a: 'x', b: 2, c: true, d: null }), { a: 'x', b: 2, c: true, d: null })
  for (const fout of [null, [], 'x', { a: {} }, { a: [1] }, { 'a b': 1 }, { a: 'x'.repeat(201) }, { a: Infinity }, Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`k${i}`, 1]))]) assert.equal(leesStand(fout), null)
  assert.equal(leesNaam('  Mijn   open offertes '), 'Mijn open offertes')
  assert.equal(leesNaam(' '), null); assert.equal(leesNaam('x'.repeat(41)), null)
})

test('de route leest en schrijft enkel bij het eigen account', () => {
  const r = lees('app/api/admin/weergaven/route.ts')
  assert.equal((r.match(/leesPersoon\(\)/g) ?? []).length, 3)
  // Elke vraag aan de tabel (lezen, tellen, hernoemen, weghalen) staat vast op de gebruiker; bewaren zet hem zelf.
  assert.equal((r.match(/\.eq\('auth_user_id', persoon\.userId\)/g) ?? []).length, 4)
  assert.match(r, /insert\(\{ auth_user_id: persoon\.userId/)
  assert.ok(STAFF_API_WHITELIST.includes('/api/admin/weergaven'))
  const sql = lees('supabase/migrations/99999999_SYNC_ALL.sql')
  assert.match(sql, /alter table public\.eigen_weergaven enable row level security;\s*revoke all on public\.eigen_weergaven from anon, authenticated;/)
  assert.match(lees('supabase/terugdraaien/eigen-weergaven.sql'), /drop table if exists public\.eigen_weergaven/)
})

test('elke lijst met een sleutel heeft ook echt eigen weergaven op het scherm', () => {
  const bestanden: string[] = []
  const loop = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) loop(p); else if (p.endsWith('.tsx')) bestanden.push(p) } }
  loop(join(process.cwd(), 'app/admin'))
  const alles = bestanden.map((b) => readFileSync(b, 'utf8')).filter((t) => t.includes('<EigenWeergaven')).join('\n')
  for (const l of LIJSTEN) assert.ok(alles.includes(l), l)
})

test('het overzicht van de sneltoetsen zegt wat de agenda en het bellen echt doen', () => {
  const agenda = lees('app/admin/agenda/agenda-app.tsx'), bel = lees('app/admin/bellijsten/focus.tsx')
  const groep = (t: string) => TOETS_GROEPEN.find((g) => g.titel === t)!.toetsen.flatMap((x) => x.toetsen).filter((k) => /^[A-Z]$/.test(k)).map((k) => k.toLowerCase()).sort()
  const uit = (t: string, r: RegExp) => [...new Set([...t.matchAll(r)].map((m) => m[1]))].sort()
  assert.deepEqual(groep('Agenda'), uit(agenda, /e\.key\.toLowerCase\(\) === '([a-z])'/g))
  // J en K bladeren ook; de pijltjes staan al in het overzicht.
  assert.deepEqual(groep('Bellen in focus mode'), uit(bel, /k === '([a-z])'/g).filter((k) => k !== 'j' && k !== 'k'))
})

test('? opent het overzicht, met de toetsen van deze pagina eerst', () => {
  assert.equal(isVraagteken({ key: '?', metaKey: false, ctrlKey: false, altKey: false }), true)
  assert.equal(isVraagteken({ key: '?', metaKey: true, ctrlKey: false, altKey: false }), false)
  assert.deepEqual(groepenVoor('/admin').map((g) => g.titel), ['Overal'])
  assert.equal(groepenVoor('/admin/agenda')[0].titel, 'Agenda')
  assert.deepEqual(groepenVoor('/admin/opdrachten/verkoop').map((g) => g.titel), ['Pipeline', 'Overal'])
  assert.deepEqual(groepenVoor('/admin/shootsx').map((g) => g.titel), ['Overal'])
})

test('een e-mailveld is leeg, goed of fout', () => {
  for (const g of ['bram@nextgenmedia.be', "o'neil+test@sub.voorbeeld.co.uk", ' info@zaak.be ']) assert.equal(emailStand(g), 'goed', g)
  for (const f of ['bram', 'bram@', 'bram@zaak', 'a b@zaak.be', 'a@zaak..be', 'a@b@c.be', 'a@x.be,b@y.be']) assert.equal(emailStand(f), 'fout', f)
  assert.equal(emailStand('  '), '')
  assert.equal(emailStand('a@x.be, b@y.be', true), 'goed')
})

test('wat je typt in een notitie blijft in dit tabblad en gaat weg bij uitloggen', () => {
  assert.match(lees('lib/concept-tekst.ts'), /sessionStorage/)
  assert.doesNotMatch(lees('lib/concept-tekst.ts'), /localStorage/)
  assert.match(lees('lib/uitloggen.ts'), /sessionStorage\.clear\(\)/)
})
