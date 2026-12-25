// NextGenSolutions: een lezing of schrijfactie die mislukt, geeft geen tweede maandreeks, geen workflow die de
// klant niet koos en geen "gelukt" terwijl er niets veranderde. Opnieuw klikken maakt het gewoon af.
// Uitvoeren: npx tsx --test tests/ngs-stille-fouten.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen, type Rij } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
import { STANDAARD_FACTURATIE } from '../lib/instellingen/model'
import { careReeksId } from '../lib/ngs/care-reeks'

const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === 'next/cache') return { revalidatePath: () => undefined }
  // `cache` bestaat enkel in de serverversie van React.
  if (n === 'react') return { ...laad.call(this, n, ...r), cache: (f: unknown) => f }
  if (n === '@/lib/audit') return { logAudit: async () => undefined }
  if (n === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ werking: STANDAARD_WERKING, facturatie: STANDAARD_FACTURATIE }) }
  return laad.call(this, n, ...r)
}
// Een telling (HEAD) kent de nagebootste databank niet.
const haal = globalThis.fetch
globalThis.fetch = (async (u: string, i?: RequestInit) => (i?.method === 'HEAD' ? new Response(null, { headers: { 'content-range': '*/1' } }) : haal(u, i))) as typeof fetch
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { careActie, CareFout } = require('../lib/ngs/care-server') as typeof import('../lib/ngs/care-server')
const { overnemenUitRapport, workflowActie, WfFout } = require('../lib/ngs/workflow-levering-server') as typeof import('../lib/ngs/workflow-levering-server')
const { dealKlant, archiveerStory, planReview } = require('../lib/ngs/levering-server') as typeof import('../lib/ngs/levering-server')
const rapport = require('../lib/ngs/rapport-link-server') as typeof import('../lib/ngs/rapport-link-server')
const { verplaatsDeal } = require('../lib/ngs/server') as typeof import('../lib/ngs/server')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [KLANT, DEAL, PROJECT, W1, W2, CARE, REEKS, STORY, PERSOON] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id)
const STORING = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
/** De zoveelste lezing van deze tabel mislukt, één keer. */
const leesStuk = (tabel: string, welke = 1) => { let n = 0; db.leesfout = (t) => (t === tabel && ++n === welke ? STORING : null) }
const schrijfStuk = (tabel: string) => { db.weiger = (t) => (t === tabel ? STORING : null) }
const heel = () => { db.leesfout = null; db.weiger = null }
const admin = () => createAdminSupabaseClient() as any
/** Een fout van de databank, geen antwoord van de app zelf. */
const storing = (e: unknown) => e instanceof Error && !(e instanceof CareFout) && !(e instanceof WfFout) && !(e instanceof rapport.RapportLinkFout) && /timeout/.test(e.message)
const wf = (wid: string, x: Rij = {}): Rij => ({ id: wid, deal_id: DEAL, project_id: null, naam: `Workflow ${wid.slice(-1)}`, prijs: null, fase: 'gepland', volgorde: 1, klant_gekozen: null, wacht_op_klant: false, wacht_dagen: 0, nazorg_calls: [], factuur_id: null, verwijderd_op: null, ...x })

beforeEach(() => {
  leegDb(); console.error = () => undefined
  rijen('clients').push({ id: KLANT, company_name: 'Bakkerij' })
  rijen('ngs_deals').push({ id: DEAL, bedrijf: 'Bakkerij', contactpersoon: 'Jan', email: null, fase: 'won', client_id: null, verwijderd_op: null, rapport_afgerond_op: '2026-12-01T10:00:00Z', rapport_getekend_op: null, rapport_getekend_via: null, rapport_akkoord_details: null })
  rijen('ngs_projecten').push({ id: PROJECT, deal_id: DEAL, client_id: null, titel: 'Bakkerij', fase: 'briefing', briefing: {}, acties: [], review_reeks_id: null, gearchiveerd_op: null })
})

