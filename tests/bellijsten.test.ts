// Verkoop: bellijsten en verkoopstatistieken.
// Uitvoeren: npx tsx tests/bellijsten.test.ts
import assert from 'node:assert/strict'
import {
  koppelKolommen, leadsUitTabel, leadUitRij, sleutelsVan, webSleutel, telSleutel, naamSleutel, telefoonNummers, SleutelIndex, statusVan, nuTeBellen,
  pastInFilter, sorteer, terugbelLabel, leesUur, statVenster, statJaren, leesJaar, leesMaand, klokSeconden, urenTekst, duurTekst, statMaanden, periodeNaam, leesUitkomst, leesDatum, voorbeeldBestand, zonderNagekeken, isDubbelRef, controleerLijstNaam, standTekst, alGebeld, sorteerDubbels, leesCsv,
  type BelLead,
} from '../lib/bellijsten/model'
import { verkoopStats, cijfersVan, kaartUitkomst, persoonSleutel, lifetimeWaarden, geclosedeKlanten, collegasVan, omzetPerCollega, ranglijsten, MIN_CALLS_RATE, statDetail, type DetailLead, type DetailNotitie, type StatLead, type StatNotitie, type OmzetContract, type PersoonCijfers } from '../lib/bellijsten/stats'
import { salesActiviteit } from '../lib/sales/verkoopcijfers'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
const VANDAAG = '2026-12-15'

const lead = (over: Partial<BelLead> = {}): BelLead => ({
  id: 'l1', lijst_id: 'L', naam: 'Verzekeringen Peeters BV', contactpersoon: null, functie: null, telefoon: null, email: null, website: null,
  adres: null, gemeente: null, sector: null, btw_nummer: null, notitie: null, extra: null, bedrijf: null,
  geen_interesse_op: null, geen_interesse_door: null, geen_interesse_reden: null,
  opvolgen_op: null, opvolgen_uur: null, opvolgen_notitie: null, opvolgen_door: null, terugbel_taak_id: null,
  afspraak_op: null, afspraak_door: null, meeting_id: null, opdracht_id: null, client_id: null,
  gebeld_aantal: 0, laatst_gebeld_op: null, laatst_gebeld_door: null, volgorde: 1, created_at: '2026-12-15T08:00:00Z', ...over,
})

console.log('\nVerkoop — bellijsten\n')

test('kolommen herkennen: bedrijf, verantwoordelijke, telefoon, e-mail, website; onbekend = extra', () => {
  const k = koppelKolommen(['Bedrijfsnaam', 'Verantwoordelijke', 'GSM', 'E-mailadres', 'Website', 'Aantal werknemers', ''])
  assert.deepEqual(k, ['naam', 'contactpersoon', 'telefoon', 'email', 'website', 'extra', 'negeer'])
})

test('een rij: postcode bij de gemeente, website netjes, ongeldige mail weg, extra kolommen bewaard', () => {
  const koppen = ['Bedrijf', 'Postcode', 'Gemeente', 'Website', 'Mail', 'Werknemers']
  const l = leadUitRij(['  Bakkerij  Peeters ', '3500', 'Hasselt', 'www.bakkerijpeeters.be/', 'geen-mail', '12'], koppen, koppelKolommen(koppen))!
  assert.equal(l.naam, 'Bakkerij Peeters')
  assert.equal(l.gemeente, '3500 Hasselt')
  assert.equal(l.website, 'https://www.bakkerijpeeters.be')
  assert.equal(l.email, null)
  assert.deepEqual(l.extra, { Werknemers: '12' })
})

test('rij zonder bedrijfsnaam wordt overgeslagen, de rest komt mee', () => {
  const t = leesCsv('Bedrijf;Telefoon\nA BV;011223344\n;0470112233\nBouwbedrijf Janssens;\n')
  const r = leadsUitTabel(t)
  assert.equal(r.leads.length, 2)
  assert.equal(r.overgeslagen, 1)
})

test('een eigen keuze per kolom gaat voor op wat herkend werd', () => {
  const t = [['Naam', 'Naam contact'], ['Firma X', 'Jan']]
  const r = leadsUitTabel(t, ['naam', 'contactpersoon'])
  assert.equal(r.leads[0].contactpersoon, 'Jan')
})

