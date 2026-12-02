// Werking versie 3, fase 4 (28 nov 2026): medewerkers. Termijnen van verlof, wie goedkeurt,
// de eerste keren nakijken (teller en drempel), gebroken afspraken (telling en volgende stap).
//   npx tsx --test tests/werking-v3-fase4.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STANDAARD_MEDEWERKERS, leesMedewerkers, verlofFout, goedkeurderVan, magVerlofBeslissen, magBeoordelen, teller, moetNagekeken, nakijkDomein,
  nakijkTekst, verstuurtZelf, eenOpEenTeLaat, eenOpEenVennoot, aankoopNodigGoedkeuring, aankoopGoedkeurders, zonderDealwaarden, pipelineZonderBedragen,
  kanVerschuiven, controleerVerschuiving, controleerRegistratie, telGebroken, volgendeStap, gemisteDeadlines, gebrokenRef, dagenInPeriode,
  isGroeifase, GROEIPAD, type NakijkAanvraag, type Terugzetting, type DeadlineItem,
} from '../lib/werking/medewerkers'
import { leesWerking, STANDAARD_WERKING } from '../lib/werking/instellingen'

const M = STANDAARD_MEDEWERKERS

test('instellingen: beginwaarden en nakijken van wat er binnenkomt', () => {
  assert.equal(M.verlof.periode_dagen_vooraf, 14)
  assert.equal(M.verlof.losse_dag_werkdagen_vooraf, 2)
  assert.equal(M.nakijken.drempel, 5)
  assert.equal(M.aankopen.drempel_incl, 1000)
  assert.equal(M.een_op_een.interval_weken, 2)
  assert.equal(M.een_op_een.duur_min, 30)
  assert.equal(M.een_op_een.max_dagen_zonder, 14)
  assert.equal(M.afspraken.telperiode_dagen, 30)
  assert.deepEqual(leesMedewerkers(null), M)
  assert.deepEqual(leesMedewerkers({ nakijken: { drempel: 'veel' }, verlof: { periode_dagen_vooraf: -3 } }), M)
  const w = leesMedewerkers({ nakijken: { drempel: '3' }, aankopen: { drempel_incl: '1500,5' }, ziekte: { bellen_voor: '8u30' }, afspraken: { vanaf: '2027-01-04' } })
  assert.equal(w.nakijken.drempel, 3)
  assert.equal(w.aankopen.drempel_incl, 1500.5)
  assert.equal(w.ziekte.bellen_voor, '08:30')
  assert.equal(w.afspraken.vanaf, '2027-01-04')
  // Eén sleutel onder Werking: leesWerking neemt ze over, met beginwaarden.
  assert.deepEqual(STANDAARD_WERKING.medewerkers, M)
  assert.equal(leesWerking({ medewerkers: { nakijken: { drempel: 4 } } }).medewerkers.nakijken.drempel, 4)
  assert.deepEqual(leesWerking({}).medewerkers, M)
})

test('verlof: een losse dag minstens 2 werkdagen vooraf, een periode minstens 14 dagen', () => {
  // Maandag 30 november 2026.
  const ma = '2026-11-30'
  assert.match(verlofFout('2026-12-01', '2026-12-01', ma, M) ?? '', /2 werkdagen/)
  assert.equal(verlofFout('2026-12-02', '2026-12-02', ma, M), null)
  // Vrijdag: het weekend telt niet mee.
  assert.match(verlofFout('2026-12-07', '2026-12-07', '2026-12-04', M) ?? '', /werkdagen/)
  assert.equal(verlofFout('2026-12-08', '2026-12-08', '2026-12-04', M), null)
  // Een periode: 14 kalenderdagen.
  assert.match(verlofFout('2026-12-10', '2026-12-18', ma, M) ?? '', /14 dagen/)
  assert.equal(verlofFout('2026-12-14', '2026-12-18', ma, M), null)
  // Onzin wordt geweigerd.
  assert.ok(verlofFout('2026-12-18', '2026-12-14', ma, M))
  assert.ok(verlofFout(ma, ma, ma, M))
  assert.ok(verlofFout('morgen', 'morgen', ma, M))
  // Andere termijnen uit de instellingen.
  assert.equal(verlofFout('2026-12-01', '2026-12-01', ma, { verlof: { periode_dagen_vooraf: 7, losse_dag_werkdagen_vooraf: 1 } }), null)
})

