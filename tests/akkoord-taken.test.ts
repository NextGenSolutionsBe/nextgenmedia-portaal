/**
 * Akkoorden en handtekeningen → Agenda (10 dec 2026): zodra Marco, Bram of
 * Chiara iets moet goedkeuren of tekenen, een taak in hun agenda op die dag.
 * Draaien: npx tsx tests/akkoord-taken.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  planAkkoordTaken, taakRef, leesRef, taakTitel, taakBeschrijving, schoonLabel, vingerafdruk, deadlineUur, DOOR_APP,
  AKKOORD_SOORTEN, type AkkoordItem, type BestaandeTaak, type TaakItem,
} from '../lib/agenda/akkoord-taken'

const ALLE = AKKOORD_SOORTEN
const item = (sleutel: string, persoonId: string, soort: AkkoordItem['soort'] = 'uitgaven', label = sleutel): AkkoordItem =>
  ({ sleutel, soort, persoonId, label, href: '/admin/vennoten?akkoord=1' })
const taak = (ref: string, items: TaakItem[], open: string[], extra: Partial<BestaandeTaak> = {}): BestaandeTaak =>
  ({ id: `t-${ref}`, bron_ref: ref, status: 'open', afgerond_door: null, verwijderd: false, velden: { akkoord: { items, open, afdruk: 'oud' } }, ...extra })
const ti = (k: string): TaakItem => ({ k, t: k, h: '/admin/vennoten?akkoord=1' })

test('ref heen en terug', () => {
  const r = taakRef('tegentekenen', '2026-12-10', 'p-bram')
  assert.equal(r, 'akkoord:tegentekenen:2026-12-10:p-bram')
  assert.deepEqual(leesRef(r), { soort: 'tegentekenen', datum: '2026-12-10', persoonId: 'p-bram' })
  assert.equal(leesRef('facturen:2026-12-10:p'), null)
  assert.equal(leesRef('akkoord:onbekend:2026-12-10:p'), null)
})

test('Chiara moet akkoord geven op een uitgave: een taak voor Chiara op die dag', () => {
  const p = planAkkoordTaken([item('uitgave:1:a', 'p-chiara', 'uitgaven', 'Fiets, € 250,00 voor Bram')], [], '2026-12-10', ALLE)
  assert.equal(p.length, 1)
  assert.equal(p[0].ref, 'akkoord:uitgaven:2026-12-10:p-chiara')
  assert.deepEqual(p[0].actie, { soort: 'maak' })
  assert.deepEqual(p[0].stand.open, ['uitgave:1:a'])
  assert.equal(taakTitel('uitgaven', p[0].stand.items, p[0].stand.open), 'Akkoord geven: Fiets, € 250,00 voor Bram')
})

test('één taak per persoon, per soort en per dag', () => {
  const p = planAkkoordTaken([
    item('uitgave:1', 'p-chiara'), item('uitgave:2', 'p-chiara'), item('uitgave:1', 'p-marco'),
    item('contract:9', 'p-chiara', 'tegentekenen'),
  ], [], '2026-12-10', ALLE)
  assert.deepEqual(p.map((x) => x.ref), [
    'akkoord:tegentekenen:2026-12-10:p-chiara',
    'akkoord:uitgaven:2026-12-10:p-chiara',
    'akkoord:uitgaven:2026-12-10:p-marco',
  ])
  const chiara = p.find((x) => x.ref === 'akkoord:uitgaven:2026-12-10:p-chiara')!
  assert.equal(chiara.stand.items.length, 2)
  assert.equal(taakTitel('uitgaven', chiara.stand.items, chiara.stand.open), 'Akkoord geven op 2 uitgaven van de vennoten')
})

test('wat al in een taak zit, blijft daar (ook de dag erna), nooit een tweede taak', () => {
  const oud = taak('akkoord:uitgaven:2026-12-09:p-chiara', [ti('uitgave:1')], ['uitgave:1'])
  oud.velden!.akkoord!.afdruk = undefined
  const p = planAkkoordTaken([item('uitgave:1', 'p-chiara')], [oud], '2026-12-10', ALLE)
  assert.equal(p.length, 1)
  assert.equal(p[0].ref, 'akkoord:uitgaven:2026-12-09:p-chiara')
  assert.equal(p[0].nieuw.length, 0)
  // Enkel de vingerafdruk ontbrak: tekst bijwerken, geen nieuwe taak.
  assert.deepEqual(p[0].actie, { soort: 'werk_bij' })
  const opnieuw = planAkkoordTaken([item('uitgave:1', 'p-chiara')], [{ ...oud, velden: { akkoord: p[0].stand } }], '2026-12-11', ALLE)
  assert.deepEqual(opnieuw.map((x) => x.actie), [{ soort: 'niets' }])
})

test('een aangepaste uitgave (andere sleutel) komt op de dag van de aanpassing', () => {
  const oud = taak('akkoord:uitgaven:2026-12-09:p-chiara', [ti('uitgave:1:a')], ['uitgave:1:a'])
  const p = planAkkoordTaken([item('uitgave:1:b', 'p-chiara')], [oud], '2026-12-11', ALLE)
  const oudPlan = p.find((x) => x.ref === oud.bron_ref)!
  const nieuwPlan = p.find((x) => x.ref === 'akkoord:uitgaven:2026-12-11:p-chiara')!
  assert.deepEqual(oudPlan.actie, { soort: 'werk_bij', sluit: true, reden: 'Alles is goedgekeurd.' })
  assert.deepEqual(nieuwPlan.actie, { soort: 'maak' })
})

test('alles getekend: de app vinkt de taak af', () => {
  const t = taak('akkoord:vesting:2026-12-10:p-bram', [ti('vesting:contract:1:x'), ti('vesting:wam:2:y')], ['vesting:contract:1:x', 'vesting:wam:2:y'])
  const half = planAkkoordTaken([item('vesting:wam:2:y', 'p-bram', 'vesting')], [t], '2026-12-10', ALLE)
  assert.deepEqual(half[0].actie, { soort: 'werk_bij' })
  assert.deepEqual(half[0].stand.open, ['vesting:wam:2:y'])
  assert.match(taakBeschrijving('vesting', half[0].stand.items, half[0].stand.open), /Al gedaan: vesting:contract:1:x\./)
  const klaar = planAkkoordTaken([], [t], '2026-12-10', ALLE)
  assert.deepEqual(klaar[0].actie, { soort: 'werk_bij', sluit: true, reden: 'Alles is getekend.' })
})

test('zelf afgevinkt: zo laten, tenzij er die dag nog iets bijkomt', () => {
  const t = taak('akkoord:aankopen:2026-12-10:p-marco', [ti('aankoop:1:1')], ['aankoop:1:1'], { status: 'klaar', afgerond_door: 'Marco Castermans' })
  t.velden!.akkoord!.afdruk = planAkkoordTaken([item('aankoop:1:1', 'p-marco', 'aankopen')], [t], '2026-12-10', ALLE)[0].stand.afdruk
  assert.deepEqual(planAkkoordTaken([item('aankoop:1:1', 'p-marco', 'aankopen')], [t], '2026-12-10', ALLE)[0].actie, { soort: 'niets' })
  const erbij = planAkkoordTaken([item('aankoop:1:1', 'p-marco', 'aankopen'), item('aankoop:2:1', 'p-marco', 'aankopen', 'Camera')], [t], '2026-12-10', ALLE)
  assert.deepEqual(erbij[0].actie, { soort: 'werk_bij', heropen: true, reden: 'Er kwam iets bij: Camera.' })
  // De dag erna: een nieuwe taak, de oude blijft dicht.
  const morgen = planAkkoordTaken([item('aankoop:1:1', 'p-marco', 'aankopen'), item('aankoop:2:1', 'p-marco', 'aankopen')], [t], '2026-12-11', ALLE)
  assert.deepEqual(morgen.map((x) => [x.ref, x.actie.soort]), [['akkoord:aankopen:2026-12-10:p-marco', 'niets'], ['akkoord:aankopen:2026-12-11:p-marco', 'maak']])
})

test('door de app afgevinkt en er staat weer iets open: terug open', () => {
  const t = taak('akkoord:bibliotheek:2026-12-10:p-bram', [ti('bibliotheek:1')], [], { status: 'klaar', afgerond_door: DOOR_APP })
  const p = planAkkoordTaken([item('bibliotheek:1', 'p-bram', 'bibliotheek')], [t], '2026-12-12', ALLE)
  assert.deepEqual(p[0].actie, { soort: 'werk_bij', heropen: true, reden: 'Er staat weer iets open.' })
})

test('een weggehaalde taak: nooit opnieuw voor wat erin stond', () => {
  const weg = taak('akkoord:uitgaven:2026-12-09:p-chiara', [ti('uitgave:1')], ['uitgave:1'], { verwijderd: true })
  const p = planAkkoordTaken([item('uitgave:1', 'p-chiara')], [weg], '2026-12-10', ALLE)
  assert.deepEqual(p, [])
  // Iets nieuws wel, ook op de dag van de weggehaalde taak.
  const nieuw = planAkkoordTaken([item('uitgave:2', 'p-chiara')], [weg], '2026-12-09', ALLE)
  assert.deepEqual(nieuw.map((x) => [x.ref, x.actie.soort, x.bestaand]), [['akkoord:uitgaven:2026-12-09:p-chiara', 'maak', null]])
})

test('een soort die niet gelezen kon worden, blijft onaangeroerd', () => {
  const t = taak('akkoord:vesting:2026-12-10:p-bram', [ti('vesting:1')], ['vesting:1'])
  // Vesting lukte niet: niet in `soorten`, dus nooit "alles getekend".
  const p = planAkkoordTaken([], [t], '2026-12-10', ['uitgaven'])
  assert.deepEqual(p, [])
})

test('labels: één regel, geen markdown of HTML, links enkel binnen de app', () => {
  assert.equal(schoonLabel('Fiets <script>\n[x](y)'), 'Fiets script x(y)')
  assert.equal(schoonLabel(''), 'Zonder titel')
  const p = planAkkoordTaken([{ sleutel: 'a', soort: 'uitgaven', persoonId: 'p', label: 'Lunch', href: 'https://kwaad.example' }], [], '2026-12-10', ALLE)
  assert.equal(p[0].stand.items[0].h, '/admin')
  assert.match(taakBeschrijving('uitgaven', p[0].stand.items, p[0].stand.open), /^Wacht op jouw akkoord in Uitgaven vennoten:\n- \[Lunch\]\(\/admin\)/)
})

test('vingerafdruk en deadline', () => {
  assert.equal(vingerafdruk('abc'), vingerafdruk('abc'))
  assert.notEqual(vingerafdruk('abc'), vingerafdruk('abd'))
  assert.equal(deadlineUur(new Date('2026-12-10T10:00:00Z')), '17:00') // 11u in Brussel
  assert.equal(deadlineUur(new Date('2026-12-10T17:30:00Z')), '23:59') // 18u30 in Brussel
})
