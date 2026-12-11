// Aankoopfacturen ronde 2: per bedrijf, lezing, portalen, beroepskosten.
import assert from 'node:assert/strict'
import {
  bepaalEntiteit, entiteitVanBtw, entiteitVanNaam, isEntiteitFilter, leesLezing, leverancierPast, plusMaanden, portaalLink, portaalStand,
} from '../lib/aankoopfacturen/model'
import { KOST_SOORTEN, aftrekVoor, isKostSoort, leesRegimes, pctTekst, soortenVoorAi } from '../lib/aankoopfacturen/beroepskosten'

// ── Btw-nummer → bedrijf, in elke schrijfwijze ──
assert.equal(entiteitVanBtw('BE1044.961.303'), 'bv')
assert.equal(entiteitVanBtw('BE 1044 961 303'), 'bv')
assert.equal(entiteitVanBtw('be1044961303'), 'bv')
assert.equal(entiteitVanBtw('BE1016.637.895'), 'eenmanszaak')
assert.equal(entiteitVanBtw('1016637895'), 'eenmanszaak')
assert.equal(entiteitVanBtw('BE0123.456.789'), null)
assert.equal(entiteitVanBtw(''), null)
assert.equal(entiteitVanBtw(null), null)
assert.equal(entiteitVanBtw('VAT: BE1044961303 RPR Hasselt'), 'bv')

// ── Naam: enkel als het zeker is ──
assert.equal(entiteitVanNaam('NextGen Agency BV'), 'bv')
assert.equal(entiteitVanNaam('Bram Reinquin'), 'eenmanszaak')
assert.equal(entiteitVanNaam('NextGenMedia'), null, 'NextGenMedia alleen zegt niets: beide bedrijven gebruiken die naam')
assert.equal(entiteitVanNaam('NextGenSolutions'), null)

// ── Btw gaat voor de naam ──
assert.deepEqual(bepaalEntiteit({ klant_btw: 'BE1016637895', klant_naam: 'NextGen Agency BV' }), { entiteit: 'eenmanszaak', bron: 'btw' })
assert.deepEqual(bepaalEntiteit({ klant_btw: null, klant_naam: 'NextGen Agency BV' }), { entiteit: 'bv', bron: 'naam' })
assert.deepEqual(bepaalEntiteit({ klant_btw: null, klant_naam: 'NextGenMedia' }), { entiteit: null, bron: null })
assert.deepEqual(bepaalEntiteit(null), { entiteit: null, bron: null })
assert.equal(isEntiteitFilter('geen'), true)
assert.equal(isEntiteitFilter('bv'), true)
assert.equal(isEntiteitFilter('iets'), false)

// ── Lezing: nieuwe velden ──
const l = leesLezing('{"is_factuur": true, "leverancier": "Artlist", "klant_naam": "NextGen Agency BV", "klant_btw": "BE1044.961.303", "btw_verlegd": true, "kost_soort": "software", "kost_uitleg": "Muziek voor video", "zekerheid": 0.9}')!
assert.equal(l.is_factuur, true)
assert.equal(l.klant_btw, 'BE1044.961.303')
assert.equal(l.btw_verlegd, true)
assert.equal(l.kost_soort, 'software')
assert.equal(leesLezing('{"is_factuur": true, "leverancier": "X", "kost_soort": "verzonnen", "zekerheid": 0.9}')!.kost_soort, null, 'onbekende soort valt weg')

// Een factuur die wij uitschreven (ons btw-nummer als leverancier) is geen aankoop.
const eigen = leesLezing('{"is_factuur": true, "leverancier": "Studio Bram", "leverancier_btw": "BE1044961303", "klant_btw": "BE0999999999", "zekerheid": 0.9}')!
assert.equal(eigen.is_factuur, false)
// Behalve tussen onze twee bedrijven onderling: dan is het een aankoop voor de ontvanger.
const onderling = leesLezing('{"is_factuur": true, "leverancier": "NextGenMedia", "leverancier_btw": "BE1016.637.895", "klant_naam": "NextGen Agency BV", "klant_btw": "BE1044.961.303", "zekerheid": 0.9}')!
assert.equal(onderling.is_factuur, true)
assert.equal(onderling.leverancier, 'NextGenMedia')
assert.deepEqual(bepaalEntiteit(onderling), { entiteit: 'bv', bron: 'btw' })
// Oude regel blijft: NextGen Media als leverancier zonder btw = van ons.
assert.equal(leesLezing('{"is_factuur": true, "leverancier": "NextGen Media", "zekerheid": 0.9}')!.is_factuur, false)

// ── Portalen ──
assert.equal(portaalLink('artlist.io/account'), 'https://artlist.io/account')
assert.equal(portaalLink('http://artlist.io'), null, 'enkel https')
assert.equal(portaalLink('javascript:alert(1)'), null)
assert.equal(portaalLink('https://user:pw@site.be'), null)
assert.equal(portaalLink(''), null)
assert.equal(plusMaanden('2026-01-31', 1), '2026-02-28')
assert.equal(plusMaanden('2026-11-15', 3), '2027-02-15')
assert.equal(plusMaanden('2026-12-10', 12), '2027-12-10')
assert.equal(leverancierPast('Anthropic', 'Anthropic, PBC'), true)
assert.equal(leverancierPast('Supabase', 'Supabase Inc.'), true)
assert.equal(leverancierPast('Metricool', 'Metricool Software SL'), true)
assert.equal(leverancierPast('Artlist', 'Adobe'), false)
assert.equal(leverancierPast('Ab', 'Abc'), false, 'te korte namen tellen niet')

