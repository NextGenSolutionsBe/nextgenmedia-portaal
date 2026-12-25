/**
 * Projecten en uren als de databank even niet antwoordt of iets weigert: geen "gestopt" terwijl de timer
 * loopt, geen uren zonder persoon, geen uur twee keer op een factuur en geen tweede kaart of project.
 * Draaien: npx tsx --test tests/stille-fouten-uitvoering.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
let bank: any
const M = Module as any, vorige = M._load
const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => bank, requireStaff: async () => ({ id: 'u1', email: null }) },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => ({ role: 'admin', naam: 'Jan Voorbeeld', email: null, modules: [] }) },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null, magKlantKoppelen: async () => true },
}
M._load = function (req: string, parent: unknown, isMain: boolean) { return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain) }
const T = require('../lib/uitvoering/tijd-server') as typeof import('../lib/uitvoering/tijd-server')
const S = require('../lib/uitvoering/server') as typeof import('../lib/uitvoering/server')
const W = require('../lib/uitvoering/werk-server') as typeof import('../lib/uitvoering/werk-server')
const { NextRequest } = require('next/server') as typeof import('next/server')
const { POST } = require('../app/api/admin/projecten/route') as typeof import('../app/api/admin/projecten/route')
/* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */

const STORING = 'canceling statement due to statement timeout'
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [KAART, KAART2, OPDRACHT, KLANT, CONTRACT, FACTUUR, TAAK, BIJLAGE] = [1, 2, 3, 4, 5, 6, 7, 8].map(U)
const ik = { userId: 'u1', email: null, naam: 'Jan', zaakvoerder: true }
const maand = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 7)
const kaart = (over: Rij = {}): Rij => ({ id: KAART, titel: 'Software', klant_naam: 'Bakkerij Voorbeeld', bedrijf: 'nextgensolutions', soort: 'audit', client_id: KLANT, contract_id: null, opdracht_id: null, wie: [], facturatie_soort: 'vast', uurtarief: null, projectwaarde: null, briefing: 'Bouw de koppeling.', briefing_json: null, ...over })
const pipelinekaart = (over: Rij = {}): Rij => ({ id: OPDRACHT, titel: 'Automatisatie', klant_vrij: null, client_id: KLANT, contract_id: null, ngs_deal_id: null, merk: 'nextgensolutions', bedrijf: 'nextgensolutions', diensten: [], verantwoordelijke: 'Marco', status: 'bezig', ...over })
const uur = (id: string, over: Rij = {}): Rij => ({ id, kaart_id: KAART, user_id: 'u1', datum: `${maand}-01`, minuten: 60, factuur_id: null, factureerbaar: true, bron: 'hand', wie_naam: 'Jan Voorbeeld', start_op: null, eind_op: null, verwijderd_op: null, ...over })
const loopt = () => uur('t1', { bron: 'timer', minuten: null, start_op: new Date(Date.now() - 3_600_000).toISOString(), notitie: 'Export gebouwd' })
const zet = (tabellen: Record<string, Rij[]>) => { bank = nepDatabank({ personeel: [{ id: 'p1', voornaam: 'Jan', achternaam: 'Voorbeeld', email: null, auth_user_id: 'u1', actief: true }], clients: [{ id: KLANT, company_name: 'Bakkerij Voorbeeld' }], ...tabellen }) }
const mislukt = (tabel: string, soort = 'select') => { bank.schrijf = []; bank.fout = (t: string, s: string) => (t === tabel && s === soort ? STORING : undefined) }
const goed = () => { bank.fout = null }
const t = (naam: string): Rij[] => bank.tabellen[naam] ?? []
beforeEach(() => { console.warn = () => {}; console.error = () => {} })

test('timer stoppen terwijl de uren niet te lezen zijn: een fout, en daarna kan het nog', async () => {
  zet({ uitvoering_kaarten: [kaart()], project_uren: [loopt()] })
  mislukt('project_uren')
  await assert.rejects(T.stopTimer(bank, ik, undefined, 'Export gebouwd en getest'), /timeout/)
  assert.equal(t('project_uren')[0].eind_op, null)
  goed()
  assert.equal((await T.stopTimer(bank, ik, undefined, 'Export gebouwd en getest'))?.minuten, 60)
  assert.equal(t('project_uren')[0].notitie, 'Export gebouwd en getest')
})