test('sleutels: rechtsvorm weg, www weg, landcode weg', () => {
  const a = sleutelsVan({ naam: 'Verzekeringen Peeters BV', website: 'https://www.peeters.be/contact', telefoon: '+32 11 22 33 44', email: 'Info@Peeters.be' })
  const b = sleutelsVan({ naam: 'verzekeringen peeters bvba', website: 'peeters.be', telefoon: '011/22.33.44', email: 'info@peeters.be' })
  assert.deepEqual(a, b)
})

test('facebook-pagina: het pad telt, niet enkel facebook.com', () => {
  assert.equal(webSleutel('https://www.facebook.com/bakkerijpeeters'), 'facebook.com/bakkerijpeeters')
  assert.equal(webSleutel('facebook.com'), null)
  assert.notEqual(webSleutel('facebook.com/a'), webSleutel('facebook.com/b'))
})

test('telefoon: meerdere nummers in één veld = het eerste; te kort = geen sleutel', () => {
  assert.equal(telSleutel('011 22 33 44 / 0470 11 22 33'), '11223344')
  assert.equal(telSleutel('123'), null)
  assert.deepEqual(telefoonNummers('011/22.33.44').map((x) => x.tel), ['+3211223344'])
  assert.deepEqual(telefoonNummers('011 22 33 44 / 0470 11 22 33').map((x) => x.tel), ['+3211223344', '+32470112233'])
  assert.equal(telefoonNummers('0470 11 22 33')[0].weergave, '+32 470 11 22 33')
  assert.equal(naamSleutel('BV'), null)
})

test('index vindt dubbels op btw, website, mail, telefoon of naam, elk één keer', () => {
  const idx = new SleutelIndex<string>()
  idx.voeg('x', sleutelsVan({ naam: 'Peeters BV', website: 'peeters.be', telefoon: '011223344' }))
  const hits = idx.zoek(sleutelsVan({ naam: 'Peeters', website: 'www.peeters.be', telefoon: '+3211223344' }))
  assert.equal(hits.length, 1)
  assert.equal(hits[0].reden, 'web')
  assert.equal(idx.zoek(sleutelsVan({ naam: 'Iets anders' })).length, 0)
})

test('dubbels: klant en Pipeline eerst, dubbel in deze lijst laatst', () => {
  const d = sorteerDubbels([
    { soort: 'lijst', tekst: 'a', reden: 'naam' }, { soort: 'klant', tekst: 'b', reden: 'naam' }, { soort: 'andere_lijst', tekst: 'c', reden: 'naam' },
  ])
  assert.deepEqual(d.map((x) => x.soort), ['klant', 'andere_lijst', 'lijst'])
})

test('stand van een andere lead en "al ooit gebeld"', () => {
  assert.equal(standTekst({ gebeld_aantal: 0 }), 'nog niet gebeld')
  assert.equal(standTekst({ gebeld_aantal: 2 }), 'al 2× gebeld')
  assert.match(standTekst({ geen_interesse_op: '2026-12-03T10:00:00Z' }), /geen interesse/)
  assert.equal(alGebeld({ gebeld_aantal: 0 }), false)
  assert.equal(alGebeld({ geen_interesse_op: '2026-12-03T10:00:00Z' }), true)
})

test('status: prullenmand gaat voor, dan afspraak, dan terugbellen', () => {
  assert.equal(statusVan(lead()), 'te_bellen')
  assert.equal(statusVan(lead({ opvolgen_op: '2026-12-20' })), 'terugbellen')
  assert.equal(statusVan(lead({ opvolgen_op: '2026-12-20', afspraak_op: '2026-12-15T10:00:00Z' })), 'afspraak')
  assert.equal(statusVan(lead({ opdracht_id: 'k' })), 'afspraak')
  assert.equal(statusVan(lead({ geen_interesse_op: '2026-12-15T10:00:00Z', opdracht_id: 'k' })), 'geen_interesse')
})

test('te bellen = nog niet gebeld of terugbellen tegen vandaag; later terugbellen niet', () => {
  assert.equal(nuTeBellen(lead(), VANDAAG), true)
  assert.equal(nuTeBellen(lead({ opvolgen_op: '2026-12-15' }), VANDAAG), true)
  assert.equal(nuTeBellen(lead({ opvolgen_op: '2026-12-16' }), VANDAAG), false)
  assert.equal(pastInFilter(lead({ geen_interesse_op: 'x' }), 'alles', VANDAAG), false)
  assert.equal(pastInFilter(lead({ geen_interesse_op: 'x' }), 'prullenmand', VANDAAG), true)
})

