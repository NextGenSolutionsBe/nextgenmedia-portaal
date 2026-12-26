// Vegen terwijl de kalender er nog niet staat ("kon even niet geladen worden") en net dan binnenkomt: het vak zelf mag daarna
// nooit opzij blijven staan. Uitvoeren: npx tsx --test tests/agenda-veeg-spoor.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const agendaSleep = { bezig: false, tot: 0, veegOp: 0, pan: false }
nep['./kalender'] = { agendaSleep }
const g = globalThis as any
g.Element = class {}; g.HTMLElement = g.Element

/** Een vak met een vinger erop, zonder browser. */
function vak() {
  const luister: Record<string, (e: any) => void> = {}
  const stijl = () => ({ style: { transform: '', transition: '' }, addEventListener: (n: string, f: () => void) => { if (n === 'transitionend') f() }, removeEventListener() {} })
  let spoor: ReturnType<typeof stijl> | null = null
  const el = { ...stijl(), clientWidth: 390, addEventListener: (n: string, f: (e: any) => void) => { luister[n] = f }, removeEventListener: (n: string) => { delete luister[n] }, querySelector: () => spoor, animate() {} }
  const raak = (n: string, x: number) => luister[n]({ touches: n === 'touchend' ? [] : [{ clientX: x, clientY: 300 }], target: null, cancelable: true, preventDefault() {} })
  return { el, raak, kalenderErbij: () => { spoor = stijl(); return spoor } }
}
const schuif = async () => {
  const { useVeeg } = require('../app/admin/agenda/veeg') as { useVeeg: (el: any, o: any) => void }
  const v = vak(), stappen: number[] = []
  const Scherm = () => { useVeeg(v.el, { actief: true, stap: (n: number) => stappen.push(n) }); return React.createElement('div') }
  await open(React.createElement(Scherm))
  return { ...v, stappen }
}

for (const [hoe, tot] of [['kort opzij', 240], ['ver opzij', 40]] as const) {
  test(`de kalender komt binnen terwijl je ${hoe} veegt: het vak staat daarna recht`, async () => {
    const s = await schuif()
    s.raak('touchstart', 300); s.raak('touchmove', 280); s.raak('touchmove', 250)
    assert.match(s.el.style.transform, /translateX\(-/)
    const spoor = s.kalenderErbij()
    s.raak('touchmove', tot)
    assert.equal(s.el.style.transform, '')
    assert.match(spoor.style.transform, /translateX\(-/)
    s.raak('touchend', tot)
    assert.equal(s.el.style.transform, '')
  })
}

test('loslaten zonder nog te bewegen nadat de kalender binnenkwam: ook dan staat het vak recht', async () => {
  const s = await schuif()
  s.raak('touchstart', 300); s.raak('touchmove', 280); s.raak('touchmove', 60)
  s.kalenderErbij()
  s.raak('touchend', 60)
  assert.equal(s.el.style.transform, '')
  assert.deepEqual(s.stappen, [1])
})
