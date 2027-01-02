// Een oud Excel-bestand (.xls) lezen voor de bellijsten.
// Uitvoeren: npx tsx tests/xls-lezen.test.ts
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'
import { leesXls, celTekst } from '../lib/xls-lezen'
import { leadsUitTabel } from '../lib/bellijsten/model'

let n = 0
const test = async (naam: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log(`  ✓ ${naam}`) }

console.log('\nBellijsten — .xls lezen\n')

;(async () => {
  await test('een .xls (BIFF8) met tekst, getallen en een datum', async () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Bedrijfsnaam', 'Telefoon', 'Status', 'Gebeld op'],
      ['Bakkerij Peeters', 3211223344, 'Later terugbellen', new Date(2026, 11, 10)],
      ['Garage Jansen', '011 55 66 77', 'Geen interesse', ''],
    ], { cellDates: true })
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Leads')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'biff8' }) as ArrayBuffer
    const t = await leesXls(new File([buf], 'leads.xls'))
    assert.deepEqual(t[0], ['Bedrijfsnaam', 'Telefoon', 'Status', 'Gebeld op'])
    assert.equal(t[1][0], 'Bakkerij Peeters')
    assert.equal(t[1][1], '3211223344')
    assert.equal(t[1][3], '2026-12-10')
    const r = leadsUitTabel(t)
    assert.equal(r.leads.length, 2)
    assert.equal(r.leads[0].uitkomst, 'terugbellen')
    assert.equal(r.leads[0].gebeld_op, '2026-12-10')
    assert.equal(r.leads[1].uitkomst, 'geen_interesse')
  })

  await test('cellen als tekst', () => {
    assert.equal(celTekst(null), '')
    assert.equal(celTekst('  x '), 'x')
    assert.equal(celTekst(32471234567), '32471234567')
    assert.equal(celTekst(new Date(Date.UTC(2027, 0, 5))), '2027-01-05')
  })

  console.log(`\n${n} tests geslaagd\n`)
})().catch((e) => { console.error(e); process.exit(1) })