test('sorteren: wie vandaag teruggebeld moet worden staat bovenaan, daarna de volgorde van het bestand', () => {
  const lijst = [lead({ id: 'a', volgorde: 1 }), lead({ id: 'b', volgorde: 2, opvolgen_op: '2026-12-15', opvolgen_uur: '14:00' }), lead({ id: 'c', volgorde: 3, opvolgen_op: '2026-12-14' })]
  assert.deepEqual(sorteer(lijst, 'te_bellen', VANDAAG).map((l) => l.id), ['c', 'b', 'a'])
})

test('terugbellen: label en uur', () => {
  assert.equal(terugbelLabel('2026-12-15', '14:00', VANDAAG)?.tekst, 'Terugbellen vandaag 14:00')
  assert.equal(terugbelLabel('2026-12-16', null, VANDAAG)?.tekst, 'Terugbellen morgen')
  assert.equal(terugbelLabel('2026-12-13', null, VANDAAG)?.toon, 'laat')
  assert.equal(leesUur('9u30'), '09:30')
  assert.equal(leesUur('14'), '14:00')
  assert.equal(leesUur(''), null)
  assert.equal(leesUur('25:00'), false)
})

test('lijstnaam', () => {
  assert.equal(controleerLijstNaam('  Verzekeringskantoren   regio Hasselt ').ok, true)
  assert.equal(controleerLijstNaam('x').ok, false)
})

test('per jaar en maand, 2027 telt vanaf december 2026', () => {
  assert.deepEqual(statJaren('2026-12-15'), [2027])
  assert.deepEqual(statJaren('2028-03-01'), [2028, 2027])
  assert.equal(leesJaar('2026', '2026-12-15'), 2027)
  assert.equal(leesJaar('2027', '2028-03-01'), 2027)
  assert.equal(leesJaar('abc', '2028-03-01'), 2028)
  assert.equal(leesMaand('3'), 3)
  assert.equal(leesMaand('13'), 0)
  // December 2026 telt mee bij 2027 (op vraag, 15 dec 2026).
  assert.deepEqual(statVenster(2027, 0), { van: '2026-12-01', tot: '2028-01-01' })
  assert.deepEqual(statVenster(2027, -1), { van: '2026-12-01', tot: '2027-01-01' })
  assert.deepEqual(statVenster(2028, 0), { van: '2028-01-01', tot: '2029-01-01' })
  assert.equal(leesMaand('-1', 2027), -1)
  assert.equal(leesMaand('-1', 2028), 0)
  assert.equal(statMaanden(2027)[0].label, 'December 2026')
  assert.equal(statMaanden(2028).length, 12)
  assert.equal(periodeNaam(2027, -1), 'december 2026')
  assert.equal(periodeNaam(2027, 3), 'maart 2027')
  assert.deepEqual(statVenster(2027, 2), { van: '2027-02-01', tot: '2027-03-01' })
  assert.deepEqual(statVenster(2027, 12), { van: '2027-12-01', tot: '2028-01-01' })
})

test('belklok: geknipt tot de periode, een lopende klok telt tot nu, met de hand aangepast geldt', () => {
  const ms = (t: string) => Date.parse(t)
  const van = ms('2027-02-01T00:00:00Z'), tot = ms('2027-03-01T00:00:00Z')
  assert.equal(klokSeconden({ start_op: '2027-02-03T09:00:00Z', eind_op: '2027-02-03T10:30:00Z', seconden: 5400 }, van, tot, ms('2027-02-05T00:00:00Z')), 5400)
  assert.equal(klokSeconden({ start_op: '2027-01-31T23:00:00Z', eind_op: '2027-02-01T01:00:00Z', seconden: 7200 }, van, tot, 0), 3600)
  assert.equal(klokSeconden({ start_op: '2027-02-03T09:00:00Z', eind_op: null, seconden: null }, van, tot, ms('2027-02-03T09:20:00Z')), 1200)
  // Vergeten te stoppen: 14 uur gelopen, 2 uur echt gebeld.
  assert.equal(klokSeconden({ start_op: '2027-02-03T09:00:00Z', eind_op: '2027-02-03T23:00:00Z', seconden: 7200 }, van, tot, 0), 7200)
  assert.equal(urenTekst(3 * 3600 + 25 * 60), '3u 25')
  assert.equal(urenTekst(45 * 60), '45 min')
  assert.equal(urenTekst(7200), '2u')
  // Uren, minuten en seconden.
  assert.equal(duurTekst(2 * 3600 + 5 * 60 + 9), '2u 05m 09s')
  assert.equal(duurTekst(5 * 60 + 9), '5m 09s')
  assert.equal(duurTekst(9), '9s')
  assert.equal(duurTekst(0), '0s')
})

