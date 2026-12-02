// Shootplan als pdf (2 dec 2026): het adres van een locatie is klikbaar (opent de kaarten-app).
//
//   npx tsx tests/shoots-pdf.test.ts

import assert from 'node:assert/strict'
import Module from 'module'
import { PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  // De pdf zelf heeft de databank niet nodig (enkel het logo van een klant, hier niet).
  if (/lib\/supabase\/server$/.test(req)) return { createAdminSupabaseClient: () => { throw new Error('geen databank in deze test') } }
  return oud.call(this, req, parent, isMain)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const { maakShootplanPdf } = require('../lib/shoots/pdf') as typeof import('../lib/shoots/pdf')
const { normaliseerPlan } = require('../lib/shoots/model') as typeof import('../lib/shoots/model')

async function main() {
  console.log('\nShootplan als pdf\n')
  const plan = normaliseerPlan({
    titel: 'Bedrijfsvideo', datum: '2026-12-12', status: 'gepland',
    locaties: [
      { naam: 'Winkel', adres: 'Grote Markt 1, 3500 Hasselt' },
      { naam: 'Atelier' },
    ],
    programma: [{ van: '10:00', tot: '12:00', locatie: 'Winkel', wat: 'Interview' }],
  })
  const s = { ...plan, id: 'x', client_id: 'c', klant: 'Bakkerij Peeters', start: '10:00', einde: '12:00', updated_at: null } as unknown as Parameters<typeof maakShootplanPdf>[0]
  const bytes = await maakShootplanPdf(s)
  assert.ok(bytes.length > 1000, 'er is een pdf')
  const doc = await PDFDocument.load(bytes)
  const urls: string[] = []
  for (const page of doc.getPages()) {
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const a = doc.context.lookup(ref, PDFDict)
      if (a.get(PDFName.of('Subtype'))?.toString() !== '/Link') continue
      const uri = a.lookup(PDFName.of('A'), PDFDict).get(PDFName.of('URI'))
      urls.push(uri instanceof PDFString ? uri.decodeText() : String(uri))
    }
  }
  assert.equal(urls.length, 1, 'één link: enkel de locatie met een adres')
  assert.equal(urls[0], 'https://www.google.com/maps/search/?api=1&query=Grote%20Markt%201%2C%203500%20Hasselt')
  console.log('  ✓ adres van een locatie is een link naar de kaart, een locatie zonder adres niet')
  console.log('\n1 test geslaagd\n')
}

main().catch((e) => { console.error(e); process.exit(1) })