test('verlof: de juiste vennoot keurt goed (beginwaarde: wie de 1-op-1 doet)', () => {
  const bram = 'u-bram', chiara = 'u-chiara'
  // Een student zonder eigen goedkeurder: de vennoot van de 1-op-1.
  const student = { een_op_een_door: bram, verlof_goedkeurder: null }
  assert.equal(goedkeurderVan(student), bram)
  assert.equal(magVerlofBeslissen({ isAdmin: true, userId: bram }, goedkeurderVan(student)), true)
  assert.equal(magVerlofBeslissen({ isAdmin: true, userId: chiara }, goedkeurderVan(student)), false)
  assert.equal(magVerlofBeslissen({ isAdmin: false, userId: bram }, goedkeurderVan(student)), false)
  // Een eigen goedkeurder gaat voor.
  assert.equal(goedkeurderVan({ een_op_een_door: bram, verlof_goedkeurder: chiara }), chiara)
  // Niemand ingesteld: elke zaakvoerder.
  assert.equal(goedkeurderVan({}), null)
  assert.equal(magVerlofBeslissen({ isAdmin: true, userId: chiara }, null), true)
})

test('nakijken: pas na 5 goedkeuringen verstuurt een nieuwe medewerker zelf', () => {
  const u = 'u-nieuw', soort = 'media_oplevering'
  const goed = (n: number, soortX = soort): NakijkAanvraag[] => Array.from({ length: n }, (_, i) => ({ soort: soortX, aanvrager_user_id: u, status: 'goedgekeurd', beoordeeld_op: `2026-12-0${i + 1}T10:00:00Z`, created_at: `2026-12-0${i + 1}T09:00:00Z` }))
  const nieuw = { isZaakvoerder: false, groeifase: null }
  assert.equal(teller(goed(4), [], u, soort), 4)
  assert.equal(moetNagekeken(nieuw, teller(goed(4), [], u, soort), M.nakijken.drempel), true)
  assert.equal(moetNagekeken(nieuw, teller(goed(5), [], u, soort), M.nakijken.drempel), false)
  // Wachtend, teruggestuurd of van een andere soort telt niet.
  const gemengd: NakijkAanvraag[] = [...goed(3), ...goed(3, 'media_content'), { soort, aanvrager_user_id: u, status: 'teruggestuurd', beoordeeld_op: '2026-12-08T10:00:00Z', created_at: '2026-12-08T09:00:00Z' }, { soort, aanvrager_user_id: u, status: 'wacht', beoordeeld_op: null, created_at: '2026-12-09T09:00:00Z' }]
  assert.equal(teller(gemengd, [], u, soort), 3)
  assert.equal(teller(gemengd, [], 'iemand-anders', soort), 0)
  // Een zaakvoerder zet de teller terug: enkel wat daarna goedgekeurd werd, telt.
  const terug: Terugzetting[] = [{ auth_user_id: u, soort, created_at: '2026-12-03T12:00:00Z' }]
  assert.equal(teller(goed(5), terug, u, soort), 2)
  assert.equal(moetNagekeken(nieuw, teller(goed(5), terug, u, soort), M.nakijken.drempel), true)
  // Een zaakvoerder en groeifase Daarna of Op termijn: nooit nakijken.
  assert.equal(moetNagekeken({ isZaakvoerder: true, groeifase: null }, 0, 5), false)
  assert.equal(moetNagekeken({ isZaakvoerder: false, groeifase: 'daarna' }, 0, 5), false)
  assert.equal(moetNagekeken({ isZaakvoerder: false, groeifase: 'op_termijn' }, 0, 5), false)
  assert.equal(moetNagekeken({ isZaakvoerder: false, groeifase: 'nu' }, 0, 5), true)
  assert.equal(verstuurtZelf('nu'), false)
  // Drempel 0 in de instellingen = niemand wordt nagekeken.
  assert.equal(moetNagekeken(nieuw, 0, 0), false)
  assert.match(nakijkTekst('solutions_audit', 2, 5), /eerste 5 auditrapporten.*2 van 5/)
})