test('dubbels: nagekeken als geen duplicaat valt weg', () => {
  const d = [{ soort: 'klant' as const, tekst: 'Al klant: X', reden: 'naam' as const, ref: 'klant:11111111-1111-1111-1111-111111111111' }, { soort: 'lijst' as const, tekst: 'Dubbel in deze lijst', reden: 'tel' as const, ref: 'lead:22222222-2222-2222-2222-222222222222' }]
  assert.equal(zonderNagekeken(d, ['klant:11111111-1111-1111-1111-111111111111']).length, 1)
  assert.equal(zonderNagekeken(d, null).length, 2)
  assert.equal(isDubbelRef('lead:22222222-2222-2222-2222-222222222222'), true)
  assert.equal(isDubbelRef('lead:; drop table'), false)
})

test('import: status uit een bestaande lijst', () => {
  assert.equal(leesUitkomst('Niet opgenomen'), 'niet_opgenomen')
  assert.equal(leesUitkomst('voicemail ingesproken'), 'niet_opgenomen')
  assert.equal(leesUitkomst('Geen interesse'), 'geen_interesse')
  assert.equal(leesUitkomst('Niet geïnteresseerd'), 'geen_interesse')
  assert.equal(leesUitkomst('geen afspraak'), 'geen_interesse')
  assert.equal(leesUitkomst('Later terugbellen'), 'terugbellen')
  assert.equal(leesUitkomst('Terugbellen'), 'terugbellen')
  assert.equal(leesUitkomst('Callback'), 'terugbellen')
  assert.equal(leesUitkomst('Afspraak vastgelegd'), 'afspraak')
  assert.equal(leesUitkomst('Meeting ingepland'), 'afspraak')
  assert.equal(leesUitkomst(''), null)
  assert.equal(leesUitkomst('Te bellen'), null)
  assert.equal(leesUitkomst('Mail gestuurd'), 'onbekend')
})

test('import: datums zoals ze in Excel of een csv staan', () => {
  assert.equal(leesDatum('2026-12-10'), '2026-12-10')
  assert.equal(leesDatum('10/12/2026'), '2026-12-10')
  assert.equal(leesDatum('10-12-2026'), '2026-12-10')
  assert.equal(leesDatum('10.12.26'), '2026-12-10')
  assert.equal(leesDatum('5 januari 2027'), '2027-01-05')
  assert.equal(leesDatum('di 5 jan 2027'), '2027-01-05')
  assert.equal(leesDatum('46366'), '2026-12-10')
  assert.equal(leesDatum('31/02/2027'), null)
  assert.equal(leesDatum('morgen'), null)
  assert.equal(leesDatum(''), null)
})

test('import: status, gebeld op, terugbellen op en gebeld door; onbekende status blijft bewaard', () => {
  const t = leesCsv(voorbeeldBestand())
  const keuze = koppelKolommen(t[0])
  assert.deepEqual(keuze.slice(11), ['status', 'gebeld_op', 'terugbellen_op', 'door'])
  const r = leadsUitTabel(t)
  assert.equal(r.leads[0].uitkomst, undefined)
  assert.equal(r.leads[1].uitkomst, 'terugbellen')
  assert.equal(r.leads[1].gebeld_op, '2026-12-10')
  assert.equal(r.leads[1].terugbellen_op, '2027-01-05')
  assert.equal(r.leads[1].door, 'Marco')
  const onbekend = leadUitRij(['Firma X', 'Mail gestuurd'], ['Bedrijf', 'Status'], ['naam', 'status'])!
  assert.equal(onbekend.uitkomst, null)
  assert.deepEqual(onbekend.extra, { Status: 'Mail gestuurd' })
})

test('archief: enkel bij Archief, niet te bellen, telt als duplicaat met "gearchiveerd"', () => {
  const l = lead({ gearchiveerd_op: '2026-12-15T10:00:00Z', opvolgen_op: '2026-12-10' })
  assert.equal(pastInFilter(l, 'archief', VANDAAG), true)
  assert.equal(pastInFilter(l, 'te_bellen', VANDAAG), false)
  assert.equal(pastInFilter(l, 'terugbellen', VANDAAG), false)
  assert.equal(pastInFilter(l, 'alles', VANDAAG), false)
  assert.equal(nuTeBellen(l, VANDAAG), false)
  assert.equal(pastInFilter(lead(), 'archief', VANDAAG), false)
  assert.equal(standTekst({ gebeld_aantal: 2, gearchiveerd_op: '2026-12-15T10:00:00Z' }), 'al 2× gebeld, gearchiveerd (15 dec)')
})

