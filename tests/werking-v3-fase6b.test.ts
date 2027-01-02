// Werking versie 3, fase 6b (28 nov 2026): sparrapport, website-onderhoud met uren, shoots door de uitvoerder.
//   npx tsx tests/werking-v3-fase6b.test.ts
import assert from 'node:assert/strict'
import { leesWerking, STANDAARD_WERKING } from '../lib/werking/instellingen'
import { leesUitvoering, STANDAARD_UITVOERING, planningEigenaars, shootPloeg, ploegVoorstel } from '../lib/werking/uitvoering'
import { wieDoet, STANDAARD_CP, REEKS_SOORT } from '../lib/contentplanning/model'
import { minutenUit, urenTekst, onderhoudStand, gebruiktIn, klantUrenZin, maandBrussel, vorigeMaand } from '../lib/website-onderhoud'
import {
  leesMeetingSoort, leesStappen, leesBevindingen, leesInvoer, waaromNietBevestigen, rapportTitel, rapportDeadline, rapportTeLaat,
  leesAiVoorstel, voegVoorstelToe, sparMail, klantLink, klantWeergave, stapRef, sessieVoorbij, type Sparrapport,
} from '../lib/sparrapport/model'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

// ── Instellingen ────────────────────────────────────────────────────────────

test('uitvoering: leeg of stuk = de beginwaarden, en leesWerking blijft de beginwaarde geven', () => {
  assert.deepEqual(leesUitvoering(null), STANDAARD_UITVOERING)
  assert.deepEqual(leesWerking(null).uitvoering, STANDAARD_UITVOERING)
  assert.deepEqual(leesWerking(null), STANDAARD_WERKING)
  assert.deepEqual(leesUitvoering({ onderhoud: { melding_pct: 'veel', pakketten: [{ key: 'tot5', uren: -1 }] }, sparren: { rapport_dagen: 'x' } }), STANDAARD_UITVOERING)
})

test('beginwaarden: een kwartier, 1 uur en 1,5 uur (prijslijst 30 nov 2026); melding vanaf 80%; schuiven niet door; prijs en termijn leeg', () => {
  const O = STANDAARD_UITVOERING.onderhoud
  assert.deepEqual(O.pakketten.map((p) => [p.key, p.uren]), [['onepager', 0.25], ['tot5', 1], ['tot10', 1.5]])
  assert.equal(O.melding_pct, 80)
  assert.equal(O.doorschuiven, false)
  assert.equal(O.extra_uur_prijs, null)
  assert.equal(STANDAARD_UITVOERING.sparren.rapport_dagen, null)
})

test('beginwaarde shoot samen: de uitvoerder met de verantwoordelijke van Media tot 28 jan 2027, zonder namen', () => {
  assert.deepEqual(STANDAARD_UITVOERING.shoot_samen, [{ wie: null, met: null, tot: '2027-01-28' }])
})

test('uitvoering: eigen waarden blijven; een lege lijst blijft leeg; ongeldige regels vallen weg', () => {
  const u = leesUitvoering({
    shoot_samen: [{ wie: 'Alex', met: 'Sam', tot: '2027-03-01' }, { wie: 'Alex', tot: 'morgen' }],
    onderhoud: { pakketten: [{ key: 'onepager', uren: 1.5, naam: 'Klein' }], melding_pct: 90, doorschuiven: true, extra_uur_prijs: '85' },
    sparren: { rapport_dagen: 3 },
  })
  assert.deepEqual(u.shoot_samen, [{ wie: 'Alex', met: 'Sam', tot: '2027-03-01' }])
  assert.equal(u.onderhoud.pakketten[0].uren, 1.5)
  assert.equal(u.onderhoud.pakketten[0].naam, 'Klein')
  assert.equal(u.onderhoud.pakketten[1].uren, 1) // beginwaarde tot 5 pagina's (prijslijst 30 nov 2026)
  assert.equal(u.onderhoud.melding_pct, 90)
  assert.equal(u.onderhoud.doorschuiven, true)
  assert.equal(u.onderhoud.extra_uur_prijs, 85)
  assert.equal(u.sparren.rapport_dagen, 3)
  assert.deepEqual(leesUitvoering({ shoot_samen: [] }).shoot_samen, [])
  assert.equal(leesUitvoering({ sparren: { rapport_dagen: '' } }).sparren.rapport_dagen, null)
})

