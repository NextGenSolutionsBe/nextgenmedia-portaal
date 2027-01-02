// Een bedrag zoals mensen het typen ("4.950", "4.950,50", "12.50") betekent overal hetzelfde, en wat de
// app niet kan lezen wordt geweigerd in plaats van stil verkeerd bewaard.
// Uitvoeren: npx tsx --test tests/getypte-bedragen.test.ts
import { stand, maakAdmin, type Rij } from './hulp-pipeline-nep'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import Module from 'node:module'
import { NextRequest } from 'next/server'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
// De nagebootste databank kent geen upsert: hier één rij per tabel.
const admin = () => { const a = maakAdmin(); return { ...a, from: (t: string) => Object.assign(a.from(t), { upsert: async (rij: Rij) => { stand.db[t] = [rij]; return { error: null } } }) } }
const extra: Record<string, unknown> = {
  '@/lib/kantoor/auth': { resolveKantoorSessie: async () => ({ userId: 'p', email: null, isAdmin: false, bedrijven: [] }), magHandelenAls: () => true, actiefBedrijf: () => null },
  '@/lib/email': { sendEmail: async () => ({}), EMAIL_FROM: '' },
  '@/lib/financieel/fase7-server': { UURTARIEF_SLEUTEL: 'intern_uurtarief', klantWaardeVan: async () => null },
  '@/lib/sales/setters': { listSetters: async () => [] },
}
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }
const vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req in extra) return extra[req]
  const mod = vorige.call(this, req, ...rest)
  // Zaakvoerder: ook de routes die dat zelf nagaan.
  if (req === '@/lib/supabase/server') return { ...(mod as object), createAdminSupabaseClient: admin, requireAdmin: async () => ({ id: 'baas', email: null }) }
  if (req === '@/lib/instellingen/laden') return { ...(mod as object), leesPersoon: async () => ({ userId: 'baas', isAdmin: true, email: null }), leesInstellingen: async () => ({ werking: { ...STANDAARD_WERKING, domeinen: { media: 'Bram', solutions: 'Marco' } } }) }
  return mod
}

import { STANDAARD_WERKING } from '../lib/werking/instellingen'
const pipeline = require('../app/api/admin/opdrachten/route') as typeof import('../app/api/admin/opdrachten/route')
const kantoor = require('../app/api/kantoor/opdrachten/route') as typeof import('../app/api/kantoor/opdrachten/route')
const materiaal = require('../app/api/admin/materiaal/route') as typeof import('../app/api/admin/materiaal/route')
const waarde = require('../app/api/admin/clients/waarde/route') as typeof import('../app/api/admin/clients/waarde/route')
const setters = require('../app/api/admin/sales/setters/route') as typeof import('../app/api/admin/sales/setters/route')
const rapport = require('../lib/ngs/audit-server') as typeof import('../lib/ngs/audit-server')
import { controleerPrijs, voorstelVoor } from '../lib/ngs/audit'
import { controleerCare } from '../lib/ngs/levering'
import { controleerGunst } from '../lib/klanten/v3'
import { controleerDienst, STANDAARD_BEDRIJVEN, STANDAARD_DIENSTEN } from '../lib/bedrijven/model'
import { doorgerekend, minimumCheck } from '../lib/financieel/fase7'
import { berekenPrijs } from '../lib/offerte-fiche'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const KAART = id(1), DEAL = id(2), WORKFLOW = id(3)
const vraag = (body: unknown, method = 'POST') => new NextRequest('https://app.test/x', { method, body: JSON.stringify(body) })
const GEWEIGERD = 'geweigerd'
let teller = 0
const laatste = (tabel: string) => stand.db[tabel]?.at(-1) as Rij | undefined
/** Wat er na de vraag bewaard staat, of geweigerd als de route nee zei. */
const na = async (r: Promise<Response>, bewaard: () => unknown) => { const x = await r; return x.status < 300 ? bewaard() : x.status === 400 ? GEWEIGERD : `status ${x.status}` }

