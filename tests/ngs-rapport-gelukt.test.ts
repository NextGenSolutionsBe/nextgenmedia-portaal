// Auditrapport: "afgerond" en "weg" is er enkel als het bewaard is. Hapert het onderweg, dan zegt de app dat, blijft geen
// proces achter bij een workflow die weg is, en maakt nog eens klikken het af.
// Uitvoeren: npx tsx --test tests/ngs-rapport-gelukt.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { nepDatabank } from './hulp-databank'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }) }
  return laad.call(this, n, ...r)
}
const { rapportActie } = require('../lib/ngs/audit-server') as typeof import('../lib/ngs/audit-server')

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const DEAL = uuid(1), WORKFLOW = uuid(2), HAPERT = 'geen verbinding vrij'
let t: Record<string, any[]>, stuk = ''
const begin = () => {
  stuk = ''
  t = {
    ngs_deals: [{ id: DEAL, bedrijf: 'Voorbeeld', fase: 'audit', rapport_afgerond_op: null, verwijderd_op: null, audit_checklist: { auditdag: '2026-12-01T10:00:00Z' } }],
    ngs_audit_processen: [{ id: uuid(3), deal_id: DEAL, naam: 'Offertes', betrokkenen: [{ naam: 'Bediende', uren: 8 }], uren_per_week: 8, workflow_id: WORKFLOW, volgorde: 1, verwijderd_op: null }],
    ngs_workflows: [{ id: WORKFLOW, deal_id: DEAL, soort: 'tijd', naam: 'Offertes', maat: 'middel', prijs: 6700, prijs_reden: null, interface_of_logboek: true, volgorde: 1, verwijderd_op: null }],
    ngs_deal_notities: [],
  }
}
beforeEach(begin)
const doe = (b: object) => rapportActie(nepDatabank(t, { fout: (tabel, soort) => `${soort} ${tabel}` === stuk && HAPERT }) as any, { deal: DEAL, ...b }, 'Jan')

test('afronden dat niet bewaard werd: geen "afgerond", ook niet in de tijdlijn van de deal', async () => {
  const stand = () => [!!t.ngs_deals[0].rapport_afgerond_op, t.ngs_deal_notities.map((n) => n.tekst.split(':')[0])]
  stuk = 'update ngs_deals'
  await assert.rejects(doe({ actie: 'afronden' }), { message: HAPERT })
  assert.deepEqual(stand(), [false, []])
  stuk = ''
  await doe({ actie: 'afronden' })
  assert.deepEqual(stand(), [true, ['Rapport afgerond']])
})

test('een workflow weghalen: de processen staan altijd los voor ze weg is', async () => {
  const stand = () => [!!t.ngs_workflows[0].verwijderd_op, t.ngs_audit_processen[0].workflow_id]
  for (const [tabel, half] of [['ngs_audit_processen', [false, WORKFLOW]], ['ngs_workflows', [false, null]]] as const) {
    begin()
    stuk = `update ${tabel}`
    await assert.rejects(doe({ actie: 'workflow.weg', id: WORKFLOW }), { message: HAPERT }, tabel)
    assert.deepEqual(stand(), half, tabel)
    stuk = ''
    await doe({ actie: 'workflow.weg', id: WORKFLOW })
    assert.deepEqual(stand(), [true, null], tabel)
  }
})