console.log('\nVerkoop — statistieken\n')

const not = (abm_id: string, uitkomst: string, door = 'Marco', door_id: string | null = 'u-marco'): StatNotitie => ({ abm_id, uitkomst, door, door_id, created_at: '2026-12-15T09:00:00Z' })
const sl = (over: Partial<StatLead> & { id: string }): StatLead => ({ lijst_id: 'L', opdracht_id: null, geen_interesse_op: null, afspraak_op: null, meeting_id: null, opvolgen_op: null, opvolgen_door: null, opvolgen_door_id: null, ...over })

test('cold calls: niet opgenomen telt niet; geen interesse, terugbellen en afspraak wel', () => {
  const leads = new Map([['a', sl({ id: 'a', opdracht_id: 'k1' })], ['b', sl({ id: 'b', opdracht_id: 'k2' })], ['c', sl({ id: 'c' })], ['d', sl({ id: 'd' })]])
  const kaarten = new Map([['k1', 'getekend'], ['k2', 'geen_interesse']])
  const c = cijfersVan([not('a', 'niet_opgenomen'), not('a', 'afspraak'), not('b', 'afspraak'), not('c', 'geen_interesse'), not('d', 'terugbellen')], leads, kaarten)
  // Niet opgenomen is geen cold call (definitie van 15 dec 2026, ronde 2).
  assert.equal(c.belletjes, 4)
  assert.equal(c.gebeld, 4)
  assert.equal(c.nietOpgenomen, 1)
  assert.equal(c.gesprekken, 4)
  assert.equal(c.afspraken, 2)
  assert.equal(c.afspraakRatio, 50)
  assert.equal(c.gewonnen, 1)
  assert.equal(c.verloren, 1)
  assert.equal(c.closingRate, 50)
})

test('kaart: getekend, in uitvoering of afgerond = gewonnen', () => {
  assert.equal(kaartUitkomst('getekend'), 'gewonnen')
  assert.equal(kaartUitkomst('bezig'), 'gewonnen')
  assert.equal(kaartUitkomst('afgerond'), 'gewonnen')
  assert.equal(kaartUitkomst('open'), 'lopend')
  assert.equal(kaartUitkomst('geannuleerd'), 'verloren')
})

test('per persoon, met wie nog moet terugbellen (ook zonder belletje in de periode)', () => {
  const leads = [sl({ id: 'a' }), sl({ id: 'b', opvolgen_op: '2026-12-10', opvolgen_door: 'Bram', opvolgen_door_id: 'u-bram' }), sl({ id: 'c', opvolgen_op: '2026-12-20', opvolgen_door: 'Bram', opvolgen_door_id: 'u-bram' })]
  const s = verkoopStats({ notities: [not('a', 'afspraak')], leads, kaarten: new Map(), lijsten: [{ id: 'L', naam: 'Boekhouders' }], vandaag: VANDAAG })
  const bram = s.perPersoon.find((p) => p.naam === 'Bram')!
  assert.equal(bram.openTerugbellen, 2)
  assert.equal(bram.teLaat, 1)
  assert.equal(bram.belletjes, 0)
  assert.equal(s.perPersoon[0].naam, 'Marco')
  assert.equal(s.perLijst[0].leads, 3)
  assert.equal(s.perLijst[0].openTerugbellen, 2)
})

test('open terugbellen: een gearchiveerde lead telt niet', () => {
  const s = verkoopStats({ notities: [], leads: [sl({ id: 'a', opvolgen_op: '2026-12-10', opvolgen_door: 'Bram', opvolgen_door_id: 'u-bram', gearchiveerd_op: '2026-12-15T10:00:00Z' })], kaarten: new Map(), lijsten: [], vandaag: VANDAAG })
  assert.equal(s.perPersoon.length, 0)
})

test('filter op één persoon', () => {
  const s = verkoopStats({ notities: [not('a', 'afspraak'), not('b', 'geen_interesse', 'Chiara', 'u-chiara')], leads: [sl({ id: 'a' }), sl({ id: 'b' })], kaarten: new Map(), lijsten: [], vandaag: VANDAAG, persoon: persoonSleutel('u-chiara', 'Chiara') })
  assert.equal(s.totaal.belletjes, 1)
  assert.equal(s.totaal.geenInteresse, 1)
  assert.equal(s.perPersoon.length, 1)
})

