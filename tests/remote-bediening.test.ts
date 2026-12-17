// Remote control: de bediening op de gsm (punten, zoom, trackpad, gebaren, scrollen, toetsen).
//   npx tsx tests/remote-bediening.test.ts
import assert from 'node:assert/strict'
import {
  GEEN_ZOOM, MAX_ZOOM, GEBAAR, NALOOP, SENTINEL,
  inhoudVlak, naarLaptop, naarScherm, inhoudOpScherm, klemZoom, knijp, volgCursor, toetsenbordVerschuiving,
  versnelling, trackpadStap, isTik, klikTeller, tweeVingerSoort,
  scrollFactor, scrollDelta, heelDeel, beginSnelheid, naloopStart, naloopStap,
  ordenMods, modNamen, tekstVerschil, verschilNaarBerichten, toetsNaam, toetsNaarBericht, sneltoets, metModifiers, leesStats,
  WIEL, inkepingPx, wielStappen, wielBericht,
} from '../lib/remote/bediening'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }
const bijna = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`)

// Een gsm liggend (844 × 390) en een laptop van 1440 × 900 (16:10): zwarte randen links en rechts.
const vlak = { b: 844, h: 390 }
const beeld = { b: 1440, h: 900 }

test('object-fit contain: beeld in het midden, randen links en rechts', () => {
  const r = inhoudVlak(vlak, beeld)
  bijna(r.h, 390)
  bijna(r.b, 624)
  bijna(r.x, 110)
  bijna(r.y, 0)
  // Een staand beeld in een breed vlak, en een breed beeld in een hoog vlak.
  const hoog = inhoudVlak({ b: 400, h: 800 }, { b: 1920, h: 1080 })
  bijna(hoog.b, 400)
  bijna(hoog.y, (800 - 225) / 2)
  // Nog geen beeld: het hele vlak.
  assert.deepEqual(inhoudVlak(vlak, { b: 0, h: 0 }), { x: 0, y: 0, b: 844, h: 390 })
})

test('van de gsm naar de laptop: midden, hoeken en de zwarte rand', () => {
  const m = naarLaptop({ x: 422, y: 195 }, vlak, beeld)
  bijna(m.x, 0.5)
  bijna(m.y, 0.5)
  assert.equal(m.binnen, true)
  const lb = naarLaptop({ x: 110, y: 0 }, vlak, beeld)
  bijna(lb.x, 0)
  bijna(lb.y, 0)
  const ro = naarLaptop({ x: 734, y: 390 }, vlak, beeld)
  bijna(ro.x, 1)
  bijna(ro.y, 1)
  // Op de zwarte rand links: buiten het beeld, geklemd op 0.
  const rand = naarLaptop({ x: 40, y: 100 }, vlak, beeld)
  assert.equal(rand.binnen, false)
  assert.equal(rand.x, 0)
})

test('heen en terug klopt, ook ingezoomd en verschoven', () => {
  const zoom = klemZoom({ s: 2.5, x: -700, y: -300 }, vlak, beeld)
  for (const p of [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }, { x: 0.93, y: 0.71 }]) {
    const s = naarScherm(p, vlak, beeld, zoom)
    const terug = naarLaptop(s, vlak, beeld, zoom)
    bijna(terug.x, p.x, 1e-9)
    bijna(terug.y, p.y, 1e-9)
  }
})

test('ingezoomd: een tik midden op de gsm valt op het punt dat daar te zien is', () => {
  // Inzoomen x2 rond het midden van het scherm: het midden blijft het midden van de laptop.
  const z = knijp(GEEN_ZOOM, { x: 422, y: 195 }, 100, { x: 422, y: 195 }, 200, vlak, beeld)
  bijna(z.s, 2)
  const m = naarLaptop({ x: 422, y: 195 }, vlak, beeld, z)
  bijna(m.x, 0.5)
  bijna(m.y, 0.5)
  // Een tik 100 px rechts van het midden is nu maar 50 beeld-px ver: 50/624 van de breedte.
  const r = naarLaptop({ x: 522, y: 195 }, vlak, beeld, z)
  bijna(r.x, 0.5 + 50 / 624)
})

test('zoom geklemd: tussen 1 en het maximum, nooit voorbij de rand van het beeld', () => {
  assert.deepEqual(klemZoom({ s: 0.5, x: 10, y: 10 }, vlak, beeld), GEEN_ZOOM)
  assert.deepEqual(klemZoom({ s: 1, x: -40, y: 20 }, vlak, beeld), GEEN_ZOOM)
  assert.equal(klemZoom({ s: 9, x: 0, y: 0 }, vlak, beeld).s, MAX_ZOOM)
  // x2: het beeld is 1248 breed en 780 hoog. Te ver naar rechts geschoven = de linkerrand van het beeld op 0.
  const z = klemZoom({ s: 2, x: 500, y: 500 }, vlak, beeld)
  const lb = naarScherm({ x: 0, y: 0 }, vlak, beeld, z)
  bijna(lb.x, 0)
  bijna(lb.y, 0)
  const z2 = klemZoom({ s: 2, x: -5000, y: -5000 }, vlak, beeld)
  const ro = naarScherm({ x: 1, y: 1 }, vlak, beeld, z2)
  bijna(ro.x, 844)
  bijna(ro.y, 390)
  // x1,2: het beeld (749 breed) is smaller dan het vlak: blijft horizontaal in het midden.
  const z3 = klemZoom({ s: 1.2, x: 300, y: 0 }, vlak, beeld)
  const links = naarScherm({ x: 0, y: 0 }, vlak, beeld, z3)
  const rechts = naarScherm({ x: 1, y: 0 }, vlak, beeld, z3)
  bijna(links.x, 844 - rechts.x)
})

test('knijpen: het punt onder de vingers blijft, ook als ze samen verschuiven', () => {
  const m0 = { x: 300, y: 150 }
  const onder = naarLaptop(m0, vlak, beeld)
  const m = { x: 340, y: 170 }
  const z = knijp(GEEN_ZOOM, m0, 120, m, 240, vlak, beeld)
  bijna(z.s, 2)
  const nu = naarLaptop(m, vlak, beeld, z)
  bijna(nu.x, onder.x, 1e-9)
  bijna(nu.y, onder.y, 1e-9)
  // Weer dicht: terug op 1, geen verschuiving.
  assert.deepEqual(knijp(z, m, 240, m, 60, vlak, beeld), GEEN_ZOOM)
})

test('ingezoomd met het trackpad: de cursor bij de rand trekt het beeld mee', () => {
  const z = klemZoom({ s: 2, x: -300, y: -100 }, vlak, beeld)
  // Cursor in het midden: niets.
  assert.deepEqual(volgCursor(z, { x: 400, y: 200 }, vlak, beeld), z)
  // Cursor tegen de rechterrand: het beeld schuift naar links.
  const na = volgCursor(z, { x: 840, y: 200 }, vlak, beeld)
  assert.ok(na.x < z.x)
  // Niet ingezoomd: nooit schuiven.
  assert.deepEqual(volgCursor(GEEN_ZOOM, { x: 840, y: 5 }, vlak, beeld), GEEN_ZOOM)
})

test('toetsenbord open: het beeld schuift zodat de cursor zichtbaar blijft, niet verder dan nodig', () => {
  // Toetsenbord dicht: niets.
  assert.equal(toetsenbordVerschuiving(350, 390, 0, 390), 0)
  // Open (150 px zichtbaar): de cursor (y 250) komt iets boven het midden van het zichtbare stuk.
  const v = toetsenbordVerschuiving(250, 390, 0, 150)
  bijna(250 - v, 150 * 0.45)
  // Cursor bovenaan: niet omlaag schuiven (de bovenkant zakt nooit onder de bovenkant van het zichtbare deel).
  assert.equal(toetsenbordVerschuiving(20, 390, 0, 150), 0)
  // Cursor helemaal onderaan: nooit verder dan de onderkant van het beeld tegen de onderkant van het zichtbare deel.
  assert.equal(toetsenbordVerschuiving(10_000, 390, 0, 150), 240)
  // iOS schoof het zichtbare deel 100 px naar beneden: de bovenkant mag tot daar zakken.
  assert.equal(toetsenbordVerschuiving(0, 390, 100, 150), -100)
})

test('trackpad: traag is precies, snel gaat ver, en de versterking stijgt altijd mee', () => {
  let vorige = 0
  for (let v = 0; v <= 3; v += 0.01) {
    const g = versnelling(v)
    assert.ok(g >= vorige - 1e-12, `daalt bij ${v}`)
    vorige = g
  }
  assert.equal(versnelling(0), 0.6)
  assert.equal(versnelling(10), 3.2)
  assert.equal(versnelling(Number.NaN), 0.6)
  // Een trage beweging van 10 px op een beeld van 624 px breed.
  const traag = trackpadStap(10, 0, 200, { b: 624, h: 390 })
  bijna(traag.x, (10 * 0.6) / 624)
  assert.equal(traag.y, 0)
  // Snel over dezelfde afstand = verder.
  const snel = trackpadStap(10, 0, 4, { b: 624, h: 390 })
  assert.ok(snel.x > traag.x * 4)
  // Ingezoomd x2 (beeld dubbel zo groot op het scherm): de helft.
  const zoom = trackpadStap(10, 0, 200, { b: 1248, h: 780 })
  bijna(zoom.x, traag.x / 2)
})

test('tik, dubbelklik en drievoudige klik', () => {
  assert.equal(isTik(120, 3), true)
  assert.equal(isTik(GEBAAR.tikMs + 1, 0), false)
  assert.equal(isTik(100, GEBAAR.tikPx + 1), false)
  assert.equal(klikTeller(null, 1000, 10, 10), 1)
  assert.equal(klikTeller({ t: 1000, x: 10, y: 10, n: 1 }, 1200, 14, 12), 2)
  assert.equal(klikTeller({ t: 1000, x: 10, y: 10, n: 2 }, 1200, 14, 12), 3)
  assert.equal(klikTeller({ t: 1000, x: 10, y: 10, n: 3 }, 1200, 14, 12), 3)
  // Te laat of te ver: weer een gewone klik.
  assert.equal(klikTeller({ t: 1000, x: 10, y: 10, n: 1 }, 1000 + GEBAAR.dubbelMs + 1, 10, 10), 1)
  assert.equal(klikTeller({ t: 1000, x: 10, y: 10, n: 1 }, 1100, 100, 10), 1)
})

test('twee vingers: knijpen of scrollen, pas beslist als het duidelijk is', () => {
  assert.equal(tweeVingerSoort(200, 204, 3), 'onbeslist')
  assert.equal(tweeVingerSoort(200, 230, 4), 'knijpen')
  assert.equal(tweeVingerSoort(200, 205, 20), 'scrollen')
  assert.equal(tweeVingerSoort(200, 170, 10), 'knijpen')
})

test('scrollen: richting zoals een muiswiel, schaal naar de laptop, hele pixels', () => {
  // Vinger omhoog (dy < 0) = naar beneden scrollen (dy > 0), zoals de pagina met je vinger omhoog duwen.
  const d = scrollDelta(0, -10, 2)
  assert.equal(d.y, 20)
  assert.equal(d.x === 0, true) // -0 of 0
  bijna(scrollFactor(1440, 624), 1440 / 624)
  assert.equal(scrollFactor(null, 624), 1.5)
  assert.equal(scrollFactor(100_000, 10), 6)
  assert.deepEqual(heelDeel(3.75), { heel: 3, rest: 0.75 })
  const neg = heelDeel(-2.5)
  assert.equal(neg.heel, -2)
  bijna(neg.rest, -0.5)
})

test('naloop: start enkel bij een vlotte beweging, remt af en stopt, met een eindige afstand', () => {
  const stalen = [
    { t: 0, dx: 0, dy: 0 }, { t: 16, dx: 0, dy: -12 }, { t: 32, dx: 0, dy: -12 }, { t: 48, dx: 0, dy: -12 },
  ]
  const v = beginSnelheid(stalen, 48)
  bijna(v.y, -36 / 48)
  // Oude stalen tellen niet.
  assert.deepEqual(beginSnelheid(stalen, 1000), { x: 0, y: 0 })
  assert.equal(naloopStart({ x: 0, y: 0.1 }), null)
  const start = naloopStart(v)!
  assert.ok(start)
  // Begrensd.
  const max = naloopStart({ x: 0, y: 50 })!
  bijna(Math.hypot(max.x, max.y), NALOOP.max)
  let s = start
  let totaal = 0
  let stappen = 0
  let klaar = false
  while (!klaar && stappen < 1000) {
    const r = naloopStap(s, 16)
    totaal += r.d.y
    s = r.v
    klaar = r.klaar
    stappen++
  }
  assert.ok(klaar, 'stopt')
  assert.ok(stappen < 200, `te lang: ${stappen}`)
  // Exponentieel afremmen: samen ongeveer snelheid × tau.
  bijna(totaal, start.y * NALOOP.tau, Math.abs(start.y) * NALOOP.tau * 0.1)
  assert.ok(totaal < 0) // zelfde richting als de vinger
})

test('tekstvak: verschil tussen oud en nieuw (typen, wissen, autocorrectie, emoji)', () => {
  assert.deepEqual(tekstVerschil(SENTINEL, SENTINEL + 'a'), { wissen: 0, tekst: 'a' })
  assert.deepEqual(tekstVerschil(SENTINEL, ''), { wissen: 1, tekst: '' })
  // Autocorrectie: "teh" wordt "the ".
  assert.deepEqual(tekstVerschil(' teh', ' the '), { wissen: 2, tekst: 'he ' })
  // Een emoji is één teken, nooit een half.
  assert.deepEqual(tekstVerschil(' 👍', ' 👌'), { wissen: 1, tekst: '👌' })
})

test('van verschil naar berichten: tekst, Enter, Tab, Backspace en plaktoetsen', () => {
  assert.deepEqual(verschilNaarBerichten({ wissen: 0, tekst: 'hallo wereld' }).berichten, [{ e: 'txt', v: 'hallo wereld' }])
  assert.deepEqual(verschilNaarBerichten({ wissen: 2, tekst: '' }).berichten, [
    { e: 'kc', k: 'Backspace', mods: [] }, { e: 'kc', k: 'Backspace', mods: [] },
  ])
  assert.deepEqual(verschilNaarBerichten({ wissen: 0, tekst: 'ja\nnee' }).berichten, [
    { e: 'txt', v: 'ja' }, { e: 'kc', k: 'Enter', mods: [] }, { e: 'txt', v: 'nee' },
  ])
  // Plaktoets Cmd en dan "c" typen = Cmd+C; daarna weer gewone tekst.
  const r = verschilNaarBerichten({ wissen: 0, tekst: 'cx' }, ['meta'])
  assert.deepEqual(r.berichten, [{ e: 'kc', k: 'c', mods: ['meta'] }, { e: 'txt', v: 'x' }])
  assert.equal(r.modsGebruikt, true)
  // Een hoofdletter met Ctrl = Ctrl+Shift+t.
  assert.deepEqual(verschilNaarBerichten({ wissen: 0, tekst: 'T' }, ['ctrl']).berichten, [{ e: 'kc', k: 't', mods: ['ctrl', 'shift'] }])
  // Plaktoets en Backspace: Alt+Backspace.
  assert.deepEqual(verschilNaarBerichten({ wissen: 1, tekst: '' }, ['alt']).berichten, [{ e: 'kc', k: 'Backspace', mods: ['alt'] }])
  assert.equal(verschilNaarBerichten({ wissen: 0, tekst: 'a' }).modsGebruikt, false)
})

test('modifiers: vaste volgorde en namen per platform', () => {
  assert.deepEqual(ordenMods(['meta', 'shift', 'ctrl', 'meta']), ['ctrl', 'shift', 'meta'])
  assert.equal(modNamen('mac').meta, 'Cmd')
  assert.equal(modNamen('mac').alt, 'Option')
  assert.equal(modNamen('windows').meta, 'Win')
  assert.equal(modNamen('windows').alt, 'Alt')
})

test('fysiek toetsenbord: letters via het tekstvak, sneltoetsen en speciale toetsen zelf', () => {
  // Gewone letter (ook met Shift): naar het tekstvak, niets zelf sturen.
  assert.deepEqual(toetsNaarBericht({ key: 'a', code: 'KeyA' }, 'neer', [], 'mac'), { bericht: null, afvangen: false, modsGebruikt: false })
  assert.equal(toetsNaarBericht({ key: 'A', code: 'KeyA', shiftKey: true }, 'neer', [], 'mac').afvangen, false)
  // Android: keyCode 229 = het toetsenbord stelt nog samen.
  assert.equal(toetsNaarBericht({ key: 'Unidentified', keyCode: 229 }, 'neer', [], 'mac').bericht, null)
  // Cmd+C op een Bluetooth-toetsenbord.
  assert.deepEqual(toetsNaarBericht({ key: 'c', code: 'KeyC', metaKey: true }, 'neer', [], 'mac').bericht, { e: 'kc', k: 'c', mods: ['meta'] })
  // Ctrl+Shift+T: key is "T", de naam komt uit de code.
  assert.deepEqual(toetsNaarBericht({ key: 'T', code: 'KeyT', ctrlKey: true, shiftKey: true }, 'neer', [], 'windows').bericht, { e: 'kc', k: 't', mods: ['ctrl', 'shift'] })
  // Bij het loslaten niets meer, maar wel afvangen.
  assert.deepEqual(toetsNaarBericht({ key: 'c', code: 'KeyC', metaKey: true }, 'op', [], 'mac'), { bericht: null, afvangen: true, modsGebruikt: false })
  // Option+letter op een Mac typt een teken; Alt+F op Windows is een sneltoets.
  assert.equal(toetsNaarBericht({ key: 'å', code: 'KeyA', altKey: true }, 'neer', [], 'mac').afvangen, false)
  assert.deepEqual(toetsNaarBericht({ key: 'f', code: 'KeyF', altKey: true }, 'neer', [], 'windows').bericht, { e: 'kc', k: 'f', mods: ['alt'] })
  // Pijltjes: neer en op apart (vasthouden werkt).
  assert.deepEqual(toetsNaarBericht({ key: 'ArrowLeft', code: 'ArrowLeft' }, 'neer', [], 'mac').bericht, { e: 'kd', k: 'ArrowLeft' })
  assert.deepEqual(toetsNaarBericht({ key: 'ArrowLeft', code: 'ArrowLeft' }, 'op', [], 'mac').bericht, { e: 'ku', k: 'ArrowLeft' })
  // Shift+Tab is één combinatie.
  assert.deepEqual(toetsNaarBericht({ key: 'Tab', code: 'Tab', shiftKey: true }, 'neer', [], 'windows').bericht, { e: 'kc', k: 'Tab', mods: ['shift'] })
  // Backspace en Enter zonder modifiers: via het tekstvak (dan werkt het schermtoetsenbord hetzelfde).
  assert.equal(toetsNaarBericht({ key: 'Backspace', code: 'Backspace' }, 'neer', [], 'mac').afvangen, false)
  assert.deepEqual(toetsNaarBericht({ key: 'Backspace', code: 'Backspace', metaKey: true }, 'neer', [], 'mac').bericht, { e: 'kc', k: 'Backspace', mods: ['meta'] })
  // Plaktoets aan + pijltje = combinatie, en de plaktoets is gebruikt.
  const p = toetsNaarBericht({ key: 'ArrowRight', code: 'ArrowRight' }, 'neer', ['shift'], 'mac')
  assert.deepEqual(p.bericht, { e: 'kc', k: 'ArrowRight', mods: ['shift'] })
  assert.equal(p.modsGebruikt, true)
  // Plaktoets aan + letter = combinatie.
  assert.deepEqual(toetsNaarBericht({ key: 'v', code: 'KeyV' }, 'neer', ['ctrl'], 'windows').bericht, { e: 'kc', k: 'v', mods: ['ctrl'] })
  // Modifiers zelf: niets.
  assert.equal(toetsNaarBericht({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }, 'neer', [], 'mac').bericht, null)
  assert.equal(toetsNaam({ key: 'ç', code: 'KeyC' }), 'c')
  assert.equal(toetsNaam({ key: '!', code: 'Digit1' }), '1')
  assert.equal(toetsNaam({ key: 'F5', code: 'F5' }), 'F5')
})

test('sneltoetsen: Cmd op een Mac, Ctrl op Windows; wisselen met Cmd+Tab of Alt+Tab', () => {
  assert.deepEqual(sneltoets('kopieren', 'mac'), { e: 'kc', k: 'c', mods: ['meta'] })
  assert.deepEqual(sneltoets('kopieren', 'windows'), { e: 'kc', k: 'c', mods: ['ctrl'] })
  assert.deepEqual(sneltoets('plakken', 'windows'), { e: 'kc', k: 'v', mods: ['ctrl'] })
  assert.deepEqual(sneltoets('ongedaan', 'mac'), { e: 'kc', k: 'z', mods: ['meta'] })
  assert.deepEqual(sneltoets('alles', 'windows'), { e: 'kc', k: 'a', mods: ['ctrl'] })
  assert.deepEqual(sneltoets('wisselen', 'mac'), { e: 'kc', k: 'Tab', mods: ['meta'] })
  assert.deepEqual(sneltoets('wisselen', 'windows'), { e: 'kc', k: 'Tab', mods: ['alt'] })
  assert.deepEqual(sneltoets('opnieuw', 'mac'), { e: 'kc', k: 'z', mods: ['shift', 'meta'] })
  assert.deepEqual(sneltoets('opnieuw', 'windows'), { e: 'kc', k: 'y', mods: ['ctrl'] })
})

test('klik met plaktoetsen: modifiers neer, klik, modifiers op (omgekeerd)', () => {
  const klik = [{ e: 'clk' as const, b: 'l' as const, n: 1 as const }]
  assert.deepEqual(metModifiers([], klik), klik)
  assert.deepEqual(metModifiers(['meta', 'shift'], klik), [
    { e: 'kd', k: 'Shift' }, { e: 'kd', k: 'Meta' }, ...klik, { e: 'ku', k: 'Meta' }, { e: 'ku', k: 'Shift' },
  ])
})

test('statistieken: beelden per seconde en direct of via relay', () => {
  const rapport = [
    { id: 'T1', type: 'transport', selectedCandidatePairId: 'P1' },
    { id: 'P1', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R1', state: 'succeeded' },
    { id: 'L1', type: 'local-candidate', candidateType: 'srflx' },
    { id: 'R1', type: 'remote-candidate', candidateType: 'relay' },
    { id: 'V', type: 'inbound-rtp', kind: 'video', framesPerSecond: 59.6, framesDecoded: 600 },
  ]
  const m = leesStats(rapport, null, 1000)
  assert.equal(m.fps, 60)
  assert.equal(m.type, 'relay')
  // Safari: geen framesPerSecond, wel framesDecoded: uit het verschil.
  const zonder = [{ id: 'V', type: 'inbound-rtp', mediaType: 'video', framesDecoded: 660 },
    { id: 'P', type: 'candidate-pair', selected: true, localCandidateId: 'L', remoteCandidateId: 'R' },
    { id: 'L', type: 'local-candidate', candidateType: 'host' }, { id: 'R', type: 'remote-candidate', candidateType: 'host' }]
  const m2 = leesStats(zonder, { fps: 60, type: 'relay', frames: 600, t: 1000 }, 3000)
  assert.equal(m2.fps, 30)
  assert.equal(m2.type, 'direct')
  // Niets bekend.
  assert.deepEqual(leesStats([], null, 5), { fps: null, type: null, frames: null, t: 5 })
})

test('scrollwiel: hele inkepingen, de rest telt bij de volgende beweging', () => {
  const s = WIEL.stapPx
  assert.deepEqual(wielStappen(0, s * 2 + 3), { inkepingen: 2, rest: 3 })
  // Traag draaien: kleine stukjes tellen samen.
  let r = { inkepingen: 0, rest: 0 }
  let totaal = 0
  for (let i = 0; i < 10; i++) { r = wielStappen(r.rest, s / 4); totaal += r.inkepingen }
  assert.equal(totaal, 2)
  // Omhoog = negatief, en van richting wisselen verbruikt eerst de rest.
  assert.deepEqual(wielStappen(0, -s * 3), { inkepingen: -3, rest: 0 })
  const terug = wielStappen(s - 1, -(s - 1))
  assert.equal(terug.inkepingen, 0)
  assert.equal(terug.rest, 0)
  // Rommel telt niet.
  assert.deepEqual(wielStappen(Number.NaN, Number.POSITIVE_INFINITY), { inkepingen: 0, rest: 0 })
})

test('scrollwiel: één inkeping op Windows is precies 120 wieleenheden bij de agent', () => {
  // De agent rekent op Windows px × 1,2 (wieleenheden), 120 = één inkeping van een muis.
  bijna(inkepingPx('windows') * 1.2, 120)
  assert.ok(inkepingPx('mac') > 0 && inkepingPx('mac') < inkepingPx('windows'))
  assert.deepEqual(wielBericht(1, 'windows'), { e: 'scr', dx: 0, dy: 100 })
  assert.deepEqual(wielBericht(-2, 'mac'), { e: 'scr', dx: 0, dy: -80 })
  assert.equal(wielBericht(0, 'windows'), null)
  // Nooit een reuzensprong.
  assert.deepEqual(wielBericht(500, 'windows'), { e: 'scr', dx: 0, dy: 2000 })
})

console.log(`\n${n} tests geslaagd`)