/** Elke plek waar iemand een bedrag typt: wat er van die tekst bewaard wordt. */
const PLEKKEN: Record<string, (t: string) => unknown> = {
  'kaart in de Pipeline aanpassen': (t) => na(pipeline.PATCH(vraag({ id: KAART, bedrag_excl: t }, 'PATCH')), () => stand.db.opdrachten[0].bedrag_excl),
  'nieuwe kaart in de Pipeline': (t) => na(pipeline.POST(vraag({ titel: 'Nieuw', klant_vrij: `Bedrijf ${++teller}`, verantwoordelijke: 'Bram', status: 'open', bedrag_excl: t })), () => laatste('opdrachten')?.bedrag_excl),
  'opdracht met een partner': (t) => na(kantoor.POST(vraag({ soort: 'onderaanneming', titel: 'Montage', factureert_id: 'a', ontvangt_id: 'b', totaal: t, vergoeding: t })), () => { const r = laatste('kantoor_opdrachten')!; assert.equal(r.vergoeding_cents, r.totaal_cents); return Number(r.totaal_cents) / 100 }),
  'waarde van materiaal': (t) => na(materiaal.POST(vraag({ actie: 'item.maak', naam: 'Camera', categorie_id: id(9), aankoopwaarde: t })), () => laatste('materiaal_items')?.aankoopwaarde),
  'minimumprijs van een dienst': (t) => { const r = controleerDienst({ naam: 'Websites op maat', bedrijf: 'nextgenmedia', min_prijs: t } as never, { bedrijven: STANDAARD_BEDRIJVEN, diensten: STANDAARD_DIENSTEN } as never); return r.ok ? r.waarde.min_prijs : GEWEIGERD },
  'prijs van een workflow': (t) => { const r = controleerPrijs(null, t, 'Vaste klant, afgesproken prijs', STANDAARD_WERKING.prijzen); return r.ok ? r.prijs : GEWEIGERD },
  'Care per maand': (t) => { const r = controleerCare({ naam: 'Offertes', status: 'actief', maandbedrag: t }); return r.ok ? r.care.maandbedrag : GEWEIGERD },
  'gunst voor een klant': (t) => { const r = controleerGunst({ wat: 'Extra reel', normaal_bedrag: t }); return r.ok ? r.normaal_bedrag : GEWEIGERD },
}

beforeEach(() => {
  stand.ik = 'baas'
  stand.db = {
    staff_members: [], clients: [], contracts: [], invoices: [], client_services: [], ngs_deals: [{ id: DEAL, bedrijf: 'Test', fase: 'audit', verwijderd_op: null, rapport_afgerond_op: null }],
    opdrachten: [{ id: KAART, titel: 'Kaart', client_id: null, klant_vrij: 'Prospect', status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: [], verantwoordelijke: 'Bram', bedrag_excl: 100 }],
    ngs_workflows: [{ id: WORKFLOW, deal_id: DEAL, naam: 'Koppeling', soort: 'andere_waarde', geschatte_uren: 1.125, prijs: null, prijs_reden: null, verwijderd_op: null }],
  }
})

for (const [plek, lees] of Object.entries(PLEKKEN)) {
  test(`${plek}: punt en komma zoals getypt`, async () => {
    for (const [getypt, bedrag] of [['4950', 4950], ['4.950', 4950], ['4.950,50', 4950.5], ['4950,5', 4950.5], ['4950.50', 4950.5], ['12.500', 12500], ['12.50', 12.5], ['€ 4 950', 4950]] as const) {
      assert.equal(await lees(getypt), bedrag, `"${getypt}"`)
    }
  })
  test(`${plek}: niet te lezen of negatief wordt geweigerd`, async () => {
    for (const getypt of ['vijfduizend', '4.950 euro', '1,2,x', '-5']) assert.equal(await lees(getypt), GEWEIGERD, `"${getypt}"`)
  })
}

