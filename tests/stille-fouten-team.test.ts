/**
 * Medewerkers en rollen als de databank even niet antwoordt of iets weigert: niemand beslist of verstuurt op een gok,
 * er komt geen tweede verlof, vast gesprek of punt, en een eigen sjabloon of profiel maakt nooit plaats voor de beginversie.
 * Draaien: npx tsx --test tests/stille-fouten-team.test.ts
 */
import { U, BAAS, staat, zet, mislukt, goed, t, vraag, type Rij } from './hulp-personeel-nep'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

/* eslint-disable @typescript-eslint/no-require-imports */
const W = require('../lib/team/medewerkers-server') as typeof import('../lib/team/medewerkers-server')
const N = require('../lib/team/nakijken-server') as typeof import('../lib/team/nakijken-server')
const R = require('../lib/team/rollen-server') as typeof import('../lib/team/rollen-server')
const rollenRoute = require('../app/api/admin/instellingen/rollen/route')
const vertrekRoute = require('../app/api/admin/instellingen/medewerkers/[id]/offboarding/route')
const medewerkersRoute = require('../app/api/admin/medewerkers/route')
const leveringRoute = require('../app/api/admin/nextgensolutions/levering/route')
/* eslint-enable @typescript-eslint/no-require-imports */

const [JAN, LOGIN, CHIARA, STAFF, KLANT, AANVRAAG, REEKS, TAAK, PUNT, POST, WORKFLOW, PROJECT, VERSTUURD] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(U)
const ik = { userId: BAAS.userId, isAdmin: true, naam: BAAS.naam, email: BAAS.email }
const dag = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
const persoon = (n: number, user_id: string, naam: string): Rij => ({ id: U(n), user_id, naam, email: null, actief: true })
const wereld = (over: Record<string, Rij[]> = {}) => zet({
  user_roles: [{ user_id: BAAS.userId, role: 'admin' }, { user_id: CHIARA, role: 'admin' }],
  ag_personen: [persoon(20, BAAS.userId, BAAS.naam), persoon(21, CHIARA, 'Chiara Voorbeeld'), persoon(22, LOGIN, 'Jan Peeters')],
  personeel: [{ id: JAN, voornaam: 'Jan', achternaam: 'Peeters', auth_user_id: LOGIN, actief: true, created_at: dag(-90), een_op_een_door: CHIARA, een_op_een_reeks_id: null, verlof_goedkeurder: CHIARA, groeifase: null }],
  ...over,
})
beforeEach(() => { console.warn = () => {}; console.error = () => {} })

test('rolsjablonen: niet te lezen is een fout, nooit de beginversie in de plaats van het eigen sjabloon', async () => {
  zet({ rol_sjablonen: [{ key: 'uitvoerder_media', naam: 'Onze eigen versie', rol: 'medewerker', modules: ['agenda'], bedrijven: [], onboarding: ['Rondleiding'], startpagina: null, volgorde: 1, actief: true, standaard: true }] })
  mislukt('rol_sjablonen')
  assert.equal((await vraag(rollenRoute, 'GET')).status, 400)
  assert.equal((await vraag(rollenRoute, 'POST', { key: 'uitvoerder_media', naam: 'Nieuwe naam' })).status, 400)
  assert.deepEqual(staat.bank.schrijf, [])
  goed()
  assert.deepEqual((await vraag(rollenRoute, 'GET')).sjablonen.map((s: Rij) => s.naam), ['Onze eigen versie'])
})

test('onboarding en functieprofiel: geen dubbele stappen en geen leeg formulier als er niets te lezen valt', async () => {
  zet({ onboarding_stappen: [{ id: 's1', staff_id: STAFF, titel: 'Rondleiding', volgorde: 1 }], personeel: [{ id: JAN, functieprofiel: { doel: 'Monteren' } }] })
  mislukt('onboarding_stappen')
  await assert.rejects(R.stappenToevoegen(staat.bank, STAFF, ['Rondleiding', 'Laptop']), /timeout/)
  assert.equal(t('onboarding_stappen').length, 1)
  mislukt('personeel')
  await assert.rejects(R.functieprofielVan(staat.bank, JAN), /timeout/)
  goed()
  assert.equal(await R.stappenToevoegen(staat.bank, STAFF, ['Rondleiding', 'Laptop']), 1)
  assert.equal((await R.functieprofielVan(staat.bank, JAN))?.doel, 'Monteren')
})