// ── Shoots door de uitvoerder ───────────────────────────────────────────────

const rollen = { uitvoerder: 'Alex', mediaVerantwoordelijke: 'Sam' }

test('shoots doet de uitvoerder van Media: ook de shootbriefing volgt die persoon', () => {
  const e = planningEigenaars({ management: 'Robin', uitvoering: 'Alex', shoot: 'Sam' })
  assert.equal(e.shoot, 'Alex')
  assert.equal(e.management, 'Robin')
  const briefing = STANDAARD_CP.reeks_vervolg.find((t) => t.key === 'shootbriefing')
  assert.ok(briefing)
  assert.equal(wieDoet(briefing!, e, REEKS_SOORT[1]), 'Alex')
  // De vaste naam van vroeger telt niet meer: de beginwaarde van Planning Media geeft de uitvoerder.
  assert.equal(planningEigenaars(STANDAARD_WERKING.planning).shoot, STANDAARD_WERKING.planning.uitvoering)
})

test('in de periode "samen met" stelt de app beide voor, daarna enkel de uitvoerder', () => {
  const u = { shoot_samen: STANDAARD_UITVOERING.shoot_samen }
  assert.deepEqual(shootPloeg(u, rollen, '2026-12-10'), { uitvoerder: 'Alex', samen: [{ naam: 'Sam', tot: '2027-01-28' }] })
  assert.deepEqual(shootPloeg(u, rollen, '2027-01-28').samen.map((s) => s.naam), ['Sam'])
  assert.deepEqual(shootPloeg(u, rollen, '2027-01-29'), { uitvoerder: 'Alex', samen: [] })
})

test('shoot samen: enkel regels van de uitvoerder tellen; nooit de uitvoerder met zichzelf of dubbel', () => {
  const u = { shoot_samen: [
    { wie: 'Robin', met: 'Sam', tot: '2027-06-01' },
    { wie: null, met: 'alex', tot: '2027-06-01' },
    { wie: 'alex', met: null, tot: '2027-06-01' },
    { wie: null, met: 'Sam', tot: '2027-05-01' },
  ] }
  assert.deepEqual(shootPloeg(u, rollen, '2027-02-01').samen, [{ naam: 'Sam', tot: '2027-06-01' }])
  assert.deepEqual(shootPloeg({ shoot_samen: [] }, rollen, '2027-02-01').samen, [])
})

test('ploegVoorstel: gegevens uit Personeel; zonder gegevens de naam met een korte rol', () => {
  const info = {
    rollen, shoot_samen: STANDAARD_UITVOERING.shoot_samen,
    personen: { Alex: { naam: 'Alex Peeters', rol: 'Uitvoerder Media', email: 'alex@voorbeeld.be', telefoon: '' } } as Record<string, { naam: string; rol: string; email: string; telefoon: string }>,
  }
  const v = ploegVoorstel(info, '2026-12-01')
  assert.deepEqual(v.map((x) => [x.naam, x.rol, x.samenTot]), [['Alex Peeters', 'Uitvoerder Media', null], ['Sam', 'Shoot', '2027-01-28']])
  assert.deepEqual(ploegVoorstel(info, '2027-02-01').map((x) => x.naam), ['Alex Peeters'])
})

// ── Website-onderhoud met uren ──────────────────────────────────────────────

test('bestede tijd lezen zoals mensen ze typen', () => {
  assert.equal(minutenUit('45'), 45)
  assert.equal(minutenUit('45 min'), 45)
  assert.equal(minutenUit('1u30'), 90)
  assert.equal(minutenUit('1:15'), 75)
  assert.equal(minutenUit('1,5u'), 90)
  assert.equal(minutenUit('2 uur'), 120)
  assert.equal(minutenUit('1h05'), 65)
  assert.equal(minutenUit('0'), 0)
  assert.equal(minutenUit(30), 30)
  for (const x of ['', 'veel', '1u75', '-5', null, undefined, 999999]) assert.equal(minutenUit(x), null)
})

test('uren als tekst', () => {
  assert.equal(urenTekst(45), '45 min')
  assert.equal(urenTekst(60), '1 uur')
  assert.equal(urenTekst(90), '1u30')
  assert.equal(urenTekst(125), '2u05')
})

