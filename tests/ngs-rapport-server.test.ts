// Het auditrapport op de server: een lezing die niet lukt is geen leeg rapport. Er verdwijnt geen workflow, prijs of
// vinkje door, en "bewaard" is er enkel als het bewaard is.
// Uitvoeren: npx tsx --test tests/ngs-rapport-server.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { workflowUren } from '../lib/ngs/audit'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, laad = M._load
M._load = function (req: string, ...rest: unknown[]) {
  return req === '@/lib/instellingen/laden' ? { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }) } : laad.call(this, req, ...rest)
}
const { laadRapport, rapportActie } = require('../lib/ngs/audit-server') as typeof import('../lib/ngs/audit-server')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DEAL = id(1), WORKFLOW = id(2), PROCES = id(3), LOS = id(5), HAPERT = 'geen verbinding vrij'
const uren = (n: number) => [{ naam: 'Bediende', uren: n }]
let db: any
const begin = () => {
  db = nepDatabank({
    ngs_deals: [{ id: DEAL, bedrijf: 'Voorbeeld', fase: 'audit', rapport_afgerond_op: null, audit_checklist: { auditdag: '2026-12-01T10:00:00Z' } }],
    ngs_audit_processen: [3, 4].map((n) => ({ id: id(n), deal_id: DEAL, naam: `Proces ${n}`, betrokkenen: uren(4), uren_per_week: 4, workflow_id: WORKFLOW, volgorde: n })),
    ngs_workflows: [{ id: WORKFLOW, deal_id: DEAL, soort: 'tijd', naam: 'Offertes', oplossing: 'Koppeling', maat: 'middel', prijs: 6700, prijs_reden: null, interface_of_logboek: true }],
  })
}
beforeEach(begin)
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

/** Elke workflow met processen: de uren, de maat en de prijs. */
const workflowsNu = async () => {
  const { processen, workflows } = await laadRapport(db, DEAL)
  return workflows.map((w) => [workflowUren(w, processen), w.maat, w.prijs]).filter(([u]) => u)
}

test('een stap die uren verandert en hapert: niets bewaard, of met nog eens klikken juist, en nooit de prijs van de vorige uren', async () => {
  for (const [stap, verwacht] of [
    [{ actie: 'proces.wijzig', id: PROCES, betrokkenen: uren(12) }, [[16, 'groot', 13450]]],
    [{ actie: 'proces.wijzig', id: LOS, betrokkenen: uren(5) }, [[8, 'middel', 6700], [5, null, null]]],
    [{ actie: 'proces.weg', id: PROCES }, [[4, 'klein', 3350]]],
    [{ actie: 'proces.los', id: PROCES }, [[4, 'klein', 3350]]],
    [{ actie: 'samenvoegen', processen: [PROCES, LOS] }, [[10, 'middel', 8400]]],
    [{ actie: 'proces.nieuw', naam: 'Bestekken', betrokkenen: uren(5) }, [[8, 'middel', 6700], [5, 'middel', 4200]]],
    [{ actie: 'proces.nieuw', naam: 'Bestekken', betrokkenen: uren(5), workflow_id: WORKFLOW }, [[13, 'groot', 10900]]],
    [{ actie: 'workflow.wijzig', id: WORKFLOW, prijs: null }, [[8, 'middel', 6700]]],
  ] as const) for (const wat of ['lezing', 'schrijfactie']) for (let n = 1, geraakt = true; geraakt; n++) {
    // Telkens hapert er één vraag, tot elke vraag van de stap aan de beurt kwam.
    begin()
    db.tabellen.ngs_audit_processen.push({ id: LOS, deal_id: DEAL, naam: 'Facturen', betrokkenen: uren(2), uren_per_week: 2, workflow_id: null, volgorde: 5 })
    let keer = 0
    geraakt = false
    db.fout = (_: string, soort: string) => { if ((soort === 'select') === (wat === 'lezing') && ++keer === n) { geraakt = true; return HAPERT } }
    const fout = await doe(stap).then(() => null, (e: Error) => e.message)
    db.fout = null
    const hoe = `${stap.actie}, ${wat} ${n}`
    if (fout) {
      assert.deepEqual([fout, wat === 'lezing' ? db.schrijf : []], [HAPERT, []], hoe)
      await doe(stap)
    }
    assert.deepEqual(await workflowsNu(), verwacht, hoe)
  }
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