test('een leeg veld blijft leeg te maken', async () => {
  for (const [plek, leeg] of [['kaart in de Pipeline aanpassen', null], ['opdracht met een partner', 0], ['waarde van materiaal', null], ['minimumprijs van een dienst', null], ['Care per maand', null], ['gunst voor een klant', null]] as const) {
    for (const getypt of ['', ' ']) assert.equal(await PLEKKEN[plek](getypt), leeg, `${plek}: "${getypt}"`)
  }
})

test('auditrapport: prijs en geschatte uren van een project komen aan zoals getypt, leeg = de formule', async () => {
  const wf = () => stand.db.ngs_workflows[0]
  const bewaar = (b: Rij) => rapport.rapportActie(admin() as never, { actie: 'workflow.wijzig', deal: DEAL, id: WORKFLOW, ...b }, 'Test')
  await bewaar({ prijs: '2.500,50', prijs_reden: 'Afgesproken met de klant', geschatte_uren: '12,5' })
  assert.deepEqual([wf().prijs, wf().geschatte_uren], [2500.5, 12.5])
  await assert.rejects(bewaar({ prijs: '2.500 euro', prijs_reden: 'Afgesproken met de klant' }), /prijs/i)
  await assert.rejects(bewaar({ geschatte_uren: 'tien' }), /uren/)
  assert.deepEqual([wf().prijs, wf().geschatte_uren], [2500.5, 12.5])
  await bewaar({ prijs: null, geschatte_uren: '10' })
  assert.deepEqual([wf().prijs, wf().geschatte_uren], [voorstelVoor({ soort: 'andere_waarde', geschatte_uren: 10 }, 0, STANDAARD_WERKING.prijzen).prijs, 10])
})

test('uurtarieven: niet te lezen haalt het tarief niet weg, leeg of 0 wel', async () => {
  const intern = async (t: string) => { stand.db.app_settings = [{ value: { tarief: 70 } }]; const r = await waarde.POST(vraag({ uurtarief: t })); return [r.status, (stand.db.app_settings[0].value as Rij).tarief] }
  for (const [getypt, tarief] of [['65', 65], ['86,88', 86.88], ['86.88', 86.88], ['€ 65', 65], ['', null], ['0', null]] as const) assert.deepEqual(await intern(getypt), [200, tarief], `"${getypt}"`)
  for (const getypt of ['65 per uur', '-65', '1.250,00']) assert.deepEqual(await intern(getypt), [400, 70], `"${getypt}"`)
  const setter = async (t: string) => { stand.db.sales_setters = [{ id: 's', hourly_rate_cents: 4000 }]; const r = await setters.PATCH(vraag({ id: 's', uurtarief: t }, 'PATCH')); return [r.status, stand.db.sales_setters[0].hourly_rate_cents] }
  for (const [getypt, cent] of [['50,00', 5000], ['50.00', 5000], ['1.050,50', 105050], ['', 0]] as const) assert.deepEqual(await setter(getypt), [200, cent], `"${getypt}"`)
  for (const getypt of ['vijftig', '-5']) assert.deepEqual(await setter(getypt), [400, 4000], `"${getypt}"`)
})

test('offerte: doorgerekende kosten lezen zoals het totaal, dus onder de minimumprijs valt altijd op', () => {
  const catalogus = [{ slug: 'ads', naam: 'Advertising', min_prijs: 1500, min_marge_pct: null }]
  for (const budget of ['5000', '5.000', '5.000,00', '5 000', '€ 5.000']) {
    const waarden = { setup: '1000', advertentiebudget: budget, budget_via_ons: 'ja', verplaatsing: '1.200' }
    const prijs = berekenPrijs(waarden)
    assert.equal(prijs.excl, 7200, budget)
    assert.equal(doorgerekend(waarden), 6200, budget)
    const c = minimumCheck(['ads'], prijs, waarden, catalogus)
    assert.deepEqual([c.honorarium, c.onder], [1000, true], budget)
  }
  // Betaalt de klant zijn budget zelf, dan is het geen doorgerekende kost.
  assert.equal(doorgerekend({ advertentiebudget: '5.000', budget_via_ons: 'nee' }), 0)
})
