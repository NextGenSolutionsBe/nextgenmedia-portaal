// Instellingen die even niet te lezen zijn. Tonen (en de rechten per rol) gaat verder met wat er het laatst stond, maar wie
// iets bewaart met een bedrag, termijn, drempel of persoon uit de instellingen, krijgt een fout vóór er iets geschreven
// wordt; opnieuw proberen maakt het af.
// Uitvoeren: npx tsx --test tests/instellingen-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'node:module'
import * as React from 'react'
import { db, leegDb, rijen } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

;(globalThis as any).React = React
const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const IK = uuid(1), KLANT = uuid(2), DEAL = uuid(3), CARE = uuid(4), REEKS = uuid(5), KAART = uuid(6), CONTRACT = uuid(7), WORKFLOW = uuid(8), OPLEVERING = uuid(9), VERSIE = uuid(10), PERSOON = uuid(11)

/** Wie er ingelogd is: een zaakvoerder, of deze werknemer. */
let werknemer: object | null = null
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === 'react') return { ...laad.call(this, n, ...r), cache: (f: unknown) => f }
  if (n === 'next/cache') return { revalidatePath: () => {} }
  if (n === '@vercel/functions') return { waitUntil: () => {} }
  if (n === '@/lib/supabase/server') return { ...laad.call(this, '@/lib/supabase/admin-client', ...r), getSessionUser: async () => ({ id: IK, email: ['jan', 'voorbeeld.test'].join('@') }), getUserRole: async () => (werknemer ? 'staff' : 'admin'), getStaffRow: async () => werknemer }
  if (n === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({ ip: null, userAgent: null }) }
  if (n === '@/lib/opleveringen-toegang') return { magOpleveringZien: async () => true }
  if (n === './opmaken-client') return { OfferteOpmaken: () => null }
  return laad.call(this, n, ...r)
}
const admin = () => (require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')).createAdminSupabaseClient() as any
const { leesInstellingen, magIk } = require('../lib/instellingen/laden') as typeof import('../lib/instellingen/laden')
const { standaardInstellingen } = require('../lib/instellingen/model') as typeof import('../lib/instellingen/model')

/** De instellingen zoals iemand ze aanpaste: overal iets anders dan de beginwaarde. */
const WERKING = {
  beslissen: { groot_vanaf: 300, groot_vanaf_bevestigd: true }, weekoverleg: { dag: 2, van: '10:00', duur_min: 60, reeks_id: REEKS },
  verkoop: { audit_basis: 900, audit_per_proces: 100 }, prijzen: { andere_uurprijs: 200, afronding: 1 }, opleveringen: { bewaar_dagen: 14 },
  care: { pakketten: [{ key: 'basis', prijs: 77, reactie_werkuren: 2 }], migratie_vanaf: 333 },
}
const std = standaardInstellingen()
/** De zoveelste lezing van de instellingen mislukt, één keer. */
const hapering = (welke = 1) => { let n = 0; db.leesfout = (t) => (t === 'app_settings' && ++n === welke ? { code: '57014', message: 'canceling statement due to statement timeout' } : null) }
const NIET_GELEZEN = /instellingen konden even niet gelezen worden/
const ik = { userId: IK, email: null, naam: 'Jan', isAdmin: true } as any

beforeEach(() => {
  leegDb(); werknemer = null; console.error = () => {}; console.warn = () => {}
  rijen('app_settings').push(
    { key: 'werking', value: WERKING }, { key: 'facturatie', value: { standaard_btw_pct: 6 } },
    { key: 'vesting_vennoten', value: { bram: { user_ids: [IK] } } }, { key: 'organisatie', value: { planning_persoon: 'An' } },
  )
  rijen('ag_personen').push({ id: PERSOON, user_id: IK, naam: 'An Voorbeeld', actief: true }, { id: 'p2', user_id: KLANT, naam: std.organisatie.planning_persoon, actief: true })
  rijen('ag_reeksen').push({ id: REEKS, titel: 'Weekoverleg', dagen: [1], verwijderd_op: null })
  rijen('ngs_deals').push({ id: DEAL, bedrijf: 'Voorbeeld', fase: 'opvolgen', beslist_alleen: true, client_id: KLANT, audit_prijs: 1000, processen: 2, created_at: '2026-12-01T10:00:00Z', verwijderd_op: null })
  rijen('ngs_workflows').push({ id: WORKFLOW, deal_id: DEAL, naam: 'Offertes', soort: 'andere_waarde', geschatte_uren: 10, prijs: 5, prijs_reden: 'eigen prijs', verwijderd_op: null })
  rijen('ngs_care').push({ id: CARE, client_id: KLANT, naam: 'Offertes', pakket: 'basis', reeks_id: null, gearchiveerd_op: null })
  rijen('contracts').push({ id: CONTRACT, client_id: KLANT, signed_at: '2026-12-01T10:00:00Z', ngs_deal_id: null })
  rijen('uitvoering_kaarten').push({ id: KAART, titel: 'Software', klant_naam: 'Voorbeeld', bedrijf: 'nextgensolutions', client_id: KLANT, contract_id: null, opdracht_id: null, wie: [], facturatie_soort: 'uren', uurtarief: 95, projectwaarde: null })
  rijen('project_uren').push({ id: 'u1', kaart_id: KAART, datum: '2026-11-02', minuten: 60, factuur_id: null, factureerbaar: true, bron: 'hand', wie_naam: 'Jan', start_op: null, eind_op: null, verwijderd_op: null })
  rijen('oplevering_versies').push({ id: VERSIE, oplevering_id: OPLEVERING, gepubliceerd_op: '2026-12-01T10:00:00Z', verwijderd_op: null, verloopt_op: '2026-12-04T10:00:00Z' })
  rijen('opleveringen').push({ id: OPLEVERING })
  rijen('ag_mappen').push({ id: 'map', client_id: KLANT, parent_id: null, naam: 'Voorbeeld', verwijderd_op: null }); rijen('ag_lijsten').push({ id: 'lijst', map_id: 'map', naam: 'Contentkalender', verwijderd_op: null })
  rijen('social_content_items').push({ id: 'post', client_id: KLANT, title: 'Post', content_type: 'post', platforms: ['meta'], status: 'approved', planned_date: '2099-01-10' })
})

// Deze test staat eerst: er is dan nog niets gelezen.
test('de instellingen lezen: tonen valt terug op wat er het laatst stond, pas zonder op de beginwaarden, en een storing zet niemand buiten', async () => {
  hapering(); assert.deepEqual(await leesInstellingen(), std)
  hapering(); assert.ok(await magIk('invoices', 'bekijken'))
  const gelezen = await leesInstellingen()
  assert.equal(gelezen.werking.beslissen.groot_vanaf, 300)
  hapering(); assert.deepEqual(await leesInstellingen(), gelezen)
  hapering(); await assert.rejects(leesInstellingen(true), NIET_GELEZEN)
  assert.equal((await leesInstellingen(true)).werking.beslissen.groot_vanaf, 300)
})

test('de rechten van een rol die je inperkte, blijven ingeperkt als de instellingen even niet te lezen zijn', async () => {
  werknemer = { id: 'jo', name: 'Jo Voorbeeld', active: true, permissions: ['invoices'], rol: 'medewerker' }
  rijen('app_settings').push({ key: 'rechten', value: { medewerker: { invoices: ['bekijken'] } } })
  const mag = async () => [!!(await magIk('invoices', 'bekijken')), !!(await magIk('invoices', 'aanpassen'))]
  assert.deepEqual(await mag(), [true, false])
  db.leesfout = (t) => (t === 'app_settings' ? { code: '57014', message: 'canceling statement due to statement timeout' } : null)
  assert.deepEqual(await mag(), [true, false])
  werknemer = null
  assert.deepEqual(await mag(), [true, true], 'een zaakvoerder altijd')
})

/** Wat er bewaart met een waarde uit de instellingen: [wat, de actie, wat er daarna staat, de zoveelste lezing]. */
const nieuweFactuur = (sleutel: string) => rijen('invoices').filter((f) => String(f.voorstel_sleutel ?? '').startsWith(sleutel)).map((f) => f.vat_pct)
const ngs = () => require('../lib/ngs/server') as typeof import('../lib/ngs/server')
const ritme = () => require('../lib/ritme/server') as typeof import('../lib/ritme/server')
const care = (actie: string, b: object = {}) => (require('../lib/ngs/care-server') as typeof import('../lib/ngs/care-server')).careActie(admin(), { id: CARE, actie, ...b }, 'Jan')
const GEVALLEN: [string, () => Promise<unknown>, () => unknown, unknown, number?][] = [
  ['het vaste moment van het weekoverleg: hetzelfde blok, en al de rest van de werking blijft staan', () => ritme().zetVastMoment(admin(), ik),
    () => { const w = rijen('app_settings').find((r) => r.key === 'werking')!.value; return [rijen('ag_reeksen').map((r) => [r.id, r.dagen]), w.beslissen.groot_vanaf, w.care.pakketten[0].prijs, w.weekoverleg.reeks_id] }, [[[REEKS, [2]]], 300, 77, REEKS]],
  ['een beslissing boven de drempel is voor de drie', () => ritme().beslissingActie(admin(), { actie: 'beslissing.nieuw', titel: 'Nieuwe camera', domein: 'marketing', bedrag: '500', uitleg: 'De oude is stuk' }, { ...ik, naam: std.werking.domeinen.marketing }),
    () => rijen('ritme_beslissingen').map((r) => [r.grootte, r.status]), [['groot', 'open']]],
  ['de auditprijs bij Naar Audit', () => ngs().verplaatsDeal(admin(), DEAL, { naar: 'audit', processen: 2, audit_contract_id: CONTRACT, auditdag_op: '2027-01-11', presentatie_op: '2027-01-15' }, 'Jan'),
    () => [rijen('ngs_deals')[0].fase, rijen('ngs_deals')[0].audit_prijs, rijen('contracts')[0].ngs_deal_id, nieuweFactuur('ngs-audit:')], ['audit', 1100, DEAL, [6]]],
  ['de btw op de auditfactuur', () => (require('../lib/ngs/facturatie-server') as typeof import('../lib/ngs/facturatie-server')).maakAuditFactuur(admin(), DEAL, 'Jan'), () => nieuweFactuur('ngs-audit:'), [6]],
  ['de prijs van een workflow uit de formule', () => (require('../lib/ngs/audit-server') as typeof import('../lib/ngs/audit-server')).rapportActie(admin(), { deal: DEAL, actie: 'workflow.wijzig', id: WORKFLOW, prijs: null }, 'Jan'),
    () => [rijen('ngs_workflows')[0].prijs, rijen('ngs_workflows')[0].prijs_reden], [2000, null]],
  ['de prijs van een Care-pakket', () => care('care.pakket', { pakket: 'basis' }), () => rijen('ngs_care')[0].maandbedrag, 77],
  ...[1, 2].map((welke): [string, () => Promise<unknown>, () => unknown, unknown, number] => [`de ${['prijs van', 'btw op'][welke - 1]} de Care-factuur`, () => care('care.factuur', { start_maand: '2027-01' }), () => rijen('recurring_invoices').map((r) => [r.amount_excl, r.vat_pct]), [[77, 6]], welke]),
  ['de deadline van een supportvraag', () => care('care.support', { vraag: 'Werkt niet', binnen_op: '2026-12-21T09:00:00Z' }), () => rijen('ngs_care_support').map((r) => r.deadline), ['2026-12-21T11:00:00.000Z']],
  ['een taak uit de contentkalender', () => (require('../lib/content/agenda-sync-server') as typeof import('../lib/content/agenda-sync-server')).syncContentNaarAgenda(admin(), KLANT), () => rijen('ag_toegewezen').map((r) => r.persoon_id), [PERSOON]],
  ['de btw op de uren van een maand', () => (require('../lib/uitvoering/tijd-server') as typeof import('../lib/uitvoering/tijd-server')).syncUrenFacturen(admin(), KAART, 'Jan'), () => nieuweFactuur(`uren:${KAART}`), [6]],
]
for (const [wat, doe, stand, verwacht, welke] of GEVALLEN) test(`${wat}: niets op de beginwaarden, opnieuw proberen maakt het af`, async () => {
  hapering(welke)
  await assert.rejects(doe(), NIET_GELEZEN)
  assert.deepEqual(db.geschreven, [])
  await doe()
  assert.deepEqual(await stand(), verwacht)
})

test('Care: wat de instellingen niet nodig heeft, werkt gewoon door', async () => {
  hapering()
  await care('care.overdracht', { stap: 'vercel' })
  assert.ok(rijen('ngs_care')[0].overdracht.vercel)
})

test('auditrapport: wat de prijzen niet nodig heeft, werkt gewoon door', async () => {
  const rapport = (b: object) => (require('../lib/ngs/audit-server') as typeof import('../lib/ngs/audit-server')).rapportActie(admin(), { deal: DEAL, ...b }, 'Jan')
  hapering(); await rapport({ actie: 'notities', audit_notities: 'Offertes opmaken: 5 uur per week' })
  hapering(); await rapport({ actie: 'workflow.andere', naam: 'Klantenportaal' })
  hapering(); await rapport({ actie: 'workflow.weg', id: WORKFLOW })
  assert.equal(rijen('ngs_deals')[0].audit_notities, 'Offertes opmaken: 5 uur per week')
  assert.deepEqual(rijen('ngs_workflows').map((w) => [w.naam, !!w.verwijderd_op]), [['Offertes', true], ['Klantenportaal', false]])
})

test('een oplevering verlengen: nooit een andere termijn dan ingesteld', async () => {
  const { PATCH } = require('../app/api/admin/opleveringen/[id]/versies/[vid]/route') as { PATCH: (r: any, p: any) => Promise<Response> }
  const verleng = () => PATCH(new Request('http://x.test', { method: 'PATCH', body: JSON.stringify({ verleng: true }) }), { params: Promise.resolve({ id: OPLEVERING, vid: VERSIE }) })
  hapering(2) // de eerste lezing is voor de rechten
  const r = await verleng()
  assert.deepEqual([r.status, NIET_GELEZEN.test((await r.json() as any).error), rijen('oplevering_versies')[0].verloopt_op], [500, true, '2026-12-04T10:00:00Z'])
  assert.equal((await verleng()).status, 200)
  assert.equal(Math.round((Date.parse(rijen('oplevering_versies')[0].verloopt_op) - Date.now()) / 86_400_000), 14)
})

test('offerte opmaken: zonder instellingen geen knoppen met de beginprijzen', async () => {
  const { default: Pagina } = require('../app/admin/offertes/opmaken/page') as typeof import('../app/admin/offertes/opmaken/page')
  const props = async () => { const el = (await Pagina({})) as any; return [].concat(el.props.children).find((c: any) => c.props?.migratieVanaf !== undefined)!['props'] as any }
  const goed = await props()
  assert.deepEqual([goed.migratieVanaf, !!goed.media, !!goed.presets], [333, true, true])
  hapering()
  const p = await props()
  assert.deepEqual([p.migratieVanaf, p.media, p.presets], [null, null, null])
})