test('maand in Belgische tijd en de maand ervoor', () => {
  assert.equal(maandBrussel('2026-11-30T23:30:00Z'), '2026-12')
  assert.equal(maandBrussel('2026-11-30T12:00:00Z'), '2026-11')
  assert.equal(vorigeMaand('2027-01'), '2026-12')
  assert.equal(vorigeMaand('2026-11'), '2026-10')
})

// Vaste uren voor de rekentests (1, 2 en 3 uur), los van de beginwaarden uit de prijslijst (getest bovenaan).
const inst = { onderhoud: { ...STANDAARD_UITVOERING.onderhoud, pakketten: [{ key: 'onepager' as const, naam: 'Onepager', uren: 1 }, { key: 'tot5' as const, naam: "Tot 5 pagina's", uren: 2 }, { key: 'tot10' as const, naam: "Tot 10 pagina's", uren: 3 }] } }
const werk = [
  { besteed_minuten: 50, afgerond_op: '2026-11-05T10:00:00Z' },
  { besteed_minuten: 50, afgerond_op: '2026-11-20T10:00:00Z' },
  { besteed_minuten: 30, afgerond_op: '2026-10-12T10:00:00Z' },
  { besteed_minuten: null, afgerond_op: '2026-11-21T10:00:00Z' },
  { besteed_minuten: 40, afgerond_op: null },
]

test('per maand de gebruikte uren tegenover de inbegrepen uren; vanaf 80% een melding', () => {
  assert.equal(gebruiktIn(werk, '2026-11'), 100)
  const s = onderhoudStand({ pakket: 'tot5', werk, maand: '2026-11', instellingen: inst })!
  assert.equal(s.inbegrepen, 120)
  assert.equal(s.gebruikt, 100)
  assert.equal(s.over, 20)
  assert.equal(s.pct, 83)
  assert.equal(s.melding, true)
  const t = onderhoudStand({ pakket: 'tot10', werk, maand: '2026-11', instellingen: inst })!
  assert.equal(t.melding, false)
  assert.equal(onderhoudStand({ pakket: 'onepager', werk: [], maand: '2026-11', instellingen: inst })!.melding, false)
  assert.equal(onderhoudStand({ pakket: null, werk, maand: '2026-11', instellingen: inst }), null)
  assert.equal(onderhoudStand({ pakket: 'xl', werk, maand: '2026-11', instellingen: inst }), null)
})

test('doorschuiven: beginwaarde nee; aan = wat vorige maand overbleef, enkel als het onderhoud toen al liep', () => {
  assert.equal(onderhoudStand({ pakket: 'tot5', werk, maand: '2026-11', instellingen: inst })!.doorgeschoven, 0)
  const aan = { onderhoud: { ...inst.onderhoud, doorschuiven: true } }
  const s = onderhoudStand({ pakket: 'tot5', werk, maand: '2026-11', start: '2026-09-01', instellingen: aan })!
  assert.equal(s.doorgeschoven, 90)
  assert.equal(s.beschikbaar, 210)
  assert.equal(s.melding, false)
  assert.equal(onderhoudStand({ pakket: 'tot5', werk, maand: '2026-11', start: '2026-11-03', instellingen: aan })!.doorgeschoven, 0)
})

test('klantapp: hoeveel uur er deze maand nog over is; een prijs enkel als ze ingesteld is', () => {
  const s = onderhoudStand({ pakket: 'tot5', werk, maand: '2026-11', instellingen: inst })!
  assert.equal(klantUrenZin(s, null), 'Nog 20 min van 2 uur deze maand.')
  const op = onderhoudStand({ pakket: 'onepager', werk, maand: '2026-11', instellingen: inst })!
  assert.equal(op.over, 0)
  assert.equal(klantUrenZin(op, null), 'De uren van deze maand zijn op.')
  assert.match(klantUrenZin(op, 85), /Een extra uur kost € 85 excl\. btw\./)
})

// ── Sparrapport ─────────────────────────────────────────────────────────────

test('soort van een meeting: enkel Maandelijks sparren', () => {
  assert.equal(leesMeetingSoort('sparren'), 'sparren')
  assert.equal(leesMeetingSoort('iets'), null)
  assert.equal(leesMeetingSoort(null), null)
})

