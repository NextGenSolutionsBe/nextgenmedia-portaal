// Kopiëren: weigert de browser het klembord, dan stond er niets en plakte je iets van daarvoor (bv. bij de herstelcodes).
// Uitvoeren: npx tsx --test tests/kopieer.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const gezegd: [string, string][] = []
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'sonner') return { toast: { success: (t: string) => gezegd.push(['goed', t]), error: (t: string) => gezegd.push(['fout', t]) } }
  return vorige.call(this, req, ...rest)
}
const { kopieer } = require('../lib/kopieer') as typeof import('../lib/kopieer')

let klembord: string | null = null, vakken = 0
const zet = (mag: { klembord: boolean; vak: boolean }) => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (t: string) => { if (!mag.klembord) throw new Error('Write permission denied.'); klembord = t } } } })
  let vak: any = null
  Object.assign(globalThis, { document: {
    createElement: () => (vak = { style: {}, value: '', select() {}, remove() { vakken-- } }),
    body: { appendChild: () => { vakken++ } }, execCommand: () => { if (mag.vak) klembord = vak.value; return mag.vak },
  } })
}
beforeEach(() => { gezegd.length = 0; klembord = null; vakken = 0 })

test('gelukt, via een omweg gelukt, of zeggen dat het niet lukte', async () => {
  zet({ klembord: true, vak: false })
  assert.deepEqual([await kopieer('A', 'Link gekopieerd.'), klembord, gezegd], [true, 'A', [['goed', 'Link gekopieerd.']]])
  gezegd.length = 0; zet({ klembord: false, vak: true })
  assert.deepEqual([await kopieer('B'), klembord, gezegd, vakken], [true, 'B', [['goed', 'Gekopieerd.']], 0])
  gezegd.length = 0; klembord = null; zet({ klembord: false, vak: false })
  assert.deepEqual([await kopieer('C'), klembord, gezegd.map((x) => x[0]), vakken], [false, null, ['fout'], 0])
})

test('nergens een kopieerknop die zwijgt als het niet lukt', () => {
  const alle = (map: string): string[] => readdirSync(map, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? alle(join(map, f.name)) : /\.tsx?$/.test(f.name) ? [join(map, f.name)] : []))
  const fout: string[] = []
  for (const f of ['app', 'components', 'lib'].flatMap(alle)) {
    const regels = readFileSync(f, 'utf8').split('\n')
    // Binnen een try (zelfde regel of de regel ervoor) wordt de weigering opgevangen.
    regels.forEach((r, i) => { if (/clipboard\??\.writeText\(/.test(r) && !/\btry \{/.test(r) && !/\btry \{\s*$/.test(regels[i - 1] ?? '') && !/void navigator\.clipboard\?\./.test(r)) fout.push(`${f}:${i + 1}`) })
  }
  assert.deepEqual(fout, [], 'gebruik kopieer uit lib/kopieer.ts')
})
