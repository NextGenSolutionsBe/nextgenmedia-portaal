// Een klant aan een deal, leveringsproject of Care-rij hangen: wie aan één bedrijf vastzit, enkel een klant
// van zijn bedrijf. Ook niet via het contract van een audit (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/ngs-klant-koppelen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { stand, type Db } from './hulp-pipeline-nep'
import Module from 'node:module'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { NextRequest } from 'next/server'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

const M = Module as any
const vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === '@/lib/uitvoering/rechten-server') return { weigerActie: async () => null }
  const uit = vorige.call(this, req, ...rest)
  return req === '@/lib/instellingen/laden' ? { ...uit, leesInstellingen: async () => ({ werking: STANDAARD_WERKING }) } : uit
}
const levering = require('../app/api/admin/nextgensolutions/levering/route') as typeof import('../app/api/admin/nextgensolutions/levering/route')
const deals = require('../app/api/admin/nextgensolutions/route') as typeof import('../app/api/admin/nextgensolutions/route')
const { magKlantZien } = require('../lib/bedrijven/afscherming-server') as typeof import('../lib/bedrijven/afscherming-server')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [EIGEN, ANDER, NIEUW] = [1, 2, 3].map(id)
const [D_LEEG, D_ANDER] = [11, 12].map(id)
const [P_LEEG, P_ANDER] = [21, 22].map(id)
const [CARE_LEEG, CARE_ANDER] = [31, 32].map(id)
const [C_EIGEN, C_ANDER] = [41, 42].map(id)
const S = 'nextgensolutions', MEDIA = 'nextgenmedia'

const deal = (did: string, client_id: string | null) => ({ id: did, bedrijf: 'Bedrijf', fase: 'opvolgen', client_id, verwijderd_op: null, audit_contract_id: null })
const project = (pid: string, client_id: string | null) => ({ id: pid, deal_id: null, client_id, titel: 'Project', fase: 'briefing', briefing: {}, gearchiveerd_op: null })
const care = (cid: string, client_id: string | null) => ({ id: cid, client_id, project_id: null, naam: 'Robot', status: 'actief', gearchiveerd_op: null })
const basis = (): Db => ({
  staff_members: [{ id: 's1', auth_user_id: 'jonathan', active: true, bedrijven: [S] }, { id: 's2', auth_user_id: 'sofie', active: true, bedrijven: [] }],
  clients: [[EIGEN, 'Eigen'], [ANDER, 'Ander'], [NIEUW, 'Nieuw']].map(([cid, company_name]) => ({ id: cid, company_name, ngs_diensten: [], created_by: null })),
  opdrachten: [{ id: id(91), client_id: EIGEN, bedrijf: S }, { id: id(92), client_id: ANDER, bedrijf: MEDIA }],
  contracts: [
    { id: C_EIGEN, client_id: EIGEN, bedrijf: S, signed_at: '2026-12-01T10:00:00Z', ngs_deal_id: null, created_by: null },
    { id: C_ANDER, client_id: ANDER, bedrijf: MEDIA, signed_at: '2026-12-01T10:00:00Z', ngs_deal_id: null, created_by: null },
  ],
  offertes: [], invoices: [], client_services: [], ngs_deal_notities: [], ngs_deal_fases: [],
  ngs_deals: [deal(D_LEEG, null)], ngs_projecten: [project(P_LEEG, null), project(P_ANDER, ANDER)], ngs_care: [care(CARE_LEEG, null), care(CARE_ANDER, ANDER)],
})

const stuur = async (route: { POST: (r: NextRequest) => Promise<Response> }, body: unknown) => {
  const r = await route.POST(new NextRequest('https://app.test/api/admin/nextgensolutions', { method: 'POST', body: JSON.stringify(body) }))
  return { status: r.status, body: await r.json() }
}
const rij = (tabel: string, rid: string) => stand.db[tabel].find((r) => r.id === rid)!

beforeEach(() => { stand.db = basis(); stand.ik = 'jonathan'; stand.staffLeesbaar = true; stand.faal = () => false })

const ACTIES = [
  { naam: 'deal', tabel: 'ngs_deals', leeg: D_LEEG, body: (rid: string, client_id: unknown) => ({ actie: 'deal.klant', deal: rid, client_id }) },
  { naam: 'project', tabel: 'ngs_projecten', leeg: P_LEEG, body: (rid: string, client_id: unknown) => ({ actie: 'project.wijzig', id: rid, titel: 'Project', client_id }) },
  { naam: 'Care-rij', tabel: 'ngs_care', leeg: CARE_LEEG, body: (rid: string, client_id: unknown) => ({ actie: 'care.bewaar', id: rid, naam: 'Robot', client_id }) },
]

for (const a of ACTIES) {
  test(`${a.naam}: geen klant van het andere bedrijf, wel een eigen of een nieuwe klant`, async () => {
    for (const vorm of [ANDER, ANDER.toUpperCase()]) {
      const r = await stuur(levering, a.body(a.leeg, vorm))
      assert.equal(r.status, 403)
      assert.match(r.body.error, /andere bedrijf/)
    }
    assert.equal(rij(a.tabel, a.leeg).client_id, null)
    for (const klant of [EIGEN, NIEUW, null]) {
      assert.equal((await stuur(levering, a.body(a.leeg, klant))).status, 200)
      assert.equal(rij(a.tabel, a.leeg).client_id, klant)
    }
  })
}

test('via een deal opent hij de fiche van een klant van het andere bedrijf niet voor zichzelf', async () => {
  assert.equal(await magKlantZien('jonathan', ANDER), false)
  await stuur(levering, { actie: 'deal.klant', deal: D_LEEG, client_id: ANDER })
  assert.equal(await magKlantZien('jonathan', ANDER), false)
})