test('nakijken: Solutions keurt de verantwoordelijke van Solutions goed, Media de CMO', () => {
  assert.equal(nakijkDomein('solutions_audit'), 'solutions')
  assert.equal(nakijkDomein('solutions_oplevering'), 'solutions')
  assert.equal(nakijkDomein('media_oplevering'), 'marketing')
  assert.equal(nakijkDomein('media_content'), 'marketing')
  const w = STANDAARD_WERKING.domeinen
  const vennoten = [{ naam: 'Bram Reinquin' }, { naam: 'Chiara Walmagh' }, { naam: 'Marco Castermans' }]
  assert.equal(magBeoordelen({ isAdmin: true, naam: 'Chiara Walmagh' }, w[nakijkDomein('media_content')], vennoten), true)
  assert.equal(magBeoordelen({ isAdmin: true, naam: 'Bram Reinquin' }, w[nakijkDomein('media_content')], vennoten), false)
  assert.equal(magBeoordelen({ isAdmin: true, naam: 'Marco Castermans' }, w[nakijkDomein('solutions_audit')], vennoten), true)
  assert.equal(magBeoordelen({ isAdmin: false, naam: 'Marco' }, w[nakijkDomein('solutions_audit')], vennoten), false)
  // Een verantwoordelijke die geen zaakvoerder is: dan mag elke zaakvoerder (er moet iemand kunnen goedkeuren).
  assert.equal(magBeoordelen({ isAdmin: true, naam: 'Bram Reinquin' }, 'Yasmine', vennoten), true)
})

test('groeifase en Uitvoerder Solutions: nooit de pipeline of de cijfers', () => {
  assert.ok(isGroeifase('daarna')); assert.ok(!isGroeifase('later'))
  assert.match(GROEIPAD.uitvoerder_solutions.fases.daarna, /nooit dealwaarden of cijfers/)
  assert.deepEqual(zonderDealwaarden(['agenda', 'ngs_levering', 'nextgensolutions'], 'uitvoerder_solutions'), ['agenda', 'ngs_levering'])
  assert.deepEqual(zonderDealwaarden(['agenda', 'nextgensolutions'], 'operations'), ['agenda', 'nextgensolutions'])
  // 2 dec 2026: de Pipeline zonder bedragen voor de Uitvoerder Solutions.
  const kaart = { id: 'k', titel: 'Chatbot', bedrag_excl: 4200, waarde: 4200, waarde_bron: 'kaart', facturatie: { totaal: 4200 }, facturen: [{ id: 'f' }], ngs_waarde: 3000, offerte: { status: 'verstuurd', bedrag_excl: 4200 } }
  const zonder = pipelineZonderBedragen(kaart)
  assert.equal(zonder.titel, 'Chatbot')
  for (const k of ['bedrag_excl', 'waarde', 'waarde_bron', 'facturatie', 'ngs_waarde'] as const) assert.equal(zonder[k], null, k)
  assert.deepEqual(zonder.facturen, [])
  assert.equal((zonder.offerte as { bedrag_excl: unknown }).bedrag_excl, null)
  assert.equal((zonder.offerte as { status: string }).status, 'verstuurd')
})

test('1-op-1: na 14 dagen zonder gesprek staat het bij de vennoot die het doet', () => {
  assert.equal(eenOpEenTeLaat('2026-11-10', null, '2026-11-24', 14), null)
  assert.equal(eenOpEenTeLaat('2026-11-10', null, '2026-11-25', 14), '2026-11-24')
  // Nog nooit een gesprek: vanaf de start.
  assert.equal(eenOpEenTeLaat(null, '2026-11-01', '2026-11-28', 14), '2026-11-15')
  assert.equal(eenOpEenTeLaat(null, null, '2026-11-28', 14), null)
  assert.equal(eenOpEenVennoot({ een_op_een_door: 'u-bram' }, 'u-marco'), 'u-bram')
  assert.equal(eenOpEenVennoot({ een_op_een_door: null }, 'u-marco'), 'u-marco')
})