test('Care-factuur: na een mislukte lezing komt er geen tweede maandreeks', async () => {
  rijen('ngs_care').push({ id: CARE, client_id: KLANT, naam: 'Robot', status: 'actief', pakket: 'basis', reeks_id: REEKS, gearchiveerd_op: null })
  rijen('recurring_invoices').push({ id: REEKS, client_id: KLANT, active: true, deleted_at: null })
  const doe = () => careActie(admin(), { actie: 'care.factuur', id: CARE }, 'Jan')
  leesStuk('recurring_invoices')
  await assert.rejects(doe(), storing)
  assert.deepEqual([rijen('recurring_invoices').length, rijen('ngs_care')[0].reeks_id], [1, REEKS])
  await assert.rejects(doe(), /staat al in Te factureren/)
})

test('naar Audit met een getekend contract: hapert het contract, dan blijft de deal staan en heet het nooit "bestaat niet"', async () => {
  const CONTRACT = id(20), deal = () => rijen('ngs_deals')[0]
  Object.assign(deal(), { fase: 'opvolgen', processen: null, beslist_alleen: true })
  rijen('contracts').push({ id: CONTRACT, client_id: KLANT, signed_at: '2026-12-01T10:00:00Z', ngs_deal_id: null })
  const doe = () => verplaatsDeal(admin(), DEAL, { naar: 'audit', processen: 2, audit_contract_id: CONTRACT, auditdag_op: '2027-01-11', presentatie_op: '2027-01-13' }, 'Jan')
  for (const stuk of [leesStuk, schrijfStuk]) {
    stuk('contracts')
    await assert.rejects(doe(), storing)
    heel()
    assert.deepEqual([deal().fase, rijen('contracts')[0].ngs_deal_id], ['opvolgen', null])
  }
  await doe()
  assert.deepEqual([deal().fase, rijen('contracts')[0].ngs_deal_id], ['audit', DEAL])
})

test('Care-factuur: een weggehaalde reeks telt niet als "staat al", ook niet na een mislukte lezing', async () => {
  const weg = careReeksId(CARE, null)
  db.uniek.recurring_invoices = [['id']]
  rijen('ngs_care').push({ id: CARE, client_id: KLANT, naam: 'Robot', status: 'actief', pakket: 'basis', reeks_id: null, gearchiveerd_op: null })
  rijen('recurring_invoices').push({ id: weg, client_id: KLANT, active: true, deleted_at: '2026-12-02T10:00:00Z' })
  const doe = () => careActie(admin(), { actie: 'care.factuur', id: CARE }, 'Jan')
  leesStuk('recurring_invoices')
  await assert.rejects(doe(), storing)
  assert.equal(rijen('ngs_care')[0].reeks_id, null)
  await doe()
  assert.equal(rijen('recurring_invoices').length, 2)
  assert.equal(rijen('ngs_care')[0].reeks_id, careReeksId(CARE, weg))
})

test('workflows overnemen: enkel wat de klant tekende, ook als de aanduiding bij het tekenen mislukte', async () => {
  Object.assign(rijen('ngs_deals')[0], { rapport_getekend_op: '2026-12-03T10:00:00Z', rapport_akkoord_details: { workflows: [{ id: W1, naam: 'Workflow 4' }] } })
  rijen('ngs_workflows').push(wf(W1), wf(W2))
  schrijfStuk('ngs_workflows')
  await assert.rejects(overnemenUitRapport(admin(), PROJECT, 'Jan'), storing)
  heel()
  assert.equal(await overnemenUitRapport(admin(), PROJECT, 'Jan'), 1)
  assert.deepEqual(rijen('ngs_workflows').map((w) => [w.project_id, w.klant_gekozen]), [[PROJECT, null], [null, false]])
  assert.equal(await overnemenUitRapport(admin(), PROJECT, 'Jan'), 0)
})

