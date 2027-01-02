// Kopiëren: weigert de browser het klembord, dan stond er niets en plakte je iets van daarvoor (bv. bij de herstelcodes).
// Uitvoeren: npx tsx --test tests/kopieer.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const gezegd: [string, string][] = []
/** De meldingen die open staan, met hun knop (zoals sonner: dezelfde id = dezelfde melding, de rest blijft). */
let open: { id: number; opties: any }[] = [], nr = 0
const fout = (t: string, o: any = {}) => {
  gezegd.push(['fout', t])
  const er = open.find((x) => x.id === o.id), id = er?.id ?? ++nr
  if (er) er.opties = { ...er.opties, ...o }; else if (o.duration) open.push({ id, opties: o })
  return id
}
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'sonner') return { toast: { success: (t: string) => gezegd.push(['goed', t]), error: fout, dismiss: (id: number) => { open = open.filter((x) => x.id !== id) } } }
  return vorige.call(this, req, ...rest)
}
Object.assign(globalThis, { React: require('react') })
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
beforeEach(() => { open = []; gezegd.length = 0; klembord = null; vakken = 0 })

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
    if (f === join('lib', 'kopieer.ts')) continue
    const tekst = readFileSync(f, 'utf8')
    for (const m of tekst.matchAll(/clipboard\??\.writeText\(/g)) {
      const regel = tekst.slice(0, m.index).split('\n').length
      // Enkel binnen een try waarvan de catch iets zegt: een leeg blok of enkel commentaar is zwijgen.
      const voor = tekst.slice(Math.max(0, m.index - 120), m.index), catchBlok = /catch(?:\s*\([^)]*\))?\s*\{([^}]*)/.exec(tekst.slice(m.index, m.index + 400))?.[1]
      if (!/\btry \{[^}]*$/.test(voor) || !catchBlok?.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '').trim()) fout.push(`${f}:${regel}`)
    }
  }
  assert.deepEqual(fout, [], 'gebruik kopieer uit lib/kopieer.ts')
})

test('een collega was je voor in de agenda: je tekst kopiëren, en de melding blijft staan tot dat lukte', async () => {
  const { meldNietBewaard } = require('../app/admin/agenda/gedeeld') as typeof import('../app/admin/agenda/gedeeld')
  zet({ klembord: false, vak: false })
  meldNietBewaard('Mijn lange beschrijving')
  assert.equal(open.length, 1)
  let tegengehouden = 0
  const klik = async () => { await open[0].opties.action.onClick({ preventDefault: () => { tegengehouden++ } }) }
  await klik()
  // Niet gelukt: dezelfde melding staat er nog, nu met de tekst zelf.
  assert.deepEqual([tegengehouden, open.length, open[0].opties.description.props.children], [1, 1, 'Mijn lange beschrijving'])
  zet({ klembord: true, vak: false })
  await klik()
  assert.deepEqual([klembord, open.length, gezegd[gezegd.length - 1]], ['Mijn lange beschrijving', 0, ['goed', 'Je tekst is gekopieerd.']])
})