test('stappen en bevindingen nakijken; wie = klant of wij; datum enkel JJJJ-MM-DD', () => {
  const st = leesStappen([
    { id: 'stap-1abc', wat: '  Nieuwe   foto\'s aanleveren ', wie: 'klant', tegen: '2026-12-10' },
    { wat: 'Advertentie bijsturen', wie: 'wij', tegen: 'volgende week', persoon_id: '00000000-0000-0000-0000-000000000001' },
    { wat: '' }, 'tekst',
  ])
  assert.equal(st.length, 2)
  assert.equal(st[0].wat, "Nieuwe foto's aanleveren")
  assert.equal(st[0].id, 'stap-1abc')
  assert.equal(st[1].wie, 'wij')
  assert.equal(st[1].tegen, null)
  assert.equal(st[1].persoon_id, '00000000-0000-0000-0000-000000000001')
  assert.deepEqual(leesBevindingen(['Bereik steeg', { tekst: '' }, { tekst: 'Reels werken beter' }]).map((b) => b.tekst), ['Bereik steeg', 'Reels werken beter'])
})

test('bewaren houdt de koppelingen naar taken van de vorige versie, nooit die uit de browser', () => {
  const vorige = leesStappen([{ id: 'stap-1abc', wat: 'X', wie: 'klant', tegen: '2026-12-10', klanttaak_id: '00000000-0000-0000-0000-0000000000aa' }])
  const inv = leesInvoer({ notities: ' notities ', stappen: [{ id: 'stap-1abc', wat: 'X aangepast', wie: 'klant', tegen: '2026-12-11' }, { id: 'stap-2abc', wat: 'Y', wie: 'wij', tegen: '2026-12-12', agenda_id: '00000000-0000-0000-0000-0000000000bb' }] }, vorige)
  assert.equal(inv.notities, 'notities')
  assert.equal(inv.stappen[0].klanttaak_id, '00000000-0000-0000-0000-0000000000aa')
  assert.equal(inv.stappen[1].agenda_id, null)
})

test('bevestigen pas met inhoud en een datum bij elke stap', () => {
  assert.match(waaromNietBevestigen({ bevindingen: [], stappen: [] })!, /minstens één/)
  assert.match(waaromNietBevestigen({ bevindingen: [], stappen: leesStappen([{ wat: 'A', wie: 'klant' }]) })!, /datum/)
  assert.equal(waaromNietBevestigen({ bevindingen: leesBevindingen(['A']), stappen: [] }), null)
  assert.equal(waaromNietBevestigen({ bevindingen: [], stappen: leesStappen([{ wat: 'A', wie: 'klant', tegen: '2026-12-01' }]) }), null)
})

test('titel naar de maand van de sessie', () => {
  assert.equal(rapportTitel('2026-11-26T14:00:00Z'), 'Sparrapport november 2026')
  assert.equal(rapportTitel('2026-11-30T23:30:00Z'), 'Sparrapport december 2026')
})

test('Op te volgen: zonder termijn (nog te beslissen) nooit; met termijn pas als hij bereikt is en niets verstuurd is', () => {
  const m = { ends_at: '2026-11-20T15:00:00Z', status: 'ingepland' }
  assert.equal(rapportDeadline(m.ends_at, null), null)
  assert.equal(rapportTeLaat(m, null, null, '2026-12-30'), null)
  assert.equal(rapportDeadline(m.ends_at, 3), '2026-11-23')
  assert.equal(rapportTeLaat(m, null, 3, '2026-11-22'), null)
  assert.equal(rapportTeLaat(m, null, 3, '2026-11-23'), '2026-11-23')
  assert.equal(rapportTeLaat(m, { status: 'bevestigd' }, 3, '2026-11-28'), '2026-11-23')
  assert.equal(rapportTeLaat(m, { status: 'verstuurd' }, 3, '2026-11-28'), null)
  assert.equal(rapportTeLaat({ ...m, status: 'geannuleerd' }, null, 3, '2026-11-28'), null)
})

test('een rapport kan pas na de sessie', () => {
  const nu = new Date('2026-11-28T10:00:00Z')
  assert.equal(sessieVoorbij({ ends_at: '2026-11-28T09:00:00Z' }, nu), true)
  assert.equal(sessieVoorbij({ ends_at: '2026-11-28T11:00:00Z' }, nu), false)
  assert.equal(sessieVoorbij({ ends_at: '2026-11-28T09:00:00Z', status: 'geannuleerd' }, nu), false)
})

