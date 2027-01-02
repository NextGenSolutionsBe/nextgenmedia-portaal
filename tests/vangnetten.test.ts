/**
 * Vangnetten in de browser: tekst selecteren sluit geen venster, en een pagina die de browser vertaalt loopt niet vast.
 * Draaien: npx tsx --test tests/vangnetten.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSelectieSleep, vangVertalingOp } from '../lib/vangnetten'

/** Een klein boompje: naam, ouder, en of het een tekstvak of knop is. */
class El {
  constructor(public naam: string, public ouder: El | null = null, public soort: '' | 'veld' | 'knop' = '') {}
  contains(x: unknown): boolean { for (let e = x as El | null; e; e = e.ouder) if (e === this) return true; return false }
  closest(s: string): El | null {
    const wil = s.startsWith('input') ? 'veld' : 'knop'
    for (let e: El | null = this; e; e = e.ouder) if (e.soort === wil) return e // eslint-disable-line @typescript-eslint/no-this-alias
    return null
  }
}
const sleep = (a: El | null, b: El | null) => isSelectieSleep(a as never, b as never)

test('van een tekstvak naar de achtergrond slepen is geen klik op de achtergrond', () => {
  const achtergrond = new El('achtergrond'), venster = new El('venster', achtergrond), tekstvak = new El('tekst', venster, 'veld')
  assert.equal(sleep(tekstvak, achtergrond), true)
  assert.equal(sleep(tekstvak, venster), true)
  // Een gewone klik: op dezelfde plek, op de achtergrond zelf, of zonder begin.
  assert.equal(sleep(achtergrond, achtergrond), false)
  assert.equal(sleep(tekstvak, tekstvak), false)
  assert.equal(sleep(null, achtergrond), false)
  assert.equal(sleep(venster, achtergrond), false)
})

test('knoppen, labels en editors blijven gewoon werken', () => {
  const venster = new El('venster'), knop = new El('knop', venster, 'knop'), icoon = new El('icoon', knop)
  assert.equal(sleep(icoon, knop), false)
  const label = new El('label', venster, 'knop'), vinkje = new El('vinkje', label, 'veld')
  assert.equal(sleep(vinkje, label), false)
  const editor = new El('editor', venster, 'veld'), alinea = new El('alinea', editor)
  assert.equal(sleep(alinea, editor), false)
  assert.equal(sleep(alinea, venster), true)
  // Van het ene vak naar iets ernaast dat er niet rond staat.
  assert.equal(sleep(alinea, knop), false)
})

test('een tekst die de vertaler verving: geen fout, en al de rest zoals altijd', () => {
  class Knoop {
    kinderen: Knoop[] = []; parentNode: Knoop | null = null
    constructor(public naam: string) {}
    insertBefore(n: Knoop, p: Knoop | null) { const i = p ? this.kinderen.indexOf(p) : this.kinderen.length; if (i < 0) throw new Error('NotFoundError'); this.kinderen.splice(i, 0, n); n.parentNode = this; return n }
    removeChild(n: Knoop) { const i = this.kinderen.indexOf(n); if (i < 0) throw new Error('NotFoundError'); this.kinderen.splice(i, 1); n.parentNode = null; return n }
  }
  const knop = new Knoop('button'), icoon = new Knoop('svg'), tekst = new Knoop('Contract ondertekenen')
  knop.insertBefore(icoon, null); knop.insertBefore(tekst, null)
  // De vertaler zet zijn eigen element op de plaats van de tekst.
  const vertaald = new Knoop('font')
  knop.removeChild(tekst); knop.insertBefore(vertaald, null)
  const lader = new Knoop('loader')
  assert.throws(() => knop.insertBefore(lader, tekst), /NotFoundError/)
  vangVertalingOp(Knoop.prototype as never)
  assert.equal(knop.insertBefore(lader, tekst), lader)
  assert.equal(knop.removeChild(tekst), tekst)
  assert.equal(knop.removeChild(lader), lader)
  assert.deepEqual(knop.kinderen.map((k) => k.naam), ['svg', 'font'])
  // Wat er wel staat, gaat gewoon weg en erbij.
  knop.removeChild(icoon); knop.insertBefore(lader, vertaald)
  assert.deepEqual(knop.kinderen.map((k) => k.naam), ['loader', 'font'])
})
