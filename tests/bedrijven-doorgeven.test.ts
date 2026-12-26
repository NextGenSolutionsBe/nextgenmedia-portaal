// Bedrijf van een contract of factuur: eerst op alles wat ervan afhangt, dan pas op het record zelf (dat sluit de
// vraag bij Te classificeren). Kies je een dienst, dan gaat die mee. De betaaltermijn: niet te lezen is geen "geen termijn ingesteld". En Instellingen →
// Diensten toont nooit de standaard alsof het de echte gegevens zijn.
// Uitvoeren: npx tsx --test tests/bedrijven-doorgeven.test.ts
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import Module from 'module'
import { test } from 'node:test'
import assert from 'node:assert/strict'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const M = Module as any
const vorige = M._load
M._load = function (req: string, ...r: unknown[]) {
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => routeDb }
  if (req === '@/lib/audit') return { logAudit: async () => undefined, requestMeta: () => ({}) }
  if (req === '@/lib/instellingen/laden') return { leesPersoon: async () => ({ ...ik, isAdmin: true }) }
  if (req === '@/lib/instellingen/api') return { eisBeheer: async () => ({ ok: true, persoon: ik }) }
  if (req === '@/lib/bedrijven/weergave' || req === '@/lib/bedrijven/afscherming-server') return {}
  return vorige.call(this, req, ...r)
}
let routeDb: ReturnType<typeof nepDatabank> | null = null
const { klassificeer, zetBedrijfOfDienst, vergeetCatalogus, klassificatieLijst, aantalTeClassificeren } = require('../lib/bedrijven/server') as typeof import('../lib/bedrijven/server')
const route = require('../app/api/admin/bedrijven/route') as { GET: (r: unknown) => Promise<Response>; POST: (r: unknown) => Promise<Response> }
const { betaaltermijnVan } = require('../lib/bedrijven/betaaltermijn-server') as typeof import('../lib/bedrijven/betaaltermijn-server')

const STORING = 'canceling statement due to statement timeout'
const ik = { userId: 'u', email: null, naam: 'Jan' }
const leeg = (x: Rij): Rij => ({ bedrijf: null, ...x })
const wereld = () => {
  const db = nepDatabank({
    bedrijven: [], diensten_catalogus: [],
    contracts: [leeg({ id: 'c' })], te_classificeren: [{ id: 'v', tabel: 'contracts', rij_id: 'c', veld: 'bedrijf', opgelost_op: null }],
    invoices: [leeg({ id: 'f1', contract_id: 'c' }), { id: 'f2', contract_id: 'c', bedrijf: 'nextgenmedia' }, leeg({ id: 'f3', contract_id: 'ander' })],
    recurring_invoices: [leeg({ id: 'r', contract_id: 'c' })], invoice_lines: [leeg({ id: 'l', contract_id: 'c' })],
  })
  // Zoals de trigger in de databank: heeft het contract een bedrijf, dan is de vraag beantwoord.
  const van = db.from.bind(db)
  db.from = (tabel: string) => {
    if (tabel === 'te_classificeren' && db.tabellen.contracts[0].bedrijf) db.tabellen.te_classificeren[0].opgelost_op ??= '2026-12-20T10:00:00Z'
    return van(tabel)
  }
  return db
}

test('te classificeren: het aantal op het Command Center is het aantal in de lijst', async () => {
  const db = wereld()
  const vraag = (id: string, tabel: string, rij_id: string, x: Rij = {}) => ({ id, tabel, rij_id, veld: 'bedrijf', opgelost_op: null, aangemaakt_op: '2026-12-20T10:00:00Z', ...x })
  db.tabellen.te_classificeren = [vraag('v', 'contracts', 'c'), vraag('w', 'invoices', 'f1'), vraag('x', 'invoices', 'f1', { veld: 'dienst' }),
    // Verwijderd, al beantwoord, of een soort dat de app niet kent: niets om te beslissen.
    vraag('y', 'contracts', 'weg'), vraag('z', 'invoices', 'f3', { opgelost_op: '2026-12-21T10:00:00Z' }), vraag('q', 'onbekend', 'c')]
  assert.deepEqual([await aantalTeClassificeren(db as never), (await klassificatieLijst(db as never)).length], [3, 3])
  db.fout = (t) => (t === 'invoices' ? STORING : undefined)
  assert.equal(await aantalTeClassificeren(db as never), 0)
})

