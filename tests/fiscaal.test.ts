// Boekhouding & Fiscaal: deadlines, generator, kleuren, herinneringen en bijwerken.
import assert from 'node:assert/strict'
import {
  STANDAARD_INSTELLINGEN, leesInstellingen, genereer, plusMaanden, werkdagVanMaand, pasen, isFeestdag, avDeadline, neerleggingDeadline,
  afsluitdata, aanslagjaarVan, kleurVan, rodeWaarschuwing, herinneringVoor, isAfgewerkt, bijwerking, nieuweRij, isVervallen,
  controleerWijziging, dashboard, uboWijziging, dividend, factuurOpvolging, volgendOpvolgmoment, deadlineUitVarianten, leesBedrag,
  spiegelVan, type FiscaleTaak, type Sjabloon, type Instellingen,
} from '../lib/fiscaal/model'

const vandaag = '2026-12-20'
const inst = leesInstellingen(null)
const alle = genereer(inst, { vandaag })
const s = (k: string) => alle.find((x) => x.sleutel === k)

// ── Datums ──
assert.equal(plusMaanden('2026-12-31', 6), '2027-06-30', '31 dec + 6 maanden = 30 juni')
assert.equal(plusMaanden('2026-12-31', 7), '2027-07-31', '31 dec + 7 maanden = 31 juli')
assert.equal(plusMaanden('2026-11-06', 1), '2026-12-06', 'gewone dag blijft')
assert.equal(plusMaanden('2027-01-31', 1), '2027-02-28', '31 jan + 1 = 28 feb')
assert.equal(pasen(2027), '2027-03-28', 'Pasen 2027')
assert.ok(isFeestdag('2027-03-29'), 'Paasmaandag 2027')
assert.ok(isFeestdag('2027-07-21'), 'nationale feestdag')
assert.equal(werkdagVanMaand(2027, 1, 5), '2027-01-08', 'vijfde werkdag januari 2027 (1 januari is een feestdag)')

// ── Btw ──
assert.equal(s('btw:ez:2026-Q4')?.wettelijke_deadline, '2027-01-25', 'Q4 2026: 25 januari 2027')
assert.equal(s('btw:ez:2026-Q4')?.interne_deadline, '2027-01-15', 'interne deadline tien dagen eerder')
assert.equal(s('btw:bv:2027-Q1')?.wettelijke_deadline, '2027-04-25', 'Q1 2027: 25 april')
assert.equal(s('btw:bv:2027-Q2')?.wettelijke_deadline, '2027-07-25', 'Q2 2027: 25 juli')
assert.equal(s('btw:bv:2027-Q3')?.wettelijke_deadline, '2027-10-25', 'Q3 2027: 25 oktober')
assert.equal(s('btw:ez:2027-Q4')?.wettelijke_deadline, '2028-01-25', 'Q4 2027: 25 januari 2028')
assert.equal(s('btw:ez:2026-Q3'), undefined, 'nooit een periode van vóór de module')
assert.equal(s('btw:ez:2026-Q4')?.checklist.length, 12, 'btw-checklist met twaalf punten')
assert.equal(s('btw:ez:2026-Q4')?.begin?.bedrag_terug, 4591.79, 'Q4 2026 eenmanszaak: voorlopig btw-tegoed')
assert.match(s('btw:ez:2026-Q4')?.begin?.notities ?? '', /31 maart 2027/, 'verwachte uiterste terugbetaling')
assert.equal(s('btw:bv:2026-Q4')?.begin, undefined, 'het tegoed staat enkel bij de eenmanszaak')
const maand = genereer(leesInstellingen({ bv: { btw_regime: 'maand' } }), { vandaag })
assert.ok(maand.some((x) => x.sleutel === 'btw:bv:2027-M02'), 'maandaangever: per maand')
assert.ok(!maand.some((x) => x.sleutel === 'btw:bv:2027-Q1'), 'maandaangever: geen kwartaal meer voor de BV')
assert.ok(maand.some((x) => x.sleutel === 'btw:ez:2027-Q1'), 'de eenmanszaak blijft per kwartaal')

