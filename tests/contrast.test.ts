import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dagVariabelen, nachtVariabelen } from '../lib/thema/kleuren'

// Tekst moet leesbaar blijven op het glas, ook waar het lichtveld doorschijnt (2 jan 2027).
const L = (c: number[]) => c.map((x) => { const v = x / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
const verhouding = (a: number[], b: number[]) => (Math.max(L(a), L(b)) + 0.05) / (Math.min(L(a), L(b)) + 0.05)
const rgb = (t: string) => t.split(' ').map(Number)

test('grijze tekst haalt 4,5:1, overdag en s nachts', () => {
  const d = dagVariabelen(), n = nachtVariabelen()
  // Kaart met doorschijnend veld, zijbalk, de donkerste hoek van het veld.
  for (const vlak of [[255, 255, 255], [229, 236, 241]]) assert.ok(verhouding(rgb(d['--c-gray-400']), vlak) >= 4.5, `400 op ${vlak}`)
  for (const vlak of [[255, 255, 255], [229, 236, 241], [214, 227, 238], [200, 212, 223], [242, 215, 194]]) assert.ok(verhouding(rgb(d['--c-gray-500']), vlak) >= 4.5, `500 op ${vlak}`)
  for (const vlak of [[20, 20, 20], [31, 33, 36], [52, 38, 29]]) { assert.ok(verhouding(rgb(n['--c-gray-400']), vlak) >= 4.5, `nacht 400 op ${vlak}`); assert.ok(verhouding(rgb(n['--c-gray-500']), vlak) >= 5.5, `nacht 500 op ${vlak}`) }
})

test('tekst in kleur haalt 4,5:1 op wit, op glas en op haar eigen zachte tint', () => {
  const d = dagVariabelen(), n = nachtVariabelen()
  for (const k of ['red', 'orange', 'amber', 'yellow', 'green', 'emerald', 'teal', 'blue', 'indigo', 'violet', 'purple', 'pink', 'rose', 'sky']) for (const t of [500, 600, 700]) {
    for (const vlak of [[255, 255, 255], [236, 241, 245], rgb(d[`--c-${k}-50`]), rgb(d[`--c-${k}-100`])]) assert.ok(verhouding(rgb(d[`--t-${k}-${t}`]), vlak) >= 4.5, `${k}-${t} op ${vlak}: ${verhouding(rgb(d[`--t-${k}-${t}`]), vlak).toFixed(2)}`)
    for (const vlak of [[20, 20, 20], [31, 33, 36], rgb(n[`--c-${k}-50`])]) assert.ok(verhouding(rgb(n[`--t-${k}-${t}`]), vlak) >= 4.5, `nacht ${k}-${t} op ${vlak}: ${verhouding(rgb(n[`--t-${k}-${t}`]), vlak).toFixed(2)}`)
  }
})
