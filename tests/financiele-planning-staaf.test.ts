// De staaf per maand in Financiële planning: eerst de kosten dekken, dan de winst (25 dec 2026).
// Uitvoeren: npx tsx --test tests/financiele-planning-staaf.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doelStaaf, telStanden } from '../lib/financieel/planning/staaf'

const m = (gef: number, nog: number, kosten: number, loon = 0) => ({ omzetGefactureerd: gef, omzetTeFactureren: nog, kosten, loonkost: loon, winst: gef + nog - kosten - loon })
/** De stukken samen zijn altijd precies wat binnenkomt, en met wat ontbreekt precies wat nodig is. */
const klopt = (s: ReturnType<typeof doelStaaf>) => {
  const getekend = Math.max(0, s.binnen)
  assert.equal(s.dekt.zeker + s.dekt.verwacht + s.winst.zeker + s.winst.verwacht, getekend)
  if (getekend <= s.nodig) assert.equal(getekend + s.tekort + s.totDoel, s.nodig)
  else assert.equal(s.tekort + s.totDoel, 0)
}

test('kosten gedekt, het doel nog niet', () => {
  const s = doelStaaf(m(4000, 6000, 5000, 2000), 30000); klopt(s)
  assert.deepEqual([s.binnen, s.kosten, s.over, s.nodig, s.stand], [10000, 7000, 3000, 37000, 'gedekt'])
  assert.deepEqual([s.dekt, s.winst, s.tekort, s.totDoel], [{ zeker: 4000, verwacht: 3000 }, { zeker: 0, verwacht: 3000 }, 0, 27000])
})
test('al meer gefactureerd dan de kosten: ook een stuk van de winst is zeker', () => {
  const s = doelStaaf(m(9000, 1000, 6000), 30000); klopt(s)
  assert.deepEqual([s.dekt, s.winst], [{ zeker: 6000, verwacht: 0 }, { zeker: 3000, verwacht: 1000 }])
})
test('te weinig om de kosten te dekken', () => {
  const s = doelStaaf(m(0, 2000, 5000), 30000); klopt(s)
  assert.deepEqual([s.stand, s.over, s.tekort, s.totDoel], ['tekort', -3000, 3000, 30000])
})
test('het doel gehaald, ook met meer dan nodig', () => {
  const s = doelStaaf(m(45000, 0, 10000), 30000); klopt(s)
  assert.deepEqual([s.stand, s.over, s.totDoel], ['doel', 35000, 0])
  assert.equal(doelStaaf(m(40000, 0, 10000), 30000).stand, 'doel')
})
test('een maand zonder iets, en een creditnota, breken niets', () => {
  const leeg = doelStaaf(m(0, 0, 0), 30000); klopt(leeg); assert.equal(leeg.stand, 'gedekt')
  const min = doelStaaf(m(-500, 0, 100), 30000); klopt(min)
  // Getekend als 0, maar de cijfers erbij zijn de echte.
  assert.deepEqual([min.binnen, min.over, min.stand, min.tekort], [-500, -600, 'tekort', 100])
})
test('hoeveel maanden het doel halen', () => {
  assert.deepEqual(telStanden([m(50000, 0, 1000), m(0, 0, 10), m(20, 0, 10)].map((x) => doelStaaf(x, 30000))), { doel: 1, gedekt: 1, tekort: 1 })
})
