/**
 * Een datumveld dat meteen bewaart: wie 31/12/2026 typt, verzet de taak niet eerst naar het jaar 2. En een tweede
 * Enter terwijl de eerste nog loopt, doet niets.
 * Draaien: npx tsx --test tests/datum-invoer.test.ts
 */
import { open } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, useState } from 'react'
import { DatumInvoer } from '../components/ui/datum-invoer'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { isKlaarGetypt, metEeuw } from '../lib/datum-typen'
import { vulJaarAan } from '../lib/vangnetten'
import { useEenTegelijk } from '../lib/een-tegelijk'

const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Het veld op een scherm dat bewaart; `weiger` = de server bewaart niet. */
async function veld(begin: string, o: { leegMag?: boolean; type?: 'date' | 'time' | 'month'; weiger?: boolean } = {}) {
  const bewaard: string[] = []
  function Scherm() {
    const [w, setW] = useState(begin)
    return createElement(DatumInvoer, { waarde: w, leegMag: o.leegMag, type: o.type, 'aria-label': 'Datum', onKies: async (v: string) => { bewaard.push(v); await wacht(5); if (!o.weiger) setW(v) } })
  }
  const s = await open(createElement(Scherm))
  const props = () => s.velden().find((v) => v.type === 'input')!.props
  const meld = async (v: string) => { props().onChange({ target: { value: v } }); await s.rust() }
  const toets = async (key: string, v?: string) => { props().onKeyDown({ key }); if (v !== undefined) await meld(v); await s.rust() }
  return { s, props, bewaard, meld, toets, uit: async () => { props().onBlur({}); await s.rust(); await wacht(10); await s.rust() }, staat: () => props().value }
}

test('een jaar dat nog getypt wordt is geen datum', () => {
  for (const v of ['', '0002-12-31', '0020-12-31', '0202-12-31', '1902-12-31', '2026-12']) assert.equal(isKlaarGetypt(v), false, v)
  assert.equal(isKlaarGetypt('2026-12-31'), true)
  assert.deepEqual(['14:30', '24:00', '', '9:00'].map((v) => isKlaarGetypt(v, 'time')), [true, false, false, false])
  assert.deepEqual(['2027-01', '0027-01', '2027-13', '2027-1', ''].map((v) => isKlaarGetypt(v, 'month')), [true, false, false, false, false])
})

test('15/01/27 is 2027, een geboortejaar 1987, en een half getypt jaar blijft staan', () => {
  assert.deepEqual(['0027-01-15', '0024-12-31', '0087-03-02', '0005-06-01', '0027-01', '0027-01-15T10:00'].map((v) => metEeuw(v, 2026)),
    ['2027-01-15', '2024-12-31', '1987-03-02', '2005-06-01', '2027-01', '2027-01-15T10:00'])
  for (const v of ['0002-12-31', '0020-12-31', '0001-12-31', '0019-12-31', '0202-12-31', '2026-12-31', '', '14:30']) assert.equal(metEeuw(v, 2026), v, v)
})

test('het jaar wordt aangevuld in het veld zelf, en het scherm hoort het', () => {
  const veldVan = (type: string, value: string) => { const gemeld: string[] = []; return { gemeld, el: { type, value, dispatchEvent: (e: Event) => { gemeld.push(e.type); return true } } as unknown as HTMLInputElement } }
  const zet = (el: HTMLInputElement, v: string) => { el.value = v }
  const a = veldVan('date', '0027-01-15')
  assert.equal(vulJaarAan(a.el, zet), true)
  assert.deepEqual([a.el.value, a.gemeld], ['2027-01-15', ['input']])
  for (const [type, v] of [['date', '2027-01-15'], ['date', ''], ['date', '0020-01-15'], ['text', '0027-01-15']] as const) {
    const b = veldVan(type, v)
    assert.equal(vulJaarAan(b.el, zet), false, `${type} ${v}`)
    assert.deepEqual([b.el.value, b.gemeld], [v, []])
  }
})

test('15/01/2027 typen: de 0 van januari maakt het veld leeg, en toch komt er januari uit', async () => {
  const f = await veld('2026-12-26')
  // Zo meldt de browser het: 15, dan de 0 van 01 (een leeg veld), dan de 1, en dan het jaar cijfer per cijfer.
  for (const [k, v] of [['1', '2026-12-01'], ['5', '2026-12-15'], ['0', ''], ['1', '2026-01-15'], ['2', '0002-01-15'], ['0', '0020-01-15'], ['2', '0202-01-15'], ['7', '2027-01-15']]) await f.toets(k, v)
  await f.uit()
  assert.deepEqual([f.bewaard, f.staat()], [['2027-01-15'], '2027-01-15'])
})