test('een bedrijf kiezen: mislukt een van de stappen, dan blijft de vraag open en maakt opnieuw kiezen het af', async () => {
  for (const stuk of ['invoices', 'recurring_invoices', 'invoice_lines', 'contracts']) {
    const db = wereld()
    const kies = () => klassificeer(db as never, 'v', 'nextgensolutions', ik)
    db.fout = (t, s) => (t === stuk && s === 'update' ? STORING : undefined)
    assert.equal((await kies()).ok, false, stuk)
    assert.equal(db.tabellen.contracts[0].bedrijf, null, stuk)
    assert.equal(db.tabellen.te_classificeren[0].opgelost_op, null, stuk)
    db.fout = null
    assert.deepEqual(await kies(), { ok: true })
    const bedrijf = (t: string) => db.tabellen[t].map((r) => r.bedrijf)
    assert.deepEqual([bedrijf('contracts'), bedrijf('invoices'), bedrijf('recurring_invoices'), bedrijf('invoice_lines')],
      [['nextgensolutions'], ['nextgensolutions', 'nextgenmedia', null], ['nextgensolutions'], ['nextgensolutions']], stuk)
  }
})

test('een dienst kiezen voor een contract of factuur zonder bedrijf: wat ervan afhangt krijgt het bedrijf én de dienst', async () => {
  const MEE = ['invoices', 'recurring_invoices', 'invoice_lines']
  for (const stuk of [null, ...MEE, 'contracts']) {
    const db = wereld()
    db.tabellen.te_classificeren[0].veld = 'dienst'
    db.tabellen.invoice_lines.push(leeg({ id: 'los', invoice_id: 'f3' }))
    db.tabellen.invoice_costs = [leeg({ id: 'kost', invoice_id: 'f3' })]
    // Zoals de triggers in de databank: wie een bedrijf krijgt en nog geen dienst heeft, neemt de dienst over die op dat moment op de factuur of het contract staat.
    const alle = () => MEE.flatMap((t) => db.tabellen[t])
    const dienstVan = (t: string, id: unknown) => db.tabellen[t].find((x) => x.id === id)?.dienst
    const gehad = new Set(alle().filter((r) => r.bedrijf))
    db.voor = () => { for (const r of alle()) if (r.bedrijf && !gehad.has(r)) { gehad.add(r); r.dienst ??= dienstVan('invoices', r.invoice_id) ?? dienstVan('contracts', r.contract_id) ?? null } }
    const kies = () => klassificeer(db as never, 'v', 'ai_automatisatie', ik)
    if (stuk) {
      db.fout = (t, s) => (t === stuk && s === 'update' ? STORING : undefined)
      assert.equal((await kies()).ok, false, stuk)
      assert.deepEqual([db.tabellen.contracts[0].bedrijf, db.tabellen.te_classificeren[0].opgelost_op], [null, null], stuk)
      db.fout = null
    }
    assert.deepEqual(await kies(), { ok: true })
    const stand = (t: string) => db.tabellen[t].map((r) => `${r.id}: ${r.bedrijf ?? '-'}, ${r.dienst ?? '-'}`)
    const beide = 'nextgensolutions, ai_automatisatie'
    assert.deepEqual([stand('contracts'), stand('invoices'), stand('recurring_invoices'), stand('invoice_lines')],
      [[`c: ${beide}`], [`f1: ${beide}`, 'f2: nextgenmedia, -', 'f3: -, -'], [`r: ${beide}`], [`l: ${beide}`, 'los: -, -']], String(stuk))
    // Een factuur geeft ze door aan haar regels; een kost heeft geen dienst, enkel een bedrijf.
    assert.deepEqual(await zetBedrijfOfDienst(db as never, 'invoices', 'f3', 'dienst', 'ai_automatisatie', ik), { ok: true })
    assert.deepEqual([stand('invoices')[2], stand('invoice_lines')[1], db.tabellen.invoice_costs], [`f3: ${beide}`, `los: ${beide}`, [{ id: 'kost', invoice_id: 'f3', bedrijf: 'nextgensolutions' }]])
  }
})