test('AI: enkel een voorstel; stuk = null; datums buiten de periode vallen weg', () => {
  assert.equal(leesAiVoorstel('geen json', '2026-11-26'), null)
  assert.equal(leesAiVoorstel('{"bevindingen": [], "stappen": []}', '2026-11-26'), null)
  const v = leesAiVoorstel('Hier: {"bevindingen":[{"tekst":"Reels doen het goed"}],"stappen":[{"wat":"Foto\'s aanleveren","wie":"klant","tegen":"2026-12-05"},{"wat":"Ads bijsturen","wie":"wij","tegen":"2020-01-01"},{"wat":"Plan","wie":"wij","tegen":"2028-01-01"}]}', '2026-11-26')!
  assert.equal(v.bevindingen[0].tekst, 'Reels doen het goed')
  assert.deepEqual(v.stappen.map((s) => [s.wie, s.tegen]), [['klant', '2026-12-05'], ['wij', null], ['wij', null]])
  assert.ok(v.stappen.every((s) => s.klanttaak_id === null && s.agenda_id === null))
})

test('AI-voorstel naast wat er staat: nooit iets gewist, geen dubbels', () => {
  const huidig = { bevindingen: leesBevindingen(['Bereik steeg']), stappen: leesStappen([{ wat: 'Foto\'s aanleveren', wie: 'klant', tegen: '2026-12-05' }]) }
  const v = { bevindingen: leesBevindingen(['bereik steeg!', 'Nieuw']), stappen: leesStappen([{ wat: "foto's aanleveren", wie: 'wij' }, { wat: 'Ads', wie: 'wij' }]) }
  const s = voegVoorstelToe(huidig, v)
  assert.deepEqual(s.bevindingen.map((b) => b.tekst), ['Bereik steeg', 'Nieuw'])
  assert.deepEqual(s.stappen.map((b) => b.wat), ["Foto's aanleveren", 'Ads'])
})

test('mail: enkel een voorstel met de link naar de klantapp; "bij je taken" enkel als ze er staan', () => {
  const m = sparMail({ titel: 'Sparrapport november 2026', sessieDag: '2026-11-26', afzender: 'Robin', stappenKlant: 2, bijTaken: false })
  assert.equal(m.onderwerp, 'Sparrapport november 2026')
  assert.match(m.tekst, /26 november 2026/)
  assert.match(m.tekst, /staan 2 stappen voor jou bij\./)
  assert.doesNotMatch(m.tekst, /taken/)
  assert.match(sparMail({ titel: 'X', sessieDag: '2026-11-26', afzender: null, stappenKlant: 1, bijTaken: true }).tekst, /Je vindt ze ook bij je taken/)
  assert.doesNotMatch(m.tekst, /—|–/)
  assert.equal(klantLink('https://app.voorbeeld.be/', 'abc'), 'https://app.voorbeeld.be/portal/consultancy?tab=sparrapporten&rapport=abc')
})

test('klantapp: nooit de notities of wie van ons een stap doet', () => {
  const r = {
    id: 'r1', titel: 'Sparrapport november 2026', verstuurd_op: '2026-11-28T10:00:00Z', notities: 'intern',
    bevindingen: leesBevindingen(['A']),
    stappen: leesStappen([{ wat: 'Foto\'s', wie: 'klant', tegen: '2026-12-01', klanttaak_id: '00000000-0000-0000-0000-0000000000aa' }, { wat: 'Ads', wie: 'wij', tegen: '2026-12-02', persoon_id: '00000000-0000-0000-0000-000000000001' }]),
  } as unknown as Sparrapport
  const k = klantWeergave(r, '2026-11-26')
  assert.equal(JSON.stringify(k).includes('intern'), false)
  assert.equal(JSON.stringify(k).includes('persoon_id'), false)
  assert.deepEqual(k.stappen.map((s) => [s.wie, s.bijTaken]), [['Jij', true], ['NextGenMedia', false]])
})

test('vaste sleutel per stap: dezelfde stap maakt nooit een tweede taak', () => {
  assert.equal(stapRef('r1', 's1'), 'sparrapport:r1:s1')
  assert.equal(stapRef('r1', 's1'), stapRef('r1', 's1'))
})

console.log(`\n${n} tests geslaagd`)
