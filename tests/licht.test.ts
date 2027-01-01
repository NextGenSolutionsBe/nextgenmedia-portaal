import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import React, { createElement as h } from 'react'
import { renderToStaticMarkup as maak } from 'react-dom/server'
import { DoelBalk, Streepjes } from '../components/ui/streepjes'

(globalThis as { React?: unknown }).React = React
const css = readFileSync('app/globals.css', 'utf8')

test('DoelBalk: drie stukken tegenover het doel, en wat er niet is staat er niet', () => {
  const uit = maak(h(DoelBalk, { gefactureerd: 12000, open: 9000, doel: 30000, label: 'x' }))
  assert.match(uit, /40%.*30%.*30%/)
  const vol = maak(h(DoelBalk, { gefactureerd: 31000, open: 0, doel: 30000, label: 'x' }))
  assert.match(vol, /103%/); assert.doesNotMatch(vol, /doelbalk-rest|doelbalk-komt/)
  // Een creditnota kan de maand onder nul brengen: nooit een negatieve breedte.
  assert.doesNotMatch(maak(h(DoelBalk, { gefactureerd: -500, open: 0, doel: 30000, label: 'x' })), /flex-grow:-|doelbalk-binnen/)
  assert.doesNotMatch(maak(h(DoelBalk, { gefactureerd: 0, open: 0, doel: 0, label: 'x' })), /NaN|Infinity/)
})

test('Streepjes: één per week, enkel de laatste periode in kleur, elk met zijn waarde', () => {
  const uit = maak(h(Streepjes, { label: 'Meetings', nu: 4, waarden: Array.from({ length: 26 }, (_, i) => ({ label: `w${i}`, waarde: i === 3 ? -5 : i, tekst: String(i) })) }))
  assert.equal(uit.match(/<i /g)?.length, 26); assert.equal(uit.match(/bg-green-600/g)?.length, 4)
  assert.match(uit, /title="w25: 25"/); assert.doesNotMatch(uit, /height:-/)
})

test('wat in naam van Media of Solutions vertrekt blijft dekkend, en kaarten vervagen niets', () => {
  const begin = css.indexOf('.ngm, .ngs, .altijd-licht {'), eigen = css.slice(begin, css.indexOf('}', begin))
  assert.match(eigen, /--kaart-dek: 1;/); assert.match(eigen, /--kaart-glans: none;/)
  const glas = css.slice(css.indexOf('Licht en glas'), css.indexOf('/* Vensters: de pagina achter'))
  assert.doesNotMatch(glas.replace(/\/\*[\s\S]*?\*\//g, ''), /backdrop-filter/)
  for (const f of ['veld-dag', 'blad-dag', 'blad-nacht']) assert.ok(statSync(`public/merk/licht/${f}.webp`).size < 80_000)
})