test('nergens een datum- of uurveld dat een lege waarde weigert: dat springt terug terwijl je typt', () => {
  const uit: string[] = []
  const loop = (map: string) => {
    for (const n of readdirSync(map)) {
      const p = `${map}/${n}`
      if (statSync(p).isDirectory()) { loop(p); continue }
      if (!p.endsWith('.tsx')) continue
      const s = readFileSync(p, 'utf8')
      for (let i = s.indexOf('<input'); i >= 0; i = s.indexOf('<input', i + 6)) {
        // Tot het einde van dit ene veld: een > die niet in een accolade staat.
        let diep = 0, j = i
        for (; j < s.length && !(s[j] === '>' && diep === 0); j++) diep += s[j] === '{' ? 1 : s[j] === '}' ? -1 : 0
        const el = s.slice(i, j + 1)
        if (!/\stype="(date|time|month|datetime-local)"/.test(el)) continue
        if (/target\.value\s*&&|if\s*\([^)]*target\.value|test\(\w+\.target\.value\)|target\.value\s*\|\|(?!\s*(?:null\b|''|undefined\b))/.test(el)) uit.push(`${p}: ${el.slice(0, 160)}`)
      }
    }
  }
  loop('app'); loop('components')
  assert.deepEqual(uit, [], 'gebruik DatumInvoer (components/ui/datum-invoer.tsx)')
})

test('getypt: één keer bewaard, met de hele datum', async () => {
  const f = await veld('')
  for (const [k, v] of [['2', '0002-12-31'], ['0', '0020-12-31'], ['2', '0202-12-31'], ['6', '2026-12-31']]) await f.toets(k, v)
  assert.deepEqual(f.bewaard, [])
  assert.equal(f.staat(), '2026-12-31')
  await f.toets('Enter')
  await f.uit()
  assert.deepEqual(f.bewaard, ['2026-12-31'])
})

test('even stoppen met typen bewaart ook', async () => {
  const f = await veld('2026-12-05')
  await f.toets('3', '2026-12-03'); await f.toets('1', '2026-12-31')
  await wacht(1100); await f.s.rust()
  assert.deepEqual(f.bewaard, ['2026-12-31'])
})

test('in de kalender gekozen: meteen bewaard', async () => {
  const f = await veld('2026-12-05')
  await f.meld('2026-12-24')
  assert.deepEqual(f.bewaard, ['2026-12-24'])
})

test('half getypt en weggegaan: er staat weer wat bewaard is', async () => {
  const f = await veld('2026-12-05')
  await f.toets('2', '0002-12-05')
  await f.uit()
  assert.deepEqual([f.bewaard, f.staat()], [[], '2026-12-05'])
  // Leegmaken kan enkel waar dat mag.
  await f.toets('Backspace', ''); await f.uit()
  assert.deepEqual([f.bewaard, f.staat()], [[], '2026-12-05'])
  const g = await veld('2026-12-05', { leegMag: true })
  await g.toets('Backspace', ''); await g.uit()
  assert.deepEqual([g.bewaard, g.staat()], [[''], ''])
})

test('een halve of onbestaande datum (31 april) is geen leegmaken, ook waar leeg mag', async () => {
  // De browser geeft dan een lege waarde door, en zegt met badInput dat er wel iets staat.
  const f = await veld('2027-04-30', { leegMag: true })
  const half = async (key: string) => { f.props().onKeyDown({ key }); f.props().onChange({ target: { value: '', validity: { badInput: true } } }); await f.s.rust() }
  await half('3'); await half('1'); await f.uit()
  assert.deepEqual([f.bewaard, f.staat()], [[], '2027-04-30'])
  // Alle vakken leeg: dat is wel leegmaken.
  f.props().onKeyDown({ key: 'Backspace' }); f.props().onChange({ target: { value: '', validity: { badInput: false } } }); await f.s.rust(); await f.uit()
  assert.deepEqual([f.bewaard, f.staat()], [[''], ''])
})

test('weigert de server, dan staat er weer wat echt bewaard is', async () => {
  const f = await veld('14:00', { type: 'time', weiger: true })
  await f.meld('15:00'); await wacht(20); await f.s.rust()
  assert.deepEqual([f.bewaard, f.staat()], [['15:00'], '14:00'])
})

test('een tweede Enter terwijl de eerste nog loopt, maakt geen tweede taak', async () => {
  let gemaakt = 0
  function Scherm() {
    const maak = useEenTegelijk(async () => { gemaakt++; await wacht(20); if (gemaakt === 2) throw new Error('mislukt') })
    return createElement('input', { 'aria-label': 'Taak', onKeyDown: () => { void maak().catch(() => null) } })
  }
  const s = await open(createElement(Scherm))
  await Promise.all([s.enter('Taak'), s.enter('Taak'), s.enter('Taak')])
  assert.equal(gemaakt, 1)
  await wacht(30)
  await s.enter('Taak')
  assert.equal(gemaakt, 2)
  // Na een fout kan het gewoon opnieuw.
  await wacht(30)
  await s.enter('Taak')
  assert.equal(gemaakt, 3)
})