test('aankopen: een medewerker altijd via de vennoot van zijn verlof, een zaakvoerder boven de drempel', () => {
  const zv = ['bram@x.be', 'chiara@x.be', 'marco@x.be']
  assert.equal(aankoopNodigGoedkeuring(50, 1000, false), true)
  assert.equal(aankoopNodigGoedkeuring(500, 1000, true), false)
  assert.equal(aankoopNodigGoedkeuring(1500, 1000, true), true)
  assert.deepEqual(aankoopGoedkeurders({ aanvragerEmail: 'student@x.be', aanvragerIsZaakvoerder: false, zaakvoerders: zv, goedkeurderEmail: 'Chiara@x.be' }), ['chiara@x.be'])
  // Geen goedkeurder gekend: de zaakvoerders (nooit niemand).
  assert.deepEqual(aankoopGoedkeurders({ aanvragerEmail: 'student@x.be', aanvragerIsZaakvoerder: false, zaakvoerders: zv, goedkeurderEmail: null }), zv)
  // Een zaakvoerder: zoals vroeger de andere twee.
  assert.deepEqual(aankoopGoedkeurders({ aanvragerEmail: 'bram@x.be', aanvragerIsZaakvoerder: true, zaakvoerders: zv, goedkeurderEmail: 'chiara@x.be' }), ['chiara@x.be', 'marco@x.be'])
})

test('deadline verschuiven: enkel vóór de deadline, met reden, nieuwe deadline en oplossing', () => {
  const nu = new Date('2026-12-01T10:00:00Z')
  const oud = '2026-12-01T16:00:00Z'
  assert.equal(kanVerschuiven(oud, nu), true)
  assert.equal(kanVerschuiven('2026-12-01T09:00:00Z', nu), false)
  assert.equal(kanVerschuiven(null, nu), false)
  const ok = { reden: 'Klant leverde de teksten niet', oplossing: 'Ik bel de klant vanmiddag', nieuwe_deadline: '2026-12-03T16:00:00Z' }
  assert.deepEqual(controleerVerschuiving(ok, oud, nu), { ok: true, reden: ok.reden, oplossing: ok.oplossing, nieuwe: '2026-12-03T16:00:00.000Z' })
  assert.equal(controleerVerschuiving({ ...ok, reden: '' }, oud, nu).ok, false)
  assert.equal(controleerVerschuiving({ ...ok, oplossing: ' ' }, oud, nu).ok, false)
  assert.equal(controleerVerschuiving({ ...ok, nieuwe_deadline: '2026-12-01T12:00:00Z' }, oud, nu).ok, false)
  // Na de deadline: niet meer verschuiven, dan is het een gemiste deadline.
  assert.equal(controleerVerschuiving(ok, '2026-12-01T09:00:00Z', nu).ok, false)
  // Registreren: enkel de nieuwe afspraak is verplicht.
  assert.equal(controleerRegistratie({}).ok, false)
  assert.deepEqual(controleerRegistratie({ nieuwe_afspraak: '  Vrijdag 12u klaar  ', reden: 'wordt genegeerd' }), { ok: true, nieuwe_afspraak: 'Vrijdag 12u klaar' })
})