// ── Intracommunautair ──
assert.ok(s('icc:ez:2027-Q1'), 'controletaak per kwartaal')
assert.equal(s('icc:ez:2027-Q1')?.checklist.length, 6)
assert.equal(s('ic:ez:2027-Q1'), undefined, 'geen opgave zonder intracommunautaire handelingen')
assert.equal(s('plh:ic:ez')?.actief, false, 'wel een plaatshouder, niet actief')
const metIc = genereer(leesInstellingen({ eenmanszaak: { ic: true } }), { vandaag })
assert.equal(metIc.find((x) => x.sleutel === 'ic:ez:2027-Q1')?.wettelijke_deadline, '2027-04-25', 'met IC: opgave per kwartaal, zelfde deadline')

// ── Klantenlisting, sociale bijdragen, vennootschapsbijdrage ──
assert.equal(s('kl:ez:2026')?.wettelijke_deadline, '2027-03-31', 'klantenlisting eenmanszaak over 2026')
assert.equal(s('kl:bv:2026')?.wettelijke_deadline, '2027-03-31', 'klantenlisting BV over 2026')
assert.equal(s('sb:ez:2027-Q2')?.wettelijke_deadline, '2027-06-30')
assert.equal(s('sb:ez:2027-Q2')?.interne_deadline, '2027-06-23', 'sociale bijdragen: zeven dagen eerder')
assert.equal(s('sb:ez:2026-Q4')?.wettelijke_deadline, '2026-12-31')
assert.equal(s('vbijdr:bv:2026')?.wettelijke_deadline, '2027-02-28', 'oprichting in november: laatste dag van de derde maand erna')
assert.equal(s('vbijdr:bv:2026')?.titel, 'Vrijstelling vennootschapsbijdrage controleren en bevestiging bewaren')
assert.match(s('vbijdr:bv:2026')?.begin?.notities ?? '', /Liantis/)
assert.equal(s('vbijdr:bv:2027')?.wettelijke_deadline, '2027-06-30')
assert.ok(s('vbijdr:bv:2027')?.deadline_te_bevestigen, 'nog te bevestigen')

// ── Personenbelasting en vennootschapsbelasting ──
assert.equal(s('pb:ez:2027:indienen')?.wettelijke_deadline, null, 'personenbelasting: nog te bevestigen')
assert.ok(s('pb:ez:2027:indienen')?.deadline_te_bevestigen)
assert.equal(s('pb:ez:2027:deadline')?.startdatum, '2027-05-01', 'controle op 1 mei')
assert.equal(s('pb:ez:2027:documenten')?.titel, 'Documenten personenbelasting verzamelen')
assert.equal(deadlineUitVarianten({ papier: '2027-06-30', tax_on_web: '2027-07-15', complex: null, mandataris: '2027-10-15', gekozen: 'mandataris' }), '2027-10-15', 'gekozen manier telt')
assert.equal(deadlineUitVarianten({ papier: '2027-06-30', tax_on_web: '2027-07-15', complex: null, mandataris: null, gekozen: null }), '2027-06-30', 'anders de vroegste')
assert.deepEqual(afsluitdata(inst, 2028), ['2026-12-31', '2027-12-31', '2028-12-31'], 'boekjaar volgt de afsluitdatum')
assert.equal(aanslagjaarVan('2026-12-31'), 2027)
assert.equal(aanslagjaarVan('2027-06-30'), 2027)
assert.equal(s('vb:bv:2026-12-31:indienen')?.wettelijke_deadline, '2027-07-31', 'Biztax: indicatief zeven maanden na afsluiting')
assert.ok(s('vb:bv:2026-12-31:indienen')?.deadline_te_bevestigen)
assert.equal(s('vb:bv:2027:biztaxdeadline')?.startdatum, '2027-05-01')

// ── Jaarrekening en algemene vergadering ──
assert.equal(avDeadline(inst, '2026-12-31'), '2027-06-30', 'AV binnen zes maanden')
assert.equal(neerleggingDeadline(inst, '2026-12-31'), '2027-07-30', 'neerlegging 30 juli bij goedkeuring op 30 juni')
assert.equal(neerleggingDeadline(inst, '2026-12-31', '2027-05-20'), '2027-06-19', '30 dagen na een vroegere goedkeuring')
assert.equal(neerleggingDeadline(inst, '2026-12-31', '2027-07-25'), '2027-07-31', 'nooit later dan zeven maanden')
assert.equal(avDeadline(leesInstellingen({ bv: { av_datum: '06-10' } }), '2026-12-31'), '2027-06-10', 'datum uit de statuten')
assert.equal(s('av:bv:2026-12-31')?.checklist.length, 8)
const ander = genereer(leesInstellingen({ bv: { boekjaar_einde: '06-30', eerste_boekjaar_einde: '2027-06-30' } }), { vandaag })
assert.ok(ander.some((x) => x.sleutel === 'jr:bv:2027-06-30:neerleggen'), 'ander boekjaar: andere taken')
assert.equal(ander.find((x) => x.sleutel === 'jr:bv:2027-06-30:voorleggen')?.wettelijke_deadline, '2027-12-31')