test('starten of uren toevoegen zonder Personeel te kunnen lezen: niets geschreven, de vorige timer loopt door', async () => {
  zet({ uitvoering_kaarten: [kaart(), kaart({ id: KAART2 })], project_uren: [loopt()] })
  mislukt('personeel')
  await assert.rejects(T.startTimer(bank, KAART2, ik), /timeout/)
  await assert.rejects(T.handUren(bank, KAART2, { datum: `${maand}-01`, duur: '1u', minuten: 60 }, ik), /timeout/)
  assert.deepEqual(bank.schrijf, [])
  assert.equal(t('project_uren')[0].eind_op, null)
  goed()
  assert.equal((await T.startTimer(bank, KAART2, ik)).gestopt?.minuten, 60)
  assert.deepEqual(t('project_uren').map((r) => [r.kaart_id, r.personeel_id ?? null]), [[KAART, null], [KAART2, 'p1']])
})

const uurproject = (over: Rij = {}) => kaart({ facturatie_soort: 'uren', uurtarief: 100, ...over })
test('maanditem met uren: zonder de pipelinekaart te lezen wordt er niets gemaakt', async () => {
  zet({ uitvoering_kaarten: [uurproject({ client_id: 'andere', opdracht_id: OPDRACHT })], opdrachten: [pipelinekaart({ contract_id: CONTRACT })], project_uren: [uur('a')] })
  mislukt('opdrachten')
  await assert.rejects(T.syncUrenFacturen(bank, KAART, 'Test'), /timeout/)
  assert.deepEqual(bank.schrijf, [])
  goed()
  await T.syncUrenFacturen(bank, KAART, 'Test')
  assert.equal(t('invoices')[0].contract_id, CONTRACT)
})

test('maanditem dat er staat zonder koppeling: dezelfde uren komen nooit op een tweede item', async () => {
  const gemaakt = '2026-12-01T10:00:00.000000+00:00'
  const item = (over: Rij = {}): Rij => ({ id: FACTUUR, voorstel_sleutel: `uren:${KAART}:${maand}`, status: 'te_versturen', cancelled_at: null, amount_excl: 100, client_id: KLANT, contract_id: null, created_at: gemaakt, updated_at: gemaakt, ...over })
  const regel = (over: Rij = {}): Rij => ({ id: 'r1', invoice_id: FACTUUR, artikel: 'Uren', aantal: 1, prijs_excl: 100, btw_pct: 21, created_at: gemaakt, updated_at: gemaakt, ...over })
  zet({ uitvoering_kaarten: [uurproject()], project_uren: [uur('a'), uur('b')], invoices: [item()], project_facturen: [], invoice_lines: [regel()] })
  await T.syncUrenFacturen(bank, KAART, 'Test')
  assert.deepEqual(t('invoices').map((f) => [f.id, f.amount_excl]), [[FACTUUR, 200]])
  assert.deepEqual(t('project_uren').map((r) => r.factuur_id), [FACTUUR, FACTUUR])
  assert.equal(t('project_facturen')[0].geschreven_bedrag, 200)
  // Iemand paste het item of enkel een regel intussen zelf aan, of het is verstuurd: daar blijft de app af.
  const later = '2026-12-02T10:00:00.000000+00:00'
  for (const [over, regels] of [
    [{ updated_at: later, amount_excl: 75 }, []], [{ status: 'verstuurd' }, [regel()]],
    [{}, [regel({ artikel: 'Eigen tekst', updated_at: later })]], [{}, [regel(), regel({ id: 'r2', artikel: 'Licentie', prijs_excl: 50, created_at: later, updated_at: later })]],
  ] as [Rij, Rij[]][]) {
    zet({ uitvoering_kaarten: [uurproject()], project_uren: [uur('a'), uur('b')], invoices: [item(over)], project_facturen: [], invoice_lines: regels.map((r) => ({ ...r })) })
    await T.syncUrenFacturen(bank, KAART, 'Test')
    assert.deepEqual([t('invoices')[0].amount_excl, t('invoice_lines').filter((r) => r.invoice_id === FACTUUR)], [over.amount_excl ?? 100, regels])
  }
})