test('wat er al staat mag blijven, en een nieuwe Care-rij krijgt de klant van haar project', async () => {
  assert.equal((await stuur(levering, { actie: 'project.wijzig', id: P_ANDER, titel: 'Andere titel', client_id: ANDER })).status, 200)
  assert.equal(rij('ngs_projecten', P_ANDER).titel, 'Andere titel')
  assert.equal((await stuur(levering, { actie: 'care.bewaar', id: CARE_ANDER, naam: 'Robot 2', client_id: ANDER })).status, 200)
  assert.equal(rij('ngs_care', CARE_ANDER).naam, 'Robot 2')
  assert.equal((await stuur(levering, { actie: 'care.bewaar', naam: 'Nieuw', project_id: P_ANDER, client_id: ANDER })).status, 200)
  assert.equal((await stuur(levering, { actie: 'care.bewaar', naam: 'Nieuw', project_id: P_LEEG, client_id: ANDER })).status, 403)
  assert.equal(stand.db.ngs_care.length, 3)
  // Zonder klant in het verzoek (enkel de titel) wordt er niets nagekeken.
  assert.equal((await stuur(levering, { actie: 'project.wijzig', id: P_ANDER, titel: 'Nog een titel' })).status, 200)
})

test('niet vast aan één bedrijf of zaakvoerder: elke klant, zonder extra lezingen', async () => {
  for (const ik of ['sofie', 'baas']) {
    stand.db = basis(); stand.ik = ik
    const gelezen: string[] = []
    stand.faal = (modus, tabel) => { if (modus === 'select') gelezen.push(tabel); return false }
    for (const a of ACTIES) {
      assert.equal((await stuur(levering, a.body(a.leeg, ANDER))).status, 200, `${ik} ${a.naam}`)
      assert.equal(rij(a.tabel, a.leeg).client_id, ANDER)
    }
    assert.ok(!gelezen.some((t) => ['opdrachten', 'contracts', 'offertes', 'invoices', 'client_services'].includes(t)), gelezen.join(', '))
  }
})

const audit = (extra: Record<string, unknown>) => ({ actie: 'verplaats', id: D_LEEG, naar: 'audit', processen: 2, auditdag_op: '2027-01-11', presentatie_op: '2027-01-14', ...extra })

test('naar Audit: geen contract of klant van het andere bedrijf, en er verandert niets', async () => {
  const contract = await stuur(deals, audit({ audit_contract_id: C_ANDER }))
  assert.equal(contract.status, 403)
  assert.match(contract.body.error, /contract/)
  const klant = await stuur(deals, audit({ audit_buiten_app: true, client_id: ANDER }))
  assert.equal(klant.status, 403)
  assert.match(klant.body.error, /klant/)
  assert.deepEqual([rij('ngs_deals', D_LEEG).fase, rij('ngs_deals', D_LEEG).client_id, rij('contracts', C_ANDER).ngs_deal_id], ['opvolgen', null, null])
})

test('naar Audit met een contract van zijn bedrijf, en voor wie niet vastzit met elk contract', async () => {
  for (const [ik, contract, klant] of [['jonathan', C_EIGEN, EIGEN], ['sofie', C_ANDER, ANDER], ['baas', C_ANDER, ANDER]]) {
    stand.db = basis(); stand.ik = ik
    const r = await stuur(deals, audit({ audit_contract_id: contract }))
    assert.equal(r.status, 200, `${ik}: ${JSON.stringify(r.body)}`)
    assert.deepEqual([rij('ngs_deals', D_LEEG).fase, rij('ngs_deals', D_LEEG).client_id, rij('contracts', contract).ngs_deal_id], ['audit', klant, D_LEEG])
  }
})

test('de keuze Getekend voorstel toont wie vastzit enkel contracten van zijn bedrijf', async () => {
  const C_LEEG = id(43), C_ZELF = id(44)
  const keuze = async (ik: string) => {
    stand.db = basis(); stand.ik = ik
    stand.db.ngs_deals = [deal(D_LEEG, EIGEN)]
    stand.db.contracts.push({ id: C_LEEG, client_id: EIGEN, bedrijf: null, created_by: 'sofie' }, { id: C_ZELF, client_id: EIGEN, bedrijf: null, created_by: 'jonathan' }, { id: id(45), client_id: EIGEN, bedrijf: MEDIA, created_by: 'jonathan' })
    const r = await deals.GET(new NextRequest(`https://app.test/api/admin/nextgensolutions?contracten=${D_LEEG}`))
    return { status: r.status, ids: ((await r.json()).contracten ?? []).map((c: { id: string }) => c.id).sort() }
  }
  assert.deepEqual(await keuze('jonathan'), { status: 200, ids: [C_EIGEN, C_ZELF] })
  for (const ik of ['sofie', 'baas']) assert.ok((await keuze(ik)).ids.includes(id(45)), ik)
  // Lukt het lezen niet, dan een fout en geen lege lijst.
  stand.faal = (modus, tabel) => modus === 'select' && tabel === 'contracts'
  assert.equal((await keuze('baas')).status, 500)
})

test('andere verplaatsingen worden niet geraakt', async () => {
  stand.ik = 'jonathan'
  assert.equal((await stuur(deals, { actie: 'verplaats', id: D_LEEG, naar: 'lost', reden: 'Te duur' })).status, 200)
  assert.equal(rij('ngs_deals', D_LEEG).fase, 'lost')
  assert.equal((await stuur(deals, { actie: 'verplaats', id: D_ANDER, naar: 'lost', reden: 'Te duur' })).status, 404)
})