test('geen hit en uren gebeld per persoon', () => {
  const leads = [sl({ id: 'a' }), sl({ id: 'b' }), sl({ id: 'c' })]
  const s = verkoopStats({
    notities: [not('a', 'niet_opgenomen'), not('a', 'afspraak'), not('b', 'geen_interesse'), not('c', 'terugbellen')],
    leads, kaarten: new Map(), lijsten: [], vandaag: VANDAAG,
    klok: [{ user_id: 'u-marco', naam: 'Marco', seconden: 3600 }, { user_id: 'u-marco', naam: 'Marco', seconden: 1800 }, { user_id: 'u-bram', naam: 'Bram', seconden: 600 }],
  })
  // Geen hit = geen interesse + afspraak zonder resultaat; terugbellen en niet opgenomen niet.
  assert.equal(s.totaal.geenHit, 1)
  assert.equal(s.totaal.seconden, 6000)
  assert.equal(s.perPersoon.find((p) => p.naam === 'Marco')!.seconden, 5400)
  assert.equal(s.perPersoon.find((p) => p.naam === 'Bram')!.belletjes, 0)
  assert.equal(s.perPersoon.find((p) => p.naam === 'Bram')!.seconden, 600)
})

test('klantwaarde over de hele looptijd: facturen en maandreeksen, geen WAM of setter', () => {
  const w = lifetimeWaarden({
    facturen: [
      { client_id: 'K', amount_excl: 1000, status: 'verstuurd', kind: 'client' },
      { client_id: 'K', amount_excl: 500, status: 'te_versturen', kind: 'client' },
      { client_id: 'K', amount_excl: 999, status: 'te_versturen', kind: 'wam' },
      { client_id: 'K', amount_excl: 300, status: 'concept', kind: 'client' },
    ],
    reeksen: [{ id: 'R', client_id: 'K', start_month: '2027-01', end_month: '2027-12', amount_excl: 100, active: true, deleted_at: null }],
    maanden: [
      { recurring_id: 'R', month: '2027-01', status: 'verstuurd', amount_excl: 100, invoice_id: null, verwijderd_op: null },
      { recurring_id: 'R', month: '2027-02', status: 'te_versturen', amount_excl: 100, invoice_id: 'f1', verwijderd_op: null },
      { recurring_id: 'R', month: '2027-03', status: 'te_versturen', amount_excl: 100, invoice_id: null, verwijderd_op: '2027-03-02' },
    ],
    huidigeMaand: '2027-02',
  }).get('K')!
  // 1000 + 500 + 10 maanden van 100 (januari gefactureerd, februari is een eigen factuur, maart weggehaald).
  assert.equal(w.gefactureerd, 1100)
  assert.equal(w.teFactureren, 1400)
  assert.equal(w.totaal, 2500)
})

test('klantwaarde: een geannuleerde maand telt niet, en van een reeks zonder getekend contract enkel wat al vertrok', () => {
  const reeks = { id: 'R', client_id: 'K', start_month: '2027-01', end_month: '2027-04', amount_excl: 100, active: true, deleted_at: null }
  const maand = (month: string, status: string) => ({ recurring_id: 'R', month, status, amount_excl: 100, invoice_id: null, verwijderd_op: null })
  const waarde = (wacht: boolean) => lifetimeWaarden({ facturen: [], reeksen: [{ ...reeks, wacht }], maanden: [maand('2027-01', 'betaald'), maand('2027-02', 'geannuleerd'), maand('2027-03', 'te_versturen')], huidigeMaand: '2027-02' }).get('K')
  assert.deepEqual([waarde(false), waarde(true)], [{ gefactureerd: 100, teFactureren: 200, totaal: 300 }, { gefactureerd: 100, teFactureren: 0, totaal: 100 }])
})

test('klantwaarde: stopt een reeks of wordt ze korter, dan blijft wat al gefactureerd is tellen', () => {
  const reeks = { id: 'R', client_id: 'K', start_month: '2027-01', end_month: '2027-12', amount_excl: 145, active: true, deleted_at: null as string | null }
  const maanden = ['2027-01', '2027-02', '2027-03'].map((month) => ({ recurring_id: 'R', month, status: 'verstuurd', amount_excl: null, invoice_id: null, verwijderd_op: null }))
  const waarde = (x: Partial<typeof reeks>) => lifetimeWaarden({ facturen: [], reeksen: [{ ...reeks, ...x }], maanden, huidigeMaand: '2027-03' }).get('K')
  assert.deepEqual(waarde({}), { gefactureerd: 435, teFactureren: 9 * 145, totaal: 12 * 145 })
  assert.deepEqual(waarde({ active: false, deleted_at: '2027-03-20T10:00:00Z' }), { gefactureerd: 435, teFactureren: 0, totaal: 435 })
  // Start later of einde vroeger gezet: enkel de open maanden volgen.
  assert.deepEqual(waarde({ start_month: '2027-02', end_month: '2027-02' }), { gefactureerd: 435, teFactureren: 0, totaal: 435 })
})