// ── Voorafbetalingen ──
assert.equal(s('va:ez:2027:1')?.wettelijke_deadline, '2027-04-10')
assert.ok(s('va:ez:2027:1')?.deadline_te_bevestigen, '10 april 2027 is een zaterdag: nakijken')
assert.ok(!s('va:ez:2027:4')?.deadline_te_bevestigen, '20 december 2027 is een maandag')
assert.equal(s('va:bv:2027-12-31:4')?.wettelijke_deadline, '2027-12-20')
assert.equal(s('va:bv:2026-12-31:1'), undefined, 'geen voorafbetalingen voor het korte eerste boekjaar')
assert.equal(s('vac:beide:2027')?.startdatum, '2027-01-01')

// ── UBO, fiches, bedrijfsvoorheffing, lonen ──
assert.equal(s('ubow:bv:oprichting')?.wettelijke_deadline, '2026-12-06', 'binnen één maand na oprichting')
assert.ok(s('ubo:bv:jaarlijks:onbekend')?.deadline_te_bevestigen, 'zonder datum van de laatste bevestiging: nog te bevestigen')
const ubo = genereer(leesInstellingen({ bv: { ubo_laatste: '2026-12-01' } }), { vandaag }).find((x) => x.serie === 'ubo:bv')
assert.equal(ubo?.wettelijke_deadline, '2027-12-01', 'jaarlijkse bevestiging op de datum van de laatste')
assert.ok(ubo?.herinneringen.includes(30), 'een maand vooraf herinneren')
assert.equal(uboWijziging('x', '2027-03-15', 'Nieuwe aandeelhouder', inst).wettelijke_deadline, '2027-04-15', 'wijziging: binnen één maand')
assert.equal(s('fiche:bv:2026:28120')?.wettelijke_deadline, '2027-02-28', 'fiche 281.20 vóór 1 maart')
assert.equal(s('fiche:bv:2026:28150')?.actief, false, 'fiche 281.50 enkel na activeren')
assert.equal(s('fiche:bv:2026:28110')?.actief, false, '281.10 niet zonder personeel')
assert.ok(s('plh:bvh:bv') && !alle.some((x) => x.sleutel.startsWith('bvh:')), 'geen bedrijfsvoorheffing zonder lonen')
const loon = genereer(leesInstellingen({ bv: { bv_regime: 'maand', personeel: true } }), { vandaag })
assert.equal(loon.find((x) => x.sleutel === 'bvh:bv:2027-M01')?.wettelijke_deadline, '2027-02-15', 'bedrijfsvoorheffing: de 15de van de maand erna')
assert.equal(loon.find((x) => x.sleutel === 'dmfa:bv:2027-Q1')?.wettelijke_deadline, '2027-04-30', 'DmfA: laatste dag van de maand na het kwartaal')
assert.equal(loon.find((x) => x.sleutel === 'fiche:bv:2026:28110')?.actief, true, '281.10 actief met personeel')
assert.ok(!loon.some((x) => x.sleutel === 'plh:lonen:bv'), 'met personeel geen plaatshouder')

// ── Facturatie, afsluiting, conditioneel, dividend ──
assert.equal(s('fact:bv:2026-12')?.interne_deadline, '2027-01-08', 'facturatie december: vijfde werkdag van januari')
assert.match(s('fact:bv:2026-12')?.uitleg ?? '', /Peppol/, 'Peppol-waarschuwing')
assert.equal(s('fact:bv:2026-11'), undefined, 'november 2026 lag al voorbij')
assert.equal(s('afs:ez:2026')?.checklist.length, 12)
assert.equal(s('afs:bv:2026-12-31')?.checklist.length, 10)
assert.equal(alle.filter((x) => x.sleutel.startsWith('cond:')).length, 14 - 2, 'twaalf losse conditionele taken (OSS en Intrastat via de instellingen)')
assert.ok(alle.filter((x) => x.sleutel.startsWith('cond:')).every((x) => !x.actief), 'standaard niet actief')
const div = dividend('d1', '2027-05-01', ['VVPR-bis', 'iets'], inst)
assert.equal(div.length, 7)
assert.equal(div.find((x) => x.sleutel.endsWith(':betalen'))?.wettelijke_deadline, '2027-05-16', 'roerende voorheffing binnen 15 dagen')
assert.deepEqual(div[0].begin?.labels, ['VVPR-bis'], 'enkel de gekende labels')