test('een uur of de regels van het maanditem niet bewaard: meteen nog een ronde, en geen uur twee keer gefactureerd', async () => {
  const sync = () => T.syncUrenFacturen(bank, KAART, 'Test')
  const eenKeer = (tabel: string, soort: string) => { let keer = 0; bank.fout = (t: string, s: string) => (t === tabel && s === soort && ++keer === 1 ? STORING : undefined) }
  zet({ uitvoering_kaarten: [uurproject()], project_uren: [uur('a', { minuten: 120 }), uur('b')], invoices: [], project_facturen: [], invoice_lines: [] })
  eenKeer('project_uren', 'update')
  await sync()
  const [item] = t('invoices')
  assert.deepEqual(t('project_uren').map((r) => r.factuur_id), [item.id, item.id])
  // Verstuurd: wat erop stond, komt nergens anders meer bij.
  Object.assign(item, { status: 'verstuurd' })
  await sync()
  assert.deepEqual(t('invoices').map((f) => f.amount_excl), [300])
  // Nieuwe regels bewaard of vorige regels weg, maar niet allebei: het item krijgt ze toch één keer.
  for (const soort of ['insert', 'delete']) {
    zet({ uitvoering_kaarten: [uurproject()], project_uren: [uur('a')], invoices: [], project_facturen: [], invoice_lines: [] })
    await sync()
    t('project_uren').push(uur('b'))
    eenKeer('invoice_lines', soort)
    await sync()
    assert.deepEqual([t('invoices').map((f) => f.amount_excl), t('invoice_lines').map((r) => [r.aantal, r.prijs_excl])], [[200], [[2, 100]]], soort)
  }
})

test('contract koppelen zonder de pipelinekaart te lezen: niets half gekoppeld', async () => {
  zet({ uitvoering_kaarten: [kaart({ opdracht_id: OPDRACHT })], opdrachten: [pipelinekaart()], contracts: [{ id: CONTRACT, title: 'Software', client_id: KLANT }] })
  mislukt('opdrachten')
  await assert.rejects(T.koppelContract(bank, KAART, CONTRACT, 'Test'), /timeout/)
  assert.deepEqual(bank.schrijf, [])
  goed()
  await T.koppelContract(bank, KAART, CONTRACT, 'Test')
  assert.deepEqual([t('uitvoering_kaarten')[0].contract_id, t('opdrachten')[0].contract_id], [CONTRACT, CONTRACT])
})

test('het blok Tijd blijft leesbaar als de timer of de pipelinekaart even niet te lezen is', async () => {
  zet({ uitvoering_kaarten: [kaart({ opdracht_id: OPDRACHT })], opdrachten: [pipelinekaart()], project_uren: [uur('a')] })
  mislukt('opdrachten')
  assert.equal((await T.laadTijd(bank, KAART, ik)).totaalMinuten, 60)
})

test('naar In uitvoering: geen tweede kaart en geen kaart zonder klant als het lezen mislukt', async () => {
  zet({ opdrachten: [pipelinekaart()], uitvoering_kaarten: [kaart({ opdracht_id: OPDRACHT })] })
  mislukt('uitvoering_kaarten')
  await assert.rejects(S.maakUitvoeringKaarten(bank, OPDRACHT, 'Test'), /timeout/)
  assert.equal(t('uitvoering_kaarten').length, 1)
  zet({ opdrachten: [pipelinekaart()], uitvoering_kaarten: [] })
  mislukt('clients')
  await assert.rejects(S.maakUitvoeringKaarten(bank, OPDRACHT, 'Test'), /timeout/)
  assert.equal(t('uitvoering_kaarten').length, 0)
  goed()
  await S.maakUitvoeringKaarten(bank, OPDRACHT, 'Test')
  assert.deepEqual(t('uitvoering_kaarten').map((k) => [k.soort, k.klant_naam]), [['kiezen', 'Bakkerij Voorbeeld']])
})

test('naar In uitvoering terwijl er een kaart niet gemaakt raakt: de Pipelinekaart zegt het, en opnieuw geeft niets dubbel', async () => {
  const regels = () => t('opdracht_notities').map((n) => String(n.tekst))
  const naar = () => S.maakUitvoeringKaarten(bank, OPDRACHT, 'Test').catch(() => null)
  const wereld = () => zet({ opdrachten: [pipelinekaart({ merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: ['social_media', 'webdesign'] })], uitvoering_kaarten: [], uitvoering_notities: [], opdracht_notities: [] })
  for (const [tabel, soort, keer] of [['opdrachten', 'select', 0], ['clients', 'select', 0], ['uitvoering_kaarten', 'select', 0], ['uitvoering_kaarten', 'insert', 0], ['uitvoering_kaarten', 'insert', 2]] as const) {
    let n = 0
    wereld()
    bank.fout = (x: string, s: string) => (x === tabel && s === soort && (!keer || ++n === keer) ? STORING : undefined)
    await naar()
    assert.equal(t('uitvoering_kaarten').length, keer ? 1 : 0, `${tabel} ${soort} ${keer}`)
    assert.equal(regels().filter((r) => /kon niet gemaakt worden/.test(r)).length, 1, `${tabel} ${soort} ${keer}`)
    goed(); await naar()
    assert.deepEqual(t('uitvoering_kaarten').map((k) => k.soort).sort(), ['social_media', 'webdesign'])
  }
  wereld(); await naar()
  assert.equal(regels().length, 1)
  assert.match(regels()[0], /^Staat nu ook op Projecten/)
  // Het bord van Solutions maakt wat ontbreekt bij elk openen: daar komt geen regel van op de kaart.
  zet({ opdrachten: [pipelinekaart()], uitvoering_kaarten: [], opdracht_notities: [] })
  mislukt('clients')
  await S.laadBord(bank, 'nextgensolutions', {})
  assert.deepEqual(regels(), [])
})

