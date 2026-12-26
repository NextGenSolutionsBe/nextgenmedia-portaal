// Knoppen naar een module die je niet hebt, brachten een medewerker zonder uitleg terug naar het Command Center.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { modulesForApiPath, modulesForPagePath } from '../lib/staff'

test('een offerte opmaken mag met dezelfde modules als de API', () => {
  const api = [...modulesForApiPath('/api/admin/offertes/opmaken')!].sort()
  assert.deepEqual([...modulesForPagePath('/admin/offertes/opmaken')!].sort(), api)
  // De rest van Offertes (alle offertes, sjablonen, instellingen) blijft bij de module Offertes.
  assert.deepEqual(modulesForPagePath('/admin/offertes'), ['offertes'])
  assert.deepEqual(modulesForPagePath('/admin/offertes/opmakenx'), ['offertes'])
})

test('gedeelde schermen tonen geen link naar een andere module zonder eerst te kijken of je ze hebt', () => {
  // [bestand, wat erin staat, wat ervoor moet staan op dezelfde regel]
  const REGELS: [string, RegExp, RegExp][] = [
    ['components/admin/offertes-bij.tsx', /tab=sjablonen|verwijder\(o\)/, /mag\('offertes'\) &&/],
    ['app/admin/opdrachten/opdracht-venster.tsx', /\/admin\/contracts\//, /magContracten &&/],
  ]
  for (const [bestand, wat, eerst] of REGELS) {
    const regels = readFileSync(bestand, 'utf8').split('\n').filter((r) => wat.test(r) && /<(Link|button)/.test(r))
    assert.ok(regels.length, bestand)
    for (const r of regels) assert.match(r, eerst, `${bestand}: ${r.trim().slice(0, 140)}`)
  }
})
