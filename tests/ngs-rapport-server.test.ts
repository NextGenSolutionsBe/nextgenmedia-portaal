// Het auditrapport op de server: een lezing die niet lukt is geen leeg rapport. Er verdwijnt geen workflow, prijs of
// vinkje door, en "bewaard" is er enkel als het bewaard is.
// Uitvoeren: npx tsx --test tests/ngs-rapport-server.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, laad = M._load
M._load = function (req: string, ...rest: unknown[]) {
  return req === '@/lib/instellingen/laden' ? { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }) } : laad.call(this, req, ...rest)
}
const { laadRapport, rapportActie } = require('../lib/ngs/audit-server') as typeof import('../lib/ngs/audit-server')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DEAL = id(1), WORKFLOW = id(2), PROCES = id(3), HAPERT = 'geen verbinding vrij'
let db: any
beforeEach(() => {
  db = nepDatabank({
    ngs_deals: [{ id: DEAL, bedrijf: 'Voorbeeld', fase: 'audit', rapport_afgerond_op: null, audit_checklist: { auditdag: '2026-12-01T10:00:00Z' } }],
    ngs_audit_processen: [3, 4].map((n) => ({ id: id(n), deal_id: DEAL, naam: `Proces ${n}`, betrokkenen: [{ naam: 'Bediende', uren: 4 }], uren_per_week: 4, workflow_id: WORKFLOW, volgorde: n })),
    ngs_workflows: [{ id: WORKFLOW, deal_id: DEAL, soort: 'tijd', naam: 'Offertes', oplossing: 'Koppeling', maat: 'klein', prijs: 3000, prijs_reden: null, interface_of_logboek: true }],
  })
})
/** Laat elke lezing van deze tabel mislukken, vanaf de zoveelste keer. */
const hapert = (tabel: string, vanaf = 1) => { let keer = 0; db.fout = (t: string, soort: string) => (t === tabel && soort === 'select' && ++keer >= vanaf ? HAPERT : undefined) }
const doe = (b: object) => rapportActie(db, { deal: DEAL, ...b }, null)

test('het rapport laden: niet te lezen is een fout, geen leeg rapport', async () => {
  assert.deepEqual([(await laadRapport(db, DEAL)).processen.length, (await laadRapport(db, DEAL)).workflows.length], [2, 1])
  for (const tabel of ['ngs_deals', 'ngs_audit_processen', 'ngs_workflows']) {
    hapert(tabel)
    await assert.rejects(laadRapport(db, DEAL), { message: HAPERT }, tabel)
  }
  db.fout = null
  await assert.rejects(laadRapport(db, id(9)), { message: 'Deal niet gevonden.', status: 404 })
})

test('een proces bewaren terwijl het lezen hapert: de workflow en zijn prijs blijven staan', async () => {
  // De eerste lezing is het proces zelf; daarna telt de app de uren en ruimt ze lege workflows op.
  hapert('ngs_audit_processen', 2)
  await doe({ actie: 'proces.wijzig', id: PROCES, naam: 'Offertes en bestekken' })
  const w = db.tabellen.ngs_workflows[0]
  assert.deepEqual([db.tabellen.ngs_audit_processen[0].naam, w.verwijderd_op ?? null, w.maat, w.prijs], ['Offertes en bestekken', null, 'klein', 3000])
  // De volgende stap rekent gewoon weer mee.
  db.fout = null
  await doe({ actie: 'proces.wijzig', id: PROCES, betrokkenen: [{ naam: 'Bediende', uren: 8 }] })
  assert.ok(w.prijs > 3000)
})

test('een proces dat niet bewaard kon worden, meldt dat', async () => {
  db.fout = (t: string, soort: string) => (t === 'ngs_audit_processen' && soort === 'update' ? HAPERT : undefined)
  await assert.rejects(doe({ actie: 'proces.wijzig', id: PROCES, naam: 'Anders' }), { message: HAPERT })
})

test('afronden terwijl de checklist niet te lezen is: de vinkjes van de auditdag blijven', async () => {
  hapert('ngs_deals', 3)
  await assert.rejects(doe({ actie: 'afronden' }), { message: HAPERT })
  const deal = db.tabellen.ngs_deals[0]
  assert.deepEqual([deal.rapport_afgerond_op, deal.audit_checklist], [null, { auditdag: '2026-12-01T10:00:00Z' }])
  db.fout = null
  await doe({ actie: 'afronden' })
  assert.deepEqual([!!deal.rapport_afgerond_op, Object.keys(deal.audit_checklist)], [true, ['auditdag', 'rapport']])
})