test('workflows overnemen: zonder keuze in het akkoord alles zoals vroeger, en een mislukte lezing is geen "0 workflows"', async () => {
  rijen('ngs_workflows').push(wf(W1), wf(W2, { klant_gekozen: false }))
  for (const tabel of ['ngs_projecten', 'ngs_deals']) {
    leesStuk(tabel)
    await assert.rejects(overnemenUitRapport(admin(), PROJECT, 'Jan'), storing, tabel)
  }
  assert.equal(await overnemenUitRapport(admin(), PROJECT, 'Jan'), 1)
  assert.deepEqual(rijen('ngs_workflows').map((w) => w.project_id), [PROJECT, null])
})

test('een workflow gaat niet naar Klaar als haar user stories niet te lezen zijn', async () => {
  rijen('ngs_workflows').push(wf(W1, { project_id: PROJECT, fase: 'nazorg', interface_of_logboek: true, opname_link: 'https://x.test/o', video_link: 'https://x.test/v', video_gestuurd_op: '2026-12-10T10:00:00Z' }))
  rijen('ngs_user_stories').push({ id: STORY, project_id: PROJECT, workflow_id: W1, nummer: 1, titel: 'Offerte', status: 'bouw', verwijderd_op: null })
  const klaar = () => workflowActie(admin(), { actie: 'wf.fase', workflow: W1, naar: 'klaar' }, 'Jan')
  leesStuk('ngs_user_stories')
  await assert.rejects(klaar(), storing)
  assert.equal(rijen('ngs_workflows')[0].fase, 'nazorg')
  await assert.rejects(klaar(), /Nog niet klaar: alle user stories klaar/)
  // Terug of naar een andere fase heeft de stories niet nodig.
  leesStuk('ngs_user_stories')
  assert.deepEqual(await workflowActie(admin(), { actie: 'wf.fase', workflow: W1, naar: 'bouw' }, 'Jan'), { ok: true })
})

test('de fase van het project kan niet mee: de workflow staat goed en de app zegt het', async () => {
  rijen('ngs_workflows').push(wf(W1, { project_id: PROJECT }))
  const naar = (fase: string) => workflowActie(admin(), { actie: 'wf.fase', workflow: W1, naar: fase }, 'Jan')
  schrijfStuk('ngs_projecten')
  assert.match(String((await naar('bouw')).waarschuwing), /fase van het project/)
  assert.deepEqual([rijen('ngs_workflows')[0].fase, rijen('ngs_projecten')[0].fase], ['bouw', 'briefing'])
  heel()
  assert.deepEqual(await naar('oplevering'), { ok: true })
  assert.equal(rijen('ngs_projecten')[0].fase, 'review')
})

test('een workflow met een prijs maar zonder klant: ze wordt opgeleverd en de app zegt waarom er geen factuur is', async () => {
  rijen('ngs_deals')[0].client_id = null; rijen('ngs_projecten')[0].client_id = null
  rijen('ngs_workflows').push(wf(W1, { project_id: PROJECT, fase: 'bouw', prijs: 3000 }))
  const naar = (fase: string) => workflowActie(admin(), { actie: 'wf.fase', workflow: W1, naar: fase }, 'Jan')
  assert.match(String((await naar('oplevering')).waarschuwing), /geen factuur.*geen klant/)
  assert.deepEqual([rijen('ngs_workflows')[0].fase, (rijen('invoices') ?? []).length], ['oplevering', 0])
})

test('een deal aan een klant hangen: het project eerst, dus opnieuw kiezen maakt het af', async () => {
  schrijfStuk('ngs_projecten')
  await assert.rejects(dealKlant(admin(), DEAL, KLANT, 'Jan'), storing)
  assert.equal(rijen('ngs_deals')[0].client_id, null)
  heel()
  await dealKlant(admin(), DEAL, KLANT, 'Jan')
  assert.deepEqual([rijen('ngs_deals')[0].client_id, rijen('ngs_projecten')[0].client_id], [KLANT, KLANT])
})