test('betaaltermijn: van het bedrijf, anders de algemene; een mislukte lezing geeft een fout en geen andere termijn', async () => {
  const db = nepDatabank({
    app_settings: [{ key: 'facturatie', value: { betalingstermijn_dagen: 21 } }],
    bedrijven: [{ slug: 'nextgensolutions', betaaltermijn_dagen: 14 }, { slug: 'nextgenmedia', betaaltermijn_dagen: null }],
  })
  const termijn = (bedrijf: string | null, standaard?: number) => betaaltermijnVan(db as never, bedrijf, standaard)
  assert.deepEqual([await termijn('nextgensolutions'), await termijn('nextgenmedia'), await termijn(null), await termijn('nextgenmedia', 45)], [14, 21, 21, 45])
  for (const tabel of ['app_settings', 'bedrijven']) {
    db.fout = (t) => (t === tabel ? STORING : undefined)
    await assert.rejects(termijn('nextgensolutions'), /timeout/, tabel)
  }
  // Een databank zonder die kolom: de algemene termijn, zoals vroeger.
  db.fout = (t) => (t === 'bedrijven' ? 'column bedrijven.betaaltermijn_dagen does not exist' : undefined)
  assert.equal(await termijn('nextgensolutions'), 21)
})

test('Instellingen → Diensten: niet te lezen is een fout, want de standaard zou bij het bewaren over de echte gegevens komen', async () => {
  const db = routeDb = nepDatabank({
    bedrijven: [{ slug: 'nextgenmedia', naam: 'NextGenMedia', handelsnaam: 'NextGenMedia', website: 'voorbeeld.test', betaaltermijn_dagen: 30, volgorde: 1 }],
    diensten_catalogus: [{ slug: 'seo', naam: 'SEO', bedrijf: 'nextgenmedia', parent_slug: null, volgorde: 1, min_prijs: 500, min_marge_pct: null }],
  })
  const haal = async (vraag = '?deliverables=1') => { const r = await route.GET({ nextUrl: new URL(`http://x.test/${vraag}`) }); return { status: r.status, ...(await r.json()) } }
  vergeetCatalogus()
  db.fout = (t) => (t === 'diensten_catalogus' ? STORING : undefined)
  const mis = await haal()
  assert.deepEqual([mis.status, mis.catalogus], [500, undefined])
  assert.match(mis.error, /niet geladen/)
  // Keuzelijsten elders blijven werken met de standaard.
  assert.ok((await haal('')).catalogus.diensten.length > 5)
  db.fout = null
  const goed = await haal()
  assert.deepEqual([goed.status, goed.catalogus.bedrijven[0].website, goed.catalogus.diensten[0].min_prijs], [200, 'voorbeeld.test', 500])
  // Bewaard, maar daarna even niet te lezen: gelukt, zonder de standaard erbij (het scherm laadt dan zelf opnieuw).
  const bewaar = async () => (await route.POST({ json: async () => ({ actie: 'bedrijf', slug: 'nextgenmedia', invoer: { ...goed.catalogus.bedrijven[0], website: 'nieuw.test' } }) })).json()
  let n = 0
  db.fout = (t, s) => (t === 'bedrijven' && s === 'select' && ++n === 2 ? STORING : undefined)
  assert.deepEqual(await bewaar(), { ok: true })
  assert.equal(db.tabellen.bedrijven[0].website, 'nieuw.test')
  assert.equal((await bewaar()).catalogus.bedrijven[0].website, 'nieuw.test')
})