test('gemiste deadline zonder verschuiving: een voorstel, nooit vanzelf geregistreerd', () => {
  const vanaf = new Date('2026-11-28T00:00:00Z'), nu = new Date('2026-12-04T12:00:00Z')
  const item = (id: string, deadline: string, status = 'open', afgerond_op: string | null = null, personen = ['u-yas']): DeadlineItem => ({ id, titel: `Taak ${id}`, deadline_op: deadline, status, afgerond_op, personen })
  const items = [
    item('a', '2026-12-02T16:00:00Z'),                                            // open en voorbij: voorstel
    item('b', '2026-12-02T16:00:00Z', 'klaar', '2026-12-02T15:00:00Z'),           // op tijd af: niets
    item('c', '2026-12-02T16:00:00Z', 'klaar', '2026-12-03T09:00:00Z'),           // pas na de deadline af: voorstel
    item('d', '2026-12-05T16:00:00Z'),                                            // nog niet voorbij (of verschoven): niets
    item('e', '2026-11-20T16:00:00Z'),                                            // van vóór de startdag: niets
    item('f', '2026-12-03T16:00:00Z', 'open', null, ['u-yas', 'u-bram']),         // twee mensen: twee voorstellen
  ]
  const v = gemisteDeadlines(items, vanaf, nu, new Set())
  assert.deepEqual(v.map((x) => `${x.item.id}:${x.userId}`).sort(), ['a:u-yas', 'c:u-yas', 'f:u-bram', 'f:u-yas'])
  assert.equal(v.find((x) => x.item.id === 'c')?.laatAf, true)
  // Wat een vennoot al besliste (registreren of niet), komt niet terug.
  const beslist = new Set([gebrokenRef('ag', 'a', '2026-12-02T16:00:00Z', 'u-yas')])
  assert.ok(!gemisteDeadlines(items, vanaf, nu, beslist).some((x) => x.item.id === 'a'))
  // Een nieuwe deadline op dezelfde taak is een nieuwe afspraak: een nieuw voorstel.
  assert.notEqual(gebrokenRef('ag', 'a', '2026-12-02T16:00:00Z', 'u-yas'), gebrokenRef('ag', 'a', '2026-12-09T16:00:00Z', 'u-yas'))
})

test('gebroken afspraken: telling over 30 dagen en de juiste volgende stap', () => {
  const nu = new Date('2026-12-20T12:00:00Z')
  const g = (deadline: string, u = 'u-yas', status = 'geregistreerd') => ({ persoon_user_id: u, deadline, status })
  const lijst = [g('2026-11-10T16:00:00Z'), g('2026-12-02T16:00:00Z'), g('2026-12-15T16:00:00Z'), g('2026-12-16T16:00:00Z', 'u-yas', 'geen'), g('2026-12-10T16:00:00Z', 'u-bram')]
  // Ouder dan 30 dagen, "geen gebroken afspraak" en iemand anders tellen niet.
  assert.equal(telGebroken(lijst, 'u-yas', nu, 30), 2)
  assert.equal(telGebroken(lijst, 'u-bram', nu, 30), 1)
  // Volgende stap: 1e keer gesprek van 5 minuten, 2e keer de 1-op-1, 3e keer (en meer) twee vennoten.
  assert.equal(volgendeStap(1), 1)
  assert.equal(volgendeStap(2), 2)
  assert.equal(volgendeStap(3), 3)
  assert.equal(volgendeStap(5), 3)
  // De derde keer in een maand: al twee geregistreerd, deze erbij = stap 3.
  assert.equal(volgendeStap(telGebroken(lijst, 'u-yas', nu, 30) + 1), 3)
  // Een vennoot telt op dezelfde manier.
  assert.equal(volgendeStap(telGebroken(lijst, 'u-bram', nu, 30) + 1), 2)
})

test('teamagenda: verlof enkel op werkdagen binnen het bereik', () => {
  // Vrijdag 4 tot dinsdag 8 december: vr, ma, di.
  assert.deepEqual(dagenInPeriode('2026-12-04', '2026-12-08', '2026-11-30', '2026-12-31'), ['2026-12-04', '2026-12-07', '2026-12-08'])
  // Beperkt tot wat je bekijkt.
  assert.deepEqual(dagenInPeriode('2026-12-04', '2026-12-08', '2026-12-07', '2026-12-07'), ['2026-12-07'])
  // Wie enkel op woensdag werkt.
  assert.deepEqual(dagenInPeriode('2026-12-01', '2026-12-10', '2026-12-01', '2026-12-31', [3]), ['2026-12-02', '2026-12-09'])
})