test('vertrek: een agenda-abonnement dat niet ingetrokken kon worden, komt als mislukt op het scherm', async () => {
  const vertrek = () => vraag(vertrekRoute, 'POST', { ical_intrekken: true }, { id: STAFF })
  for (const [tabel, soort] of [['ag_personen', 'select'], ['ag_ical_links', 'update']] as const) {
    wereld({ staff_members: [{ id: STAFF, auth_user_id: LOGIN, active: true }], ag_ical_links: [{ id: 'l1', persoon_id: U(22), ingetrokken_op: null }] })
    mislukt(tabel, soort)
    const r = await vertrek()
    assert.deepEqual([r.status, r.mislukt, t('ag_ical_links')[0].ingetrokken_op], [200, true, null], tabel)
  }
  goed()
  assert.equal((await vertrek()).mislukt, false)
  assert.ok(t('ag_ical_links')[0].ingetrokken_op)
})

test('nakijken goedkeuren: is niet te lezen wie de zaakvoerders zijn, dan beslist niemand in de plaats van een ander', async () => {
  const keur = () => W.beoordeel(staat.bank, ik, { id: AANVRAAG, goedkeuren: true })
  for (const tabel of ['user_roles', 'ag_personen']) {
    wereld({ nakijk_aanvragen: [{ id: AANVRAAG, soort: 'media_content', ref: 'x', titel: 'Kalender', status: 'wacht', aanvrager_user_id: LOGIN, aanvrager_naam: 'Jan' }] })
    mislukt(tabel)
    await assert.rejects(keur(), /timeout/, tabel)
    assert.equal(t('nakijk_aanvragen')[0].status, 'wacht', tabel)
  }
  goed()
  await assert.rejects(keur(), /Chiara keurt dit goed/)
})

test('eerst ter controle: niet kunnen nakijken laat niets naar de klant vertrekken', async () => {
  // Vijf keer goedgekeurd, daarna zette een zaakvoerder de teller terug: het nakijken begint opnieuw.
  const goedgekeurd = [1, 2, 3, 4, 5].map((n) => ({ id: U(30 + n), soort: 'media_content', ref: `oud:${n}`, aanvrager_user_id: LOGIN, status: 'goedgekeurd', beoordeeld_op: dag(-20), created_at: dag(-21) }))
  const post = { id: POST, client_id: KLANT, planned_date: '2027-01-12' }
  const naarKlant = () => N.contentControle(staat.bank, LOGIN, POST)
  for (const tabel of ['nakijk_aanvragen', 'nakijk_terugzettingen']) {
    wereld({ nakijk_aanvragen: goedgekeurd, nakijk_terugzettingen: [{ auth_user_id: LOGIN, soort: 'media_content', created_at: dag(-10) }], social_content_items: [post], clients: [{ id: KLANT, company_name: 'Bakkerij Test' }] })
    mislukt(tabel)
    assert.equal((await naarKlant())?.status, 409, tabel)
  }
  mislukt('social_content_items')
  await assert.rejects(naarKlant(), /timeout/)
  goed()
  assert.equal((await naarKlant())?.body.controle?.ref, `content:${KLANT}:2027-01`)
  t('nakijk_terugzettingen').length = 0
  assert.equal(await naarKlant(), null)
})

test('video van een workflow: de mail is al weg, dus niet kunnen nakijken houdt "bij de klant" niet tegen, een echte controle wel', async () => {
  const solutions = () => {
    wereld({ ngs_workflows: [{ id: WORKFLOW, project_id: PROJECT, deal_id: null, naam: 'Offertes', fase: 'oplevering', verwijderd_op: null }], ngs_projecten: [{ id: PROJECT, client_id: KLANT }], email_messages: [{ id: VERSTUURD, status: 'sent', kind: 'ngs_workflow', to_client_id: KLANT }] })
    staat.gebruiker = { id: LOGIN, email: null }
  }
  const naMail = async (email_id = VERSTUURD) => [(await vraag(leveringRoute, 'POST', { actie: 'wf.video_gestuurd', workflow: WORKFLOW, email_id })).status, !!t('ngs_workflows')[0].video_gestuurd_op]
  for (const tabel of ['user_roles', 'personeel', 'nakijk_aanvragen']) {
    solutions(); mislukt(tabel)
    assert.deepEqual(await naMail(POST), [400, false], `${tabel}: enkel na een mail die echt vertrok`)
    assert.deepEqual(await naMail(), [200, true], tabel)
  }
  // Wel te lezen: Jan wordt nog nagekeken, en staat het al ter controle, dan wacht het daarop.
  solutions()
  assert.deepEqual(await naMail(), [409, false])
  t('nakijk_aanvragen').push({ id: AANVRAAG, soort: 'solutions_oplevering', ref: `workflow:${WORKFLOW}`, status: 'wacht', aanvrager_user_id: LOGIN, created_at: dag(-1) })
  assert.deepEqual(await naMail(), [409, false])
  t('nakijk_aanvragen')[0].status = 'goedgekeurd'
  assert.deepEqual(await naMail(), [200, true])
})

