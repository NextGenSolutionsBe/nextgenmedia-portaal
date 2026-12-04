// Met de vinger in de agenda: inhouden om op te tillen, een stuk tijd selecteren, slepen tot aan de rand.
//   npx tsx tests/agenda-inhouden.test.ts
import assert from 'node:assert/strict'
import { HOUD_MS, HOUD_LEEG_MS, HOUD_SPELING, teVerVoorHouden, selectieEinde, geselecteerdTot, beginOpRooster, randScroll, RAND_PX, RAND_MAX, TIK_MS, isTik } from '../lib/agenda/veeg'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('inhouden duurt korter dan een tik mag duren, een leeg moment iets langer dan een blok', () => {
  assert.ok(HOUD_MS >= 400 && HOUD_MS <= 500)
  assert.ok(HOUD_LEEG_MS >= HOUD_MS && HOUD_LEEG_MS <= TIK_MS)
})

test('wie eerst beweegt, scrollt, veegt of knijpt: dan geen optillen', () => {
  assert.equal(teVerVoorHouden(3, 4), false)
  assert.equal(teVerVoorHouden(HOUD_SPELING, 0), false)
  assert.equal(teVerVoorHouden(0, HOUD_SPELING + 1), true, 'gescrold')
  assert.equal(teVerVoorHouden(-12, 0), true, 'opzij geveegd')
  assert.equal(teVerVoorHouden(5, -5), true)
})

test('een korte tik blijft een tik (de selectie start pas na het inhouden)', () => {
  assert.equal(isTik(2, 2, 200), true)
  assert.equal(isTik(0, 30, 200), false)
})

test('naar beneden trekken maakt de selectie langer, per kwartier', () => {
  assert.equal(selectieEinde(600, 600), 615, 'minstens een kwartier')
  assert.equal(selectieEinde(600, 641), 645)
  assert.equal(selectieEinde(600, 660), 660)
  assert.equal(selectieEinde(600, 500), 615, 'naar boven = het eerste kwartier')
  assert.equal(selectieEinde(1380, 1500), 1440, 'nooit voorbij middernacht')
})

test('loslaten zonder te trekken = een uur, anders precies wat je selecteerde', () => {
  assert.equal(geselecteerdTot(600, 615), 660)
  assert.equal(geselecteerdTot(600, 630), 630)
  assert.equal(geselecteerdTot(600, 720), 720)
  assert.equal(geselecteerdTot(1410, 1425), 1440, 'laat op de avond: tot middernacht')
})

test('een taak zonder uur op het rooster: begin op het kwartier, het uur past in de dag', () => {
  assert.equal(beginOpRooster(607), 600)
  assert.equal(beginOpRooster(609), 615)
  assert.equal(beginOpRooster(-20), 0)
  assert.equal(beginOpRooster(1430), 1380, 'een uur past nog voor middernacht')
  assert.equal(beginOpRooster(1430, 30), 1410)
})

test('slepen tot aan de rand scrolt het rooster mee, sneller hoe dichter bij de rand', () => {
  const boven = 100, onder = 700
  assert.equal(randScroll(400, boven, onder), 0, 'midden: niets')
  assert.ok(randScroll(boven + 5, boven, onder) < 0, 'bovenaan: omhoog')
  assert.ok(randScroll(onder - 5, boven, onder) > 0, 'onderaan: omlaag')
  assert.ok(randScroll(boven + 2, boven, onder) < randScroll(boven + RAND_PX - 10, boven, onder), 'dichter bij de rand = sneller')
  assert.ok(Math.abs(randScroll(onder + 200, boven, onder)) <= RAND_MAX, 'nooit sneller dan het maximum')
  assert.equal(randScroll(50, boven, onder), 0, 'boven het rooster (rij Hele dag): niet scrollen')
  assert.equal(randScroll(120, 100, 200), 0, 'te klein rooster: niet scrollen')
})

console.log(`\n${n} tests geslaagd\n`)
