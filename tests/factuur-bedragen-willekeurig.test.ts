/**
 * Willekeurige regels, zoals iemand ze typt: het bedrag dat het scherm toont, dat bewaard wordt, dat op de pdf staat en dat via
 * Peppol vertrekt is altijd hetzelfde, en elke regel klopt met haar aantal, prijs en korting (Peppol weigert meer dan 2 cent verschil).
 * Draaien: npx tsx --test tests/factuur-bedragen-willekeurig.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { berekenRegel, berekenTotalen, normaliseerRegels, type FactuurRegel } from '../lib/facturen/regels'
import { factuurTotalen, getalBe } from '../lib/facturen/factuur-document'
import { peppolRegel } from '../lib/facturen/peppol'

const dobbel = (zaad: number) => () => { zaad = (zaad + 0x6d2b79f5) | 0; let t = Math.imul(zaad ^ (zaad >>> 15), 1 | zaad); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const komma = (n: number, d: number) => n.toFixed(d).replace('.', ',')
/** Zoals de databank ze bewaart: korting_pct is numeric(6,2). */
const bewaard = (r: FactuurRegel): FactuurRegel => ({ ...r, korting_pct: Math.round((r.korting_pct + Number.EPSILON) * 100) / 100 })

test('wat je typt, bewaart, afdrukt en verstuurt is hetzelfde bedrag', () => {
  for (let zaad = 1; zaad <= 4000; zaad++) {
    const r = dobbel(zaad), kies = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]
    const getypt = Array.from({ length: 1 + Math.floor(r() * 5) }, (_, i) => {
      const eenheid = kies(['stuk', 'uur', 'dag', 'maand', 'km', 'forfait'])
      return {
        artikel: `Artikel ${i}`, omschrijving: '', eenheid,
        aantal: komma(r() * kies([1, 10, 200, 3000]) + 0.01, kies([0, 0, 1, 2, 3, 5])).replace(/^0$/, '1'),
        prijs_excl: komma(r() * kies([1, 50, 900, 12000]), eenheid === 'km' ? 4 : kies([0, 2, 2, 3])),
        btw_pct: kies([21, 21, 21, 0]),
        korting_pct: r() < 0.3 ? komma(r() * 100, kies([0, 1, 2, 3])) : 0,
        korting_eur: r() < 0.2 ? komma(r() * 100, 2) : 0,
        is_extra: r() < 0.2,
      }
    })
    const regels = normaliseerRegels(getypt), uitleg = `zaad ${zaad}: ${JSON.stringify(getypt)}`
    const scherm = berekenTotalen(getypt.map((g, i) => ({ ...regels[i], korting_pct: Number(String(g.korting_pct).replace(',', '.')) })))
    const totaal = berekenTotalen(regels), db = regels.map(bewaard), pdf = factuurTotalen(db)
    assert.deepEqual([scherm.excl, scherm.incl], [totaal.excl, totaal.incl], `scherm en bewaard ${uitleg}`)
    assert.deepEqual([pdf.excl, pdf.btw, pdf.incl], [totaal.excl, totaal.btw, totaal.incl], `pdf ${uitleg}`)
    const via = db.map(peppolRegel)
    assert.equal(Math.round(via.reduce((s, l) => s + Number(l.netAmount), 0) * 100), Math.round(totaal.excl * 100), `Peppol ${uitleg}`)
    via.forEach((l, i) => {
      const hoort = Number(l.quantity) * Number(l.netPriceAmount) - (l.discounts ?? []).reduce((s, d) => s + Number(d.amount), 0)
      assert.ok(Math.abs(hoort - Number(l.netAmount)) <= 0.02, `Peppol weigert regel ${i + 1}: ${l.quantity} x ${l.netPriceAmount} = ${hoort}, er staat ${l.netAmount}. ${uitleg}`)
      // Het aantal op de pdf (tot vier cijfers na de komma) is het aantal waarmee gerekend is.
      assert.equal(Number(getalBe(db[i].aantal).replace(/\./g, '').replace(',', '.')), db[i].aantal, `aantal op de pdf ${uitleg}`)
      assert.ok(berekenRegel(db[i]).excl >= 0)
    })
  }
})