test('verlof: geen tweede aanvraag voor dezelfde dagen en nooit een aanvraag zonder haar goedkeurder', async () => {
  const van = dag(40).slice(0, 10)
  const lopend = { id: 'a1', personeel_id: JAN, soort: 'verlof', status: 'aangevraagd', van, tot: van }
  const aanvraag = () => W.vraagVerlof(staat.bank, { id: JAN, voornaam: 'Jan', auth_user_id: LOGIN }, { van, tot: van })
  for (const [tabel, al] of [['personeel_afwezigheid', [lopend]], ['personeel', []]] as const) {
    wereld({ personeel_afwezigheid: [...al] }); mislukt(tabel)
    await assert.rejects(aanvraag(), /timeout/, tabel)
    assert.equal(t('personeel_afwezigheid').length, al.length, tabel)
  }
  goed()
  await aanvraag()
  assert.equal(t('personeel_afwezigheid')[0].goedkeurder_user_id, CHIARA)
  await assert.rejects(aanvraag(), /loopt er al een aanvraag/)
})

test('vast gesprek: een blok dat niet te lezen of te koppelen is geeft geen tweede blok, en stoppen is pas gestopt als het bewaard is', async () => {
  const vast = () => W.zetVastGesprek(staat.bank, ik, { personeel: JAN, met: CHIARA, dag: 1, van: '10:00' })
  wereld({ ag_reeksen: [{ id: REEKS, verwijderd_op: null }] }); t('personeel')[0].een_op_een_reeks_id = REEKS
  mislukt('ag_reeksen')
  await assert.rejects(vast(), /timeout/)
  assert.equal(t('ag_reeksen').length, 1)
  wereld(); mislukt('personeel', 'update')
  await assert.rejects(vast(), /timeout/)
  assert.deepEqual(t('ag_reeksen').map((r) => !!r.verwijderd_op), [true])
  goed()
  assert.deepEqual([(await vast()).nieuw, (await vast()).nieuw], [true, false])
  const stop = () => W.stopVastGesprek(staat.bank, ik, JAN)
  mislukt('ag_reeksen', 'update')
  await assert.rejects(stop(), /timeout/)
  assert.ok(t('personeel')[0].een_op_een_reeks_id)
  goed(); await stop()
  assert.equal(t('personeel')[0].een_op_een_reeks_id, null)
})

test('gebroken afspraak: de hoeveelste keer het is moet zeker zijn, en de stap opnieuw zetten geeft geen tweede punt', async () => {
  const eerder = { id: U(40), ref: 'eerder', persoon_user_id: LOGIN, persoon_naam: 'Jan Peeters', titel: 'Oud', deadline: dag(-2), status: 'geregistreerd', stap: 1, stap_gedaan_op: null }
  wereld({ ag_items: [{ id: TAAK, titel: 'Montage', deadline_op: dag(-1), status: 'open', soort: 'taak' }], ag_toegewezen: [{ item_id: TAAK, persoon_id: U(22) }], gebroken_afspraken: [{ ...eerder }], een_op_een_punten: [], een_op_een: [] })
  const [v] = await W.gebrokenVoorstellen(staat.bank)
  const beslis = () => W.beslisGebroken(staat.bank, ik, { ref: v.ref, registreren: true, nieuwe_afspraak: 'Morgen om 12 uur' })
  mislukt('gebroken_afspraken', 'select', 2)
  await assert.rejects(beslis(), /timeout/)
  assert.equal(t('gebroken_afspraken').length, 1)
  goed()
  const { id, stap } = await beslis()
  assert.equal(stap, 2)
  mislukt('user_roles')
  await assert.rejects(W.zetStap(staat.bank, ik, id), /timeout/)
  assert.equal(t('een_op_een_punten').length, 0)
  mislukt('gebroken_afspraken', 'update')
  await assert.rejects(W.zetStap(staat.bank, ik, id), /timeout/)
  goed(); await W.zetStap(staat.bank, ik, id)
  assert.equal(t('een_op_een_punten').length, 1)
  // Ongedaan maken: ook dat is pas gebeurd als het bewaard is.
  for (const soort of ['select', 'delete'] as const) {
    mislukt('gebroken_afspraken', soort)
    await assert.rejects(W.maakGebrokenOngedaan(staat.bank, ik, eerder.id), /timeout/, soort)
  }
  goed(); await W.maakGebrokenOngedaan(staat.bank, ik, eerder.id)
  assert.deepEqual(t('gebroken_afspraken').map((r) => r.id), [id])
})

test('punt voor de 1-op-1: geweigerd is niet besproken', async () => {
  const besproken = () => vraag(medewerkersRoute, 'POST', { actie: 'punt.besproken', id: PUNT })
  wereld({ een_op_een_punten: [{ id: PUNT, personeel_id: JAN, besproken_op: null }] })
  mislukt('een_op_een_punten', 'update')
  assert.equal((await besproken()).status, 500)
  goed()
  assert.equal((await besproken()).status, 200)
  assert.ok(t('een_op_een_punten')[0].besproken_op)
})