// ── Geen dubbele sleutels ──
assert.equal(new Set(alle.map((x) => x.sleutel)).size, alle.length, 'elke sleutel één keer')

// ── Stand van een taak ──
const taak = (sj: Sjabloon, extra: Partial<FiscaleTaak> = {}): FiscaleTaak => ({
  ...(nieuweRij(sj, 'Bram Reinquin') as unknown as FiscaleTaak), id: 't1', deadline_varianten: sj.deadline_varianten ?? null,
  bedrag_te_betalen: null, betaaldatum: null, indieningsdatum: null, terugbetaling_aangevraagd: false, bevestigd_door_boekhouder: false,
  betaling_uitgevoerd: false, aangepast: [], ag_item_id: null, agenda_afdruk: null, created_at: '', updated_at: '', ...extra,
})
const btw = taak(s('btw:ez:2026-Q4')!)
assert.equal(kleurVan(btw, vandaag), 'geen', 'nog meer dan 30 dagen')
assert.equal(kleurVan(btw, '2027-01-02'), 'geel', 'binnen 30 dagen')
assert.equal(kleurVan(btw, '2027-01-20'), 'oranje', 'binnen zeven dagen')
assert.equal(kleurVan(btw, '2027-01-26'), 'rood', 'te laat')
assert.ok(rodeWaarschuwing(btw, '2027-01-20'), 'rode waarschuwing binnen zeven dagen')
assert.ok(!rodeWaarschuwing({ ...btw, status: 'ingediend' }, '2027-01-20'), 'ingediend: geen waarschuwing')
assert.equal(kleurVan({ ...btw, status: 'ingediend' }, '2027-01-20'), 'blauw', 'ingediend met tegoed: terugbetaling verwacht')
assert.equal(kleurVan({ ...btw, status: 'betaald' }, '2027-01-20'), 'groen')
assert.equal(kleurVan({ ...btw, actief: false }, '2027-01-20'), 'grijs')
assert.equal(kleurVan({ ...btw, status: 'niet_van_toepassing' }, '2027-01-20'), 'grijs')
assert.ok(!isAfgewerkt({ ...btw, status: 'ingediend', bedrag_te_betalen: 500 }), 'ingediend maar nog te betalen')
assert.ok(isAfgewerkt({ ...btw, status: 'ingediend', bedrag_te_betalen: 500, betaling_uitgevoerd: true }), 'ingediend en betaald')
assert.deepEqual(herinneringVoor(btw, '2026-12-27')?.drempel, 30, 'herinnering 30 dagen vooraf')
assert.equal(herinneringVoor(btw, '2027-01-12')?.drempel, 14)
assert.equal(herinneringVoor(btw, '2027-01-25')?.drempel, 0, 'op de dag zelf')
assert.equal(herinneringVoor(btw, '2027-01-27')?.drempel, -1, 'te laat')
assert.equal(herinneringVoor(btw, '2026-12-01'), null, 'nog geen herinnering')
assert.equal(herinneringVoor({ ...btw, status: 'betaald' }, '2027-01-25'), null)

// ── Bijwerken ──
const inst2: Instellingen = leesInstellingen({ eenmanszaak: { boekhouder: 'Carmans' } })
const nieuw = genereer(inst2, { vandaag }).find((x) => x.sleutel === 'btw:ez:2026-Q4')!
assert.deepEqual(bijwerking(btw, nieuw), { boekhouder: 'Carmans' }, 'een nieuwe boekhouder komt op de toekomstige taken')
assert.equal(bijwerking({ ...btw, aangepast: ['boekhouder'] }, nieuw), null, 'tenzij je die zelf koos')
assert.equal(bijwerking({ ...btw, status: 'betaald' }, nieuw), null, 'een afgewerkte taak verandert nooit')
assert.ok(isVervallen({ ...btw, wettelijke_deadline: '2027-04-25', sleutel: 'btw:ez:2027-Q1' }, new Set(), vandaag), 'niet meer gemaakt en nooit aangeraakt: vervallen')
assert.ok(!isVervallen({ ...btw, wettelijke_deadline: '2027-04-25', sleutel: 'btw:ez:2027-Q1', status: 'in_voorbereiding' }, new Set(), vandaag), 'aangeraakt: blijft')
assert.ok(!isVervallen({ ...btw, wettelijke_deadline: '2026-10-25', interne_deadline: null, startdatum: '2026-10-01', sleutel: 'btw:ez:2026-Q3' }, new Set(), vandaag), 'het verleden nooit')

