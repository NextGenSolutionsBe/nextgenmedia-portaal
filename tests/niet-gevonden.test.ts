// "Niet gevonden" mag de app enkel zeggen als ze echt gelezen heeft: hapert de databank, dan is dat een fout ("probeer het
// opnieuw") en denkt niemand dat zijn klant, factuur of taak weg is (25 dec 2026).
// Uitvoeren: npx tsx --test tests/niet-gevonden.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { nietTeLezen } from '../lib/leesfout'

test('geen rij of geen geldig id mag "niet gevonden" zijn, een hapering niet', () => {
  for (const mag of [null, undefined, { message: 'invalid input syntax for type uuid: "x"', code: '22P02' }, { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }]) nietTeLezen(mag)
  for (const fout of [{ message: 'canceling statement due to statement timeout', code: '57014' }, { message: 'TypeError: fetch failed' }]) assert.throws(() => nietTeLezen(fout), new RegExp(fout.message))
})

test('elke route en serverfunctie die op één rij "niet gevonden" zegt, keek eerst of het lezen lukte', () => {
  const bestanden = ['app/api', 'lib'].flatMap((map) => (readdirSync(map, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => join(map, f)))
  const fout: string[] = []
  for (const f of bestanden) {
    const regels = readFileSync(f, 'utf8').split('\n')
    regels.forEach((r, i) => {
      const m = /const \{ data(?:: (\w+))? \} = await .*\.(?:maybeSingle|single)\(\)/.exec(r)
      if (!m || f.endsWith('events-server.ts')) return // events staan uit; de planner probeert ze zelf opnieuw
      // De rij zelf, of de naam waar ze op de volgende regel in gaat (const k = data as …).
      const naam = m[1] ?? 'data', verder = new RegExp(`^\\s*const (\\w+) = \\(?${naam}\\b`).exec(regels[i + 1] ?? '')?.[1]
      const kijkt = (n: string, r: string) => new RegExp(`if \\(.*!${n}\\b`).test(r) && /niet gevonden|Niet gevonden|bestaat niet|status: 404|, 404\)/.test(r)
      if (kijkt(naam, regels.slice(i + 1, i + 3).join(' ')) || (verder && regels.slice(i + 2, i + 4).some((x) => kijkt(verder, x)))) fout.push(`${f}:${i + 1}`)
    })
  }
  assert.deepEqual(fout, [])
})
