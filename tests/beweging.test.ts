// Micro-interacties: in rust gewone tekst, en de stijlen gebruiken enkel variabelen die bestaan.
// Uitvoeren: npx tsx --test tests/beweging.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { RolCijfer } from '../components/ui/rol-cijfer'
import { Stempel } from '../components/ui/stempel'
import { dagVariabelen } from '../lib/thema/kleuren'

;(globalThis as { React?: unknown }).React = React // JSX van de componenten

test('een cijfer staat er bij het openen als gewone tekst, de stempel is enkel beeld', () => {
  assert.equal(renderToStaticMarkup(React.createElement(RolCijfer, { tekst: '€ 1.250,00' })), '€ 1.250,00')
  assert.match(renderToStaticMarkup(React.createElement(Stempel, { tekst: 'Gefactureerd' })), /aria-hidden="true"/)
})

test('elke kleur in de micro-interacties bestaat, overdag en \'s nachts', () => {
  const css = readFileSync('app/globals.css', 'utf8'), deel = css.slice(css.indexOf('══ Micro-interacties'))
  const gekend = new Set([...Object.keys(dagVariabelen()), ...[...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1])])
  for (const m of [...deel.matchAll(/var\((--[\w-]+)\)/g), ...readFileSync('lib/beweging.ts', 'utf8').matchAll(/var\((--[\w-]+)\)/g)]) assert.ok(gekend.has(m[1]), m[1])
  for (const m of deel.matchAll(/animation(?:-name)?:\s*(m-[\w-]+)/g)) assert.ok(deel.includes(`@keyframes ${m[1]} `), m[1])
  assert.ok(css.includes('prefers-reduced-motion: reduce'))
})