// ── Invoer ──
assert.equal(leesBedrag('4.591,79'), 4591.79)
assert.equal(leesBedrag('€ 120'), 120)
assert.equal(leesBedrag('abc'), undefined)
const w = controleerWijziging(btw, { wettelijke_deadline: '2027-01-24', bedrag_terug: '4.600,00', status: 'ingediend' })
assert.equal(w.fout, null)
assert.equal(w.patch.bedrag_terug, 4600)
assert.deepEqual(w.patch.aangepast, ['wettelijke_deadline', 'deadline_te_bevestigen'], 'zelf gekozen datum: de generator laat ze staan')
assert.ok(controleerWijziging(btw, { status: 'openstaand' }).fout, 'enkel statussen van dit soort taak')
assert.ok(controleerWijziging(btw, { platform_link: 'http://x' }).fout, 'enkel https')
const pb = taak(s('pb:ez:2027:indienen')!)
const pw = controleerWijziging(pb, { deadline_varianten: { tax_on_web: '2027-07-15', gekozen: 'tax_on_web' } })
assert.equal(pw.patch.wettelijke_deadline, '2027-07-15', 'deadline uit de gekozen manier')
assert.equal(pw.patch.deadline_te_bevestigen, false)

// ── Facturen opvolgen ──
assert.equal(volgendOpvolgmoment('2027-01-20', '2027-01-20'), '2027-01-20', 'op de vervaldag')
assert.equal(volgendOpvolgmoment('2027-01-20', '2027-01-22'), '2027-01-27', 'daarna zeven dagen te laat')
assert.equal(volgendOpvolgmoment('2027-01-20', '2027-03-30'), '2027-02-19', 'na dertig dagen blijft het daar')
const fo = factuurOpvolging({ id: 'f1', nummer: '2027-0017', klant: 'Klant', vervaldag: '2027-01-20', factuurdatum: '2026-12-21', bedrag_incl: 690 }, '2027-01-20', inst)
assert.equal(fo.onderneming, 'bv', 'factuur na de oprichting: BV')
assert.equal(fo.begin?.status, 'openstaand')
const fot = taak(fo)
assert.ok(!isAfgewerkt(fot), 'openstaand')
assert.ok(isAfgewerkt({ ...fot, status: 'oninbaar' }), 'oninbaar sluit af')
assert.ok(!controleerWijziging(fot, { status: 'eerste_herinnering' }).fout, 'eigen statussen')

// ── Cijfers bovenaan ──
const d = dashboard([btw, { ...taak(s('sb:ez:2026-Q4')!), bedrag_te_betalen: 850 }, taak(s('pb:ez:2027:indienen')!)], vandaag)
assert.equal(d.eerstvolgende?.sleutel, 'sb:ez:2026-Q4', 'eerstvolgende wettelijke deadline')
assert.equal(d.verwachteBetalingen, 850)
assert.equal(d.verwachteTeruggaven.totaal, 4591.79)
assert.equal(d.bevestiging.length, 1, 'personenbelasting: bevestiging nodig')
assert.ok(d.waarschuwing.length === 0)

// ── Spiegel in de agenda ──
const sp = spiegelVan({ ...btw, id: 'abc' })
assert.equal(sp.titel, 'Btw-aangifte Q4 2026 · Eenmanszaak')
assert.equal(sp.deadline, '2027-01-15', 'in de agenda op de interne deadline')
assert.match(sp.beschrijving, /Wettelijke deadline: 25 januari 2027/)
assert.match(sp.beschrijving, /\/admin\/fiscaal\?taak=abc/)

void STANDAARD_INSTELLINGEN
console.log('fiscaal: alle tests geslaagd')
