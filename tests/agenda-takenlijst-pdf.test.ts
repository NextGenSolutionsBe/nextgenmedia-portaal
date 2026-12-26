// De takenlijst als echte pdf: een avondtaak van dinsdag tot middernacht was voor dinsdag, niet voor woensdag, en zijn het er
// meer dan er op het blad staan, dan zegt de kop dat. Uitvoeren: npx tsx --test tests/agenda-takenlijst-pdf.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { zorgVoorPdfjsInNode } from '../lib/pdfjs-server'
import { zoneNaarIso } from '../lib/agenda/model'

const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  return req === 'react' ? { ...vorige.call(this, req, ...rest), cache: (f: unknown) => f } : vorige.call(this, req, ...rest)
}
const { maakTakenlijstPdf } = require('../lib/agenda/pdf') as typeof import('../lib/agenda/pdf')

async function tekst(bytes: Uint8Array): Promise<string> {
  zorgVoorPdfjsInNode()
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs' as string)
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')).href
  const taak = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0 })
  try {
    const doc = await taak.promise, uit: string[] = []
    for (let i = 1; i <= doc.numPages; i++) uit.push((await (await doc.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(' '))
    return uit.join(' ').replace(/\s+/g, ' ')
  } finally { await taak.destroy() }
}
const regel = (titel: string, x: any) => ({ item: { id: titel, titel, soort: 'taak', status: 'open', urgent: false, start_op: null, eind_op: null, deadline_op: null, heel_dag: false, locatie: null, ...x } as any, pad: '', wie: [], labels: [] })
const pdf = (teLaat: any[], teLaatTotaal?: number) => maakTakenlijstPdf({ dag: '2027-01-13', voor: 'Voor Ann', deadlines: [], afspraken: [], taken: [], teLaat, teLaatTotaal, klaar: [] }).then(tekst)

test('was voor: de laatste dag van de taak, ook tot middernacht, met enkel een begin of enkel een deadline', async () => {
  const t = await pdf([
    regel('Montage tot middernacht', { start_op: zoneNaarIso('2027-01-12', '22:00'), eind_op: zoneNaarIso('2027-01-13', '00:00') }),
    regel('Enkel een begin', { start_op: zoneNaarIso('2027-01-11', '10:00') }), regel('Enkel een deadline', { deadline_op: zoneNaarIso('2027-01-08', '17:00') }),
  ])
  assert.match(t, /Montage tot middernacht\s+was voor 12 jan/)
  assert.match(t, /Enkel een begin\s+was voor 11 jan/)
  assert.match(t, /Enkel een deadline\s+was voor 8 jan/)
  assert.match(t, /NOG OPEN VAN EERDER · 3(?! VAN)/)
})

test('staat niet alles op het blad, dan zegt de kop hoeveel het er in totaal zijn', async () => {
  assert.match(await pdf([regel('Een', { heel_dag: true, eind_op: zoneNaarIso('2027-01-12', '00:00') })], 71), /NOG OPEN VAN EERDER · 1 VAN 71/)
  assert.doesNotMatch(await pdf([regel('Een', { heel_dag: true, eind_op: zoneNaarIso('2027-01-12', '00:00') })], 1), /1 VAN/)
})