const facturen = [
  { leverancier: 'Artlist Ltd', factuurdatum: '2026-11-05', ontvangen_op: '2026-11-05T10:00:00Z' },
  { leverancier: 'Artlist Ltd', factuurdatum: '2026-10-05', ontvangen_op: '2026-10-05T10:00:00Z' },
  { leverancier: 'Supabase Inc', factuurdatum: null, ontvangen_op: '2026-12-01T08:00:00Z' },
]
assert.equal(portaalStand({ naam: 'Metricool', ritme: 'maand' }, facturen, '2026-12-10').soort, 'geen')
const artlistVroeg = portaalStand({ naam: 'Artlist', ritme: 'maand' }, facturen, '2026-12-01')
assert.equal(artlistVroeg.soort, 'ok')
assert.equal(artlistVroeg.verwacht, '2026-12-05')
assert.match(artlistVroeg.tekst, /volgende rond 5 dec/)
assert.equal(portaalStand({ naam: 'Artlist', ritme: 'maand' }, facturen, '2026-12-08').soort, 'binnenkort')
const laat = portaalStand({ naam: 'Artlist', ritme: 'maand' }, facturen, '2026-12-20')
assert.equal(laat.soort, 'laat')
assert.equal(laat.dagenLaat, 15)
assert.equal(laat.toon, 'rood')
// Zonder factuurdatum telt de ontvangstdatum.
assert.equal(portaalStand({ naam: 'Supabase', ritme: 'maand' }, facturen, '2026-12-10').verwacht, '2027-01-01')
assert.equal(portaalStand({ naam: 'Artlist', ritme: 'jaar' }, facturen, '2026-12-20').soort, 'ok')

// ── Beroepskosten ──
const keys = KOST_SOORTEN.map((k) => k.key)
assert.equal(new Set(keys).size, keys.length, 'sleutels uniek')
for (const k of KOST_SOORTEN) {
  for (const a of [k.fiscaal, k.btw]) assert.ok(a.pct === null || (a.pct >= 0 && a.pct <= 100), `${k.key}: percentage tussen 0 en 100`)
  assert.ok(k.fiscaal.pct !== null || !!k.fiscaal.uitleg || k.key === 'anders', `${k.key}: zonder percentage een uitleg`)
}
assert.equal(isKostSoort('restaurant'), true)
assert.equal(isKostSoort('iets'), false)
assert.equal(aftrekVoor('restaurant', 'normaal')!.fiscaal.pct, 69)
assert.equal(aftrekVoor('restaurant', 'normaal')!.btw.pct, 0)
assert.equal(aftrekVoor('receptie', 'normaal')!.fiscaal.pct, 50)
assert.equal(aftrekVoor('geschenk', 'normaal')!.fiscaal.pct, 50)
assert.equal(aftrekVoor('boete', 'normaal')!.fiscaal.pct, 0)
assert.equal(aftrekVoor('software', 'normaal')!.btw.pct, 100)
// Vrijstellingsregeling: nooit btw terug.
assert.equal(aftrekVoor('software', 'vrijstelling')!.btw.pct, 0)
assert.equal(aftrekVoor('software', 'vrijstelling')!.fiscaal.pct, 100, 'fiscaal verandert niet door het btw-regime')
// Verlegd: zelfde percentage, met uitleg.
assert.match(aftrekVoor('software', 'normaal', { btwVerlegd: true })!.btw.uitleg ?? '', /verlegd/)
assert.equal(aftrekVoor(null, 'normaal'), null)
assert.equal(aftrekVoor('taxi', 'normaal')!.fiscaal.pct, 75, 'taxi: tolerantie 75%')
assert.equal(aftrekVoor('hotel', 'normaal')!.btw.pct, 0, 'logies: geen btw-aftrek')
assert.match(aftrekVoor('software', 'vrijstelling', { btwVerlegd: true })!.btw.uitleg ?? '', /629/, 'vrijstelling + verlegd: bijzondere aangifte')
assert.equal(aftrekVoor('software', 'vrijstelling', { btwVerlegd: true })!.btw.pct, 0)
assert.equal(pctTekst({ pct: 69 }), '69%')
assert.equal(pctTekst({ pct: null }), 'hangt af')
assert.deepEqual(leesRegimes({ bv: 'normaal', eenmanszaak: 'vrijstelling' }), { bv: 'normaal', eenmanszaak: 'vrijstelling' })
assert.deepEqual(leesRegimes({ bv: 'raar' }), { bv: 'normaal', eenmanszaak: 'normaal' })
assert.deepEqual(leesRegimes(null), { bv: 'normaal', eenmanszaak: 'normaal' })
assert.ok(soortenVoorAi().includes('- restaurant: Restaurant'))

console.log('aankoopfacturen-entiteit: alle tests geslaagd')