test('een story weghalen en een handtekening terugzetten: niet bewaard is een fout', async () => {
  rijen('ngs_user_stories').push({ id: STORY, project_id: PROJECT, nummer: 1, titel: 'Offerte', status: 'voorstel', verwijderd_op: null })
  schrijfStuk('ngs_user_stories')
  await assert.rejects(archiveerStory(admin(), PROJECT, STORY), storing)
  Object.assign(rijen('ngs_deals')[0], { fase: 'opvolgen_rapport', rapport_getekend_op: '2026-12-03T10:00:00Z', rapport_getekend_via: 'mail' })
  rijen('ngs_workflows').push(wf(W1, { klant_gekozen: true }))
  schrijfStuk('ngs_deals')
  await assert.rejects(rapport.rapportBuitenAppTerug(admin(), DEAL, 'Jan'), storing)
  assert.equal(rijen('ngs_workflows')[0].klant_gekozen, true)
  heel()
  await rapport.rapportBuitenAppTerug(admin(), DEAL, 'Jan')
  assert.deepEqual([rijen('ngs_deals')[0].rapport_getekend_op, rijen('ngs_workflows')[0].klant_gekozen], [null, null])
})

test('wekelijkse review: mislukt de tweede stap, dan maakt opnieuw inplannen geen tweede reeks', async () => {
  db.uniek.ag_reeksen = [['id']]
  rijen('ag_personen').push({ id: PERSOON, user_id: 'u' })
  schrijfStuk('ngs_projecten')
  await assert.rejects(planReview(admin(), PROJECT, { dag: 1, uur: '10:00' }, 'u'), storing)
  // Intussen weggegooid in de agenda: opnieuw inplannen zet ze er weer in, op het nieuwe uur.
  for (const r of rijen('ag_reeksen')) r.verwijderd_op = '2026-12-20T10:00:00Z'
  heel()
  await planReview(admin(), PROJECT, { dag: 2, uur: '11:00' }, 'u')
  const reeksen = rijen('ag_reeksen')
  assert.deepEqual(reeksen.map((r) => [r.van, r.tot, r.verwijderd_op]), [['11:00', '11:30', null]])
  assert.equal(rijen('ngs_projecten')[0].review_reeks_id, reeksen[0].id)
  await assert.rejects(planReview(admin(), PROJECT, { dag: 2, uur: '11:00' }, 'u'), /staat al in de agenda/)
})

test('auditrapport: zonder de instellingen geen voorstel, mail of tekenpagina met andere voorwaarden', async () => {
  rijen('app_settings').push({ key: 'werking', value: { klantcontact: { rapport_link_dagen: 21 }, juridisch: { solutions_voorwaarden: { tekst: 'Onze voorwaarden.', versie: '1' } } } })
  rijen('ngs_workflows').push(wf(W1))
  const jan = { userId: 'u', email: null, naam: 'Jan' }
  const mail = { to_email: ['jan', 'voorbeeld.test'].join('@'), subject: 'Je rapport', body: 'Beste Jan,' }
  leesStuk('app_settings')
  await assert.rejects(rapport.rapportMailVoorstel(admin(), DEAL, 'Jan'), storing)
  leesStuk('app_settings')
  await assert.rejects(rapport.verstuurRapportMail(admin(), DEAL, mail, jan), storing)
  assert.deepEqual([rijen('ngs_rapport_links').length, rijen('email_messages').length], [0, 0])
  assert.equal((await rapport.rapportMailVoorstel(admin(), DEAL, 'Jan')).dagen, 21)
  const token = (await rapport.maakRapportLink(admin(), DEAL, null, 'Jan', 21)).split('/').pop()!
  assert.equal((await rapport.rapportVanToken(admin(), token))?.rapport.voorwaarden?.versie, '1')
  leesStuk('app_settings')
  await assert.rejects(rapport.rapportVanToken(admin(), token), storing)
})