test('taak voor een collega: lukt het lezen van de personen niet, dan geen taak voor niemand', async () => {
  zet({ ag_personen: [{ id: U(20), naam: 'An Peeters', email: null, user_id: 'u2', actief: true }], ag_items: [], ag_toegewezen: [], sales_pipelines: [{ key: 'nextgensolutions', ag_lijst_id: U(21) }], ag_lijsten: [{ id: U(21), verwijderd_op: null }] })
  const maak = () => W.nieuweTaak(bank, { soort: 'kaart', id: KAART }, { titel: 'Koppeling testen', deadline: null, wie: ['An Peeters'] }, { bedrijf: 'nextgensolutions', client_id: null, klant: null, door: 'Jan' })
  mislukt('ag_personen')
  await assert.rejects(maak(), /personen konden niet gelezen/)
  assert.equal(t('ag_items').length, 0)
  goed()
  await maak()
  assert.deepEqual(t('ag_toegewezen').map((r) => r.persoon_id), [U(20)])
})

test('nieuw project: klant niet te lezen = geen project; facturatie geweigerd = één project met een waarschuwing', async () => {
  const maak = () => POST(new NextRequest('http://app.test/api/admin/projecten', { method: 'POST', body: JSON.stringify({ actie: 'nieuw', bedrijf: 'solutions', soort: 'audit', titel: 'Audit', client_id: KLANT, deadline: null, facturatie_soort: 'uren', uurtarief: 95 }) }))
  zet({ uitvoering_kaarten: [], uitvoering_notities: [] })
  mislukt('clients')
  assert.equal((await maak()).status, 500)
  assert.equal(t('uitvoering_kaarten').length, 0)
  mislukt('uitvoering_kaarten', 'update')
  const r = await maak()
  assert.equal(r.status, 200)
  assert.match((await r.json()).waarschuwing, /facturatie .* kon niet bewaard worden/)
  assert.deepEqual(t('uitvoering_kaarten').map((k) => k.client_id), [KLANT])
  zet({ uitvoering_kaarten: [], uitvoering_notities: [] })
  assert.equal('waarschuwing' in await (await maak()).json(), false)
  assert.equal(t('uitvoering_kaarten')[0].uurtarief, 95)
})

test('briefing, bijlage en voorstel: een fout is zichtbaar en er gaat niets half', async () => {
  zet({ uitvoering_kaarten: [kaart()], werk_bijlagen: [{ id: BIJLAGE, kaart_id: KAART, verwijderd_op: null }], opdrachten: [pipelinekaart({ voorstel_door: 'An Peeters', voorstel_briefing: 'Prijs voor twee workflows', voorstel_klaar_op: null, voorstel_taak_id: TAAK })], ag_items: [{ id: TAAK, status: 'open' }], opdracht_notities: [] })
  mislukt('uitvoering_kaarten')
  await assert.rejects(W.leesBriefing(bank, KAART), /timeout/)
  mislukt('werk_bijlagen', 'update')
  await assert.rejects(W.haalBijlageWeg(bank, { soort: 'kaart', id: KAART }, BIJLAGE), /timeout/)
  mislukt('opdrachten', 'update')
  await assert.rejects(W.voorstelKlaar(bank, OPDRACHT, true, 'An'), /timeout/)
  assert.equal(t('ag_items')[0].status, 'open')
  goed()
  assert.equal((await W.leesBriefing(bank, KAART)).briefing, 'Bouw de koppeling.')
  await W.voorstelKlaar(bank, OPDRACHT, true, 'An')
  assert.deepEqual([t('ag_items')[0].status, !!t('opdrachten')[0].voorstel_klaar_op], ['klaar', true])
})