test('geclosed via cold calling: wie zette de afspraak, wie closte', () => {
  const leads = new Map([['a', sl({ id: 'a', opdracht_id: 'k1' })], ['b', sl({ id: 'b', opdracht_id: 'k2' })]])
  const kaarten = new Map([
    ['k1', { status: 'getekend', client_id: 'K1', klant: 'Bakkerij Peeters', verantwoordelijke: 'Bram' }],
    ['k2', { status: 'open', client_id: null, klant: 'Garage Jansen', verantwoordelijke: 'Marco' }],
  ])
  const r = geclosedeKlanten([not('a', 'afspraak'), not('a', 'afspraak'), not('b', 'afspraak')], leads, kaarten)
  assert.equal(r.length, 1)
  assert.equal(r[0].klant, 'Bakkerij Peeters')
  assert.equal(r[0].setter, 'Marco')
  assert.equal(r[0].closer, 'Bram')
})

test('verkoopcijfers: geen interesse telt niet als interesse, afspraak wel als gesprek', () => {
  const a = salesActiviteit([
    { door: 'Marco', uitkomst: 'geen_interesse', soort: 'gesprek', created_at: 'x' },
    { door: 'Marco', uitkomst: 'afspraak', soort: 'gesprek', created_at: 'x' },
    { door: 'Marco', uitkomst: 'niet_opgenomen', soort: 'gesprek', created_at: 'x' },
  ])[0]
  assert.equal(a.gesprekken, 3)
  assert.equal(a.interesse, 1)
  assert.equal(a.gesproken, 2)
  assert.equal(a.nietOpgenomen, 1)
})

test('omzet per collega: gezamenlijke lead telt bij Marco en Bram, de waarde half-half', () => {
  assert.deepEqual(collegasVan('Gezamenlijke lead'), ['Marco', 'Bram'])
  assert.deepEqual(collegasVan('Chiara'), ['Chiara'])
  assert.deepEqual(collegasVan(null), [])
  const c = (id: string, verantwoordelijke: string | null, waarde: number | null, getekendOp: string): OmzetContract => ({ id, titel: id, klant: id, clientId: null, getekendOp, waarde, verantwoordelijke })
  const o = omzetPerCollega([c('a', 'Bram', 10000, '2027-01-05'), c('b', 'Gezamenlijke lead', 6000, '2027-02-01'), c('c', 'Marco', null, '2027-01-20'), c('d', 'Chiara', 2000, '2027-01-02')])
  assert.equal(o.totaal, 18000)
  assert.deepEqual(o.perCollega.map((p) => [p.naam, p.omzet, p.aantal, p.zonderWaarde]), [['Bram', 13000, 2, 0], ['Marco', 3000, 2, 1], ['Chiara', 2000, 1, 0]])
  assert.deepEqual(o.rijen.map((r) => r.id), ['b', 'c', 'a', 'd'])
  assert.deepEqual(o.rijen[0].wie, ['Marco', 'Bram'])
})

test('ranglijsten: hoogste eerst, enkel wie iets deed, rate pas vanaf genoeg calls', () => {
  const p = (naam: string, x: Partial<PersoonCijfers>): PersoonCijfers => ({ ...cijfersVan([], new Map(), new Map()), sleutel: `naam:${naam.toLowerCase()}`, naam, openTerugbellen: 0, teLaat: 0, ...x })
  const r = ranglijsten(
    [p('Marco', { belletjes: 40, afspraken: 4, seconden: 7200, afspraakPerBelletje: 10 }), p('Jonathan', { belletjes: MIN_CALLS_RATE - 1, afspraken: 5, seconden: 9000, afspraakPerBelletje: 55.6 }), p('Chiara', {})],
    [{ naam: 'Bram', aantal: 3 }, { naam: 'Marco', aantal: 1 }],
  )
  const van = (s: string) => r.find((x) => x.soort === s)!.rij.map((x) => [x.naam, x.waarde])
  assert.deepEqual(van('closer'), [['Bram', 3], ['Marco', 1]])
  assert.deepEqual(van('setter'), [['Jonathan', 5], ['Marco', 4]])
  assert.deepEqual(van('calls'), [['Marco', 40], ['Jonathan', 9]])
  assert.deepEqual(van('uren'), [['Jonathan', 9000], ['Marco', 7200]])
  assert.deepEqual(van('rate'), [['Marco', 10]])
})

