// Een opgeslagen artikel kiezen op een factuur, en daarna een ander: de prijs en beschrijving van het eerste mogen niet op de factuur blijven staan.
// Uitvoeren: npx tsx --test tests/factuur-artikel-kiezen.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { metArtikel, nieuweRegel } from '../lib/facturen/regels'

const shoot = { naam: 'Contentshoot', beschrijving: 'Halve dag met twee mensen', eenheid: 'dag', prijs_excl: 780, btw_pct: 21, soort: 'dienst' as const }
const reis = { naam: 'Reiskosten', beschrijving: null, eenheid: 'stuk', prijs_excl: null, btw_pct: 0, soort: 'doorgerekende_kost' as const }

test('een ander artikel kiezen haalt de prijs en beschrijving van het vorige weg', () => {
  const een = metArtikel(nieuweRegel({ aantal: 2 }), shoot, null)
  assert.deepEqual([een.artikel, een.omschrijving, een.prijs_excl, een.eenheid, een.aantal, een.is_extra], ['Contentshoot', 'Halve dag met twee mensen', 780, 'dag', 2, false])
  const twee = metArtikel(een, reis, shoot)
  assert.deepEqual([twee.artikel, twee.omschrijving, twee.prijs_excl, twee.btw_pct, twee.aantal, twee.is_extra, twee.classificatie], ['Reiskosten', '', 0, 0, 2, true, 'doorgerekende_kost'])
})

test('wat je zelf typte blijft staan', () => {
  assert.deepEqual([metArtikel(nieuweRegel({ prijs_excl: 45, omschrijving: 'Hasselt - Gent' }), reis, null)].map((r) => [r.prijs_excl, r.omschrijving]), [[45, 'Hasselt - Gent']])
  const eigen = { ...metArtikel(nieuweRegel(), shoot, null), prijs_excl: 700, omschrijving: 'Halve dag in Gent' }
  const r = metArtikel(eigen, reis, shoot)
  assert.deepEqual([r.prijs_excl, r.omschrijving], [700, 'Halve dag in Gent'])
})
