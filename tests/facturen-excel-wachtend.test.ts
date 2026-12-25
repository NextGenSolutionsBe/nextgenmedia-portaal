/**
 * De Excel van Facturen telt zoals het scherm: wat op een handtekening of een oplevering wacht, staat erin met zijn eigen
 * status en telt niet bij Te versturen of in de omzet.
 * Draaien: npx tsx --test tests/facturen-excel-wachtend.test.ts
 */
import './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { facturenWerkmap, type FactuurExportRij } from '../lib/excel/rapporten/facturen'
import { INVOICE_STATUS_LABEL } from '../lib/invoices'
import { layoutVan, type Blad, type Cel } from '../lib/excel/spec'
import { schrijfWerkmap } from '../lib/excel/xlsx-schrijf'

const rij = (status: string, amount_excl: number, kosten = 0): FactuurExportRij => ({
  kind: 'eenmalig', sourceId: status, client_id: 'k', service_slug: null, description: status, amount_excl, vat_pct: 21, amount_incl: amount_excl * 1.21, status, billing_date: '2099-01-31',
  kosten: { directeKosten: kosten, winst: amount_excl - kosten, margePct: null, vestingWaarde: amount_excl - kosten, nietMeetellend: kosten, status: 'volledig', aantalKosten: 1, kostenOnbekend: 0, waarschuwingen: [], details: [] },
})
const rijen = [rij('te_versturen', 1000, 100), rij('verstuurd', 500), rij('wacht_op_contract', 4000, 700), rij('contract_vervallen', 60), rij('wacht_op_oplevering', 8000), rij('geannuleerd', 90)]
const map = facturenWerkmap({ month: '2099-01', rijen, alleRijen: rijen, klantNaam: () => 'Klant', filters: [], summary: { omzetExcl: 1500, pct: 33 } })
const waarde = (c: Cel): unknown => (c && typeof c === 'object' && 'v' in c ? c.v : c)
const kpi = (label: string) => waarde((map.bladen[0].blokken as { items: { label: string; waarde: Cel }[] }[]).flatMap((b) => b.items).find((i) => i.label === label)!.waarde)
const facturen = map.bladen[1] as Blad
const tabel = (facturen.blokken[0] as { rijen: Cel[][] }).rijen

test('elke rij draagt de status van het scherm, en enkel wat telt heeft winst', () => {
  assert.deepEqual(tabel.map((r) => waarde(r[8])), ['Te versturen', 'Verstuurd', 'Wacht op handtekening contract', 'Contract niet doorgegaan', 'Wacht op goedkeuring in Opleveringen', 'Geannuleerd'])
  assert.deepEqual(tabel.map((r) => waarde(r[14])), [900, 500, 0, 0, 0, 0])
  assert.deepEqual(tabel.map((r) => waarde(r.at(-1)!)), ['In orde', 'In orde', 'Telt nog niet mee', 'Telt nog niet mee', 'Telt nog niet mee', 'Geannuleerd'])
})

test('de samenvatting telt enkel te versturen en verstuurd, als waarde en als formule', () => {
  assert.deepEqual([kpi('Te versturen'), kpi('Verstuurd'), kpi('Omzet excl. btw'), kpi('Doorgerekende (directe) kosten'), kpi('Omzet die bijdraagt aan de winst')], [1, 1, 1500, 100, 1400])
  // Reken de SUMIF's na op de rijen zoals Excel ze ziet: zelfde uitkomst.
  const { eersteDataRij, laatsteDataRij } = layoutVan(map, facturen)[0]
  assert.equal(laatsteDataRij! - eersteDataRij! + 1, rijen.length)
  const omzet = (map.bladen[0].blokken as { items: { label: string; waarde: { f: string } }[] }[]).flatMap((b) => b.items).find((i) => i.label === 'Omzet excl. btw')!.waarde.f
  const som = [...omzet.matchAll(/SUMIF\([^"]*"([^"]+)"/g)].reduce((s, [, label]) => s + tabel.filter((r) => waarde(r[8]) === label).reduce((t, r) => t + Number(waarde(r[9])), 0), 0)
  assert.equal(som, 1500)
  assert.ok(omzet.includes(INVOICE_STATUS_LABEL.te_versturen) && omzet.includes(INVOICE_STATUS_LABEL.verstuurd))
  assert.ok(schrijfWerkmap(map).buffer.length > 0)
})