test('detail achter de tegels: zelfde regels als de cijfers', () => {
  const dl = (id: string, x: Partial<DetailLead> = {}): DetailLead => ({
    id, lijst_id: 'L', opdracht_id: null, geen_interesse_op: null, afspraak_op: null, meeting_id: null, opvolgen_op: null, opvolgen_door: null, opvolgen_door_id: null,
    naam: `Lead ${id}`, contactpersoon: null, telefoon: null, opvolgen_uur: null, opvolgen_notitie: null, terugbel_taak_id: null, ...x,
  })
  const nt = (abm_id: string, uitkomst: string, door: string, created_at: string, tekst: string | null = null): DetailNotitie => ({ abm_id, uitkomst, door, door_id: null, created_at, tekst })
  const leads = new Map<string, DetailLead>([
    ['a', dl('a', { afspraak_op: 'x', opdracht_id: 'k1' })],
    ['b', dl('b', { afspraak_op: 'x', opdracht_id: 'k2' })],
    ['c', dl('c', { geen_interesse_op: 'x' })],
    ['d', dl('d', { opvolgen_op: '2026-12-10', opvolgen_door: 'Bram', terugbel_taak_id: 't1', opvolgen_notitie: 'na de feestdagen' })],
    ['e', dl('e', { opvolgen_op: '2026-12-20', opvolgen_uur: '10:00', opvolgen_door: 'Marco' })],
    ['f', dl('f', { opvolgen_op: '2026-12-01', opvolgen_door: 'Bram', gearchiveerd_op: 'x' })],
  ])
  const kaarten = new Map([['k1', 'getekend'], ['k2', 'geannuleerd']])
  const notities = [
    nt('a', 'afspraak', 'Bram', '2026-12-02T10:00:00Z'), nt('a', 'afspraak', 'Bram', '2026-12-03T10:00:00Z', 'Ingepland via een andere weg: via WhatsApp'),
    nt('b', 'afspraak', 'Marco', '2026-12-04T10:00:00Z'),
    nt('c', 'geen_interesse', 'Bram', '2026-12-05T10:00:00Z', 'Doen het zelf'),
    nt('d', 'terugbellen', 'Bram', '2026-12-06T10:00:00Z'),
  ]
  const d = statDetail({ notities, leads, kaarten, vandaag: VANDAAG })
  // Afspraken: één per lead, het laatste belletje, met wat er van de kaart werd.
  assert.deepEqual(d.afspraken.map((r) => [r.leadId, r.wie, r.uitkomst, r.andereWeg]), [['b', 'Marco', 'verloren', false], ['a', 'Bram', 'gewonnen', true]])
  // Geen hit: geen interesse plus de afspraak die niets werd; telt zoals de tegel.
  assert.deepEqual(d.geenHit.map((r) => [r.leadId, r.soort, r.tekst]), [['c', 'geen_interesse', 'Doen het zelf'], ['b', 'verloren', null]])
  const c = cijfersVan(notities, leads, kaarten)
  assert.equal(d.geenHit.length, c.geenHit)
  assert.equal(d.afspraken.length, c.afspraken)
  // Terugbellen: wie nu nog moet, wat het eerst moest bovenaan; gearchiveerd niet.
  assert.deepEqual(d.terugbellen.map((r) => [r.leadId, r.wie, r.teLaat, r.taakId, r.uur]), [['d', 'Bram', true, 't1', null], ['e', 'Marco', false, null, '10:00']])
  assert.equal(d.terugbellen[0].tekst, 'na de feestdagen')
  // Filter op één persoon: zijn belletjes en zijn terugbellers.
  const bram = statDetail({ notities, leads, kaarten, vandaag: VANDAAG, persoon: persoonSleutel(null, 'Bram') })
  assert.deepEqual(bram.afspraken.map((r) => r.leadId), ['a'])
  assert.deepEqual(bram.geenHit.map((r) => r.leadId), ['c'])
  assert.deepEqual(bram.terugbellen.map((r) => r.leadId), ['d'])
})

console.log(`\n${n} tests geslaagd\n`)
