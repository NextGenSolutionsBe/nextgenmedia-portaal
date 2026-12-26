// Mails en crons met een nagebootste databank en mailprovider: nooit twee keer, nooit op een half
// gelezen lijst, nooit een tekenlink van een andere klant (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/mail-server.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'
import { NepDb } from './hulp-nepdb'
import { DEFAULT_TEMPLATES } from '../lib/email-templates-defaults'

const adres = (n: string) => [n, 'voorbeeld.test'].join('@')
const KLANT = '11111111-1111-4111-8111-111111111111', ANDER = '22222222-2222-4222-8222-222222222222', ID = '33333333-3333-4333-8333-333333333333'

let db = new NepDb()
let mails: any[] = []
let antwoord: any = { ok: true, id: 'm1' }
let rechten = new Set<string>(['contracts', 'email'])
let ziet = true, koppelt = true
const WIE = { id: '44444444-4444-4444-8444-444444444444', email: adres('medewerker') }
/** Loopt net nadat een mail vertrok, één keer. */
let tijdens: null | (() => void) = null
const stuur = async (o: any) => { mails.push(o); await new Promise((r) => setTimeout(r, 5)); tijdens?.(); tijdens = null; return antwoord }

const nep: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, requireStaff: async () => WIE, isActiveStaff: async () => true,
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: WIE } }) }, from: db.from }),
  },
  '@/lib/email': { baseUrl: () => 'https://app.test', EMAIL_FROM: 'NextGenMedia <noreply@test>', resendKeyFor: () => undefined, sendEmail: stuur, sendEmailMetAfzenderTerugval: stuur },
  '@/lib/instellingen/laden': { magIk: async (m: string) => (rechten.has(m) ? { userId: WIE.id } : null), leesPersoon: async () => null },
  '@/lib/bedrijven/afscherming-server': { magKaartZien: async () => true, magKlantZien: async () => ziet, magRijZien: async () => ziet, magKlantKoppelen: async () => koppelt },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => null },
  '@/lib/team/nakijken-server': { workflowControle: async () => null },
  '@/lib/audit': { logAudit: async () => null, requestMeta: () => ({}) },
}
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req in nep) return nep[req]
  // React kent cache() enkel in Next zelf.
  return req === 'react' ? { ...(oud.call(this, req, parent, isMain) as object), cache: (f: unknown) => f } : oud.call(this, req, parent, isMain)
}

/* eslint-disable @typescript-eslint/no-require-imports */
const context = require('../app/api/admin/email/context/route') as typeof import('../app/api/admin/email/context/route')
const verstuur = require('../app/api/admin/email/send/route') as typeof import('../app/api/admin/email/send/route')
const kaartMail = require('../app/api/admin/opdrachten/[id]/mail/route') as typeof import('../app/api/admin/opdrachten/[id]/mail/route')
const templates = require('../app/api/admin/email/templates/route') as typeof import('../app/api/admin/email/templates/route')
const nieuws = require('../lib/nieuwsbrieven-server') as typeof import('../lib/nieuwsbrieven-server')
const personeel = require('../lib/personeel/server') as typeof import('../lib/personeel/server')
const personeelCron = require('../app/api/cron/personeel/route') as typeof import('../app/api/cron/personeel/route')
const aankoop = require('../lib/aankoopfacturen/server') as typeof import('../lib/aankoopfacturen/server')
/* eslint-enable @typescript-eslint/no-require-imports */

beforeEach(() => {
  db = new NepDb(); mails = []; antwoord = { ok: true, id: 'm1' }; ziet = true; koppelt = true; tijdens = null
  rechten = new Set(['contracts', 'email'])
  db.tabellen.clients = [{ id: KLANT, company_name: 'Bakkerij', email: adres('bakker'), archived_at: null }]
  db.uniek = { email_messages: ['verzend_sleutel'], nieuwsbrief_verzendingen: ['email'], personeel_meldingen: ['sleutel'] }
})

// ── Mailvenster: gegevens van de klant ───────────────────────────────────────
const vraag = async (q: string) => { const r = await context.GET(new NextRequest(`https://app.test/api?${q}`)); return { status: r.status, j: await r.json() } }

test('tekenlink: enkel met het recht op contracten en enkel van deze klant', async () => {
  db.tabellen.contracts = [{ id: ID, client_id: KLANT, title: 'Contract', access_token: 'geheim' }]
  assert.equal((await vraag(`client_id=${KLANT}&contract_id=${ID}`)).j.vars.contract_link, 'https://app.test/sign/geheim')
  rechten.delete('contracts')
  assert.equal((await vraag(`client_id=${KLANT}&contract_id=${ID}`)).j.vars.contract_link, '')
  rechten.add('contracts')
  db.tabellen.contracts[0].client_id = ANDER
  assert.equal((await vraag(`client_id=${KLANT}&contract_id=${ID}`)).j.vars.contract_link, '')
  ziet = false
  assert.equal((await vraag(`client_id=${KLANT}`)).status, 404)
})

test('opvolgmail vanuit de kaart: de tekenlink enkel met het recht op contracten, de rest blijft werken', async () => {
  rechten.add('opdrachten')
  db.tabellen.opdrachten = [{ id: ANDER, titel: 'Website', client_id: KLANT, contract_id: ID, diensten: [] }]
  db.tabellen.contracts = [{ id: ID, title: 'Contract', status: 'sent', access_token: 'geheim', signer_email: adres('tekenaar') }]
  const doe = async () => { const r = await kaartMail.GET(new NextRequest('https://app.test/api'), { params: Promise.resolve({ id: ANDER }) }); assert.equal(r.status, 200); return r.json() }
  const met = await doe()
  assert.match(JSON.stringify(met), /sign\/geheim/)
  assert.equal(met.aan, adres('tekenaar'))
  const zonderLink = (j: any) => { assert.doesNotMatch(JSON.stringify(j), /geheim|tekenaar/); assert.equal(j.contract_id, null); assert.equal(j.aan, adres('bakker')); assert.ok(j.voorstellen.length) }
  ziet = false
  zonderLink(await doe())
  ziet = true; rechten.delete('contracts')
  zonderLink(await doe())
})

test('een taak van een andere klant komt niet in de mail', async () => {
  db.tabellen.client_tasks = [{ id: ID, client_id: KLANT, title: 'Teksten nalezen' }]
  assert.equal((await vraag(`client_id=${KLANT}&task_id=${ID}`)).j.vars.taak_titel, 'Teksten nalezen')
  db.tabellen.client_tasks[0].client_id = ANDER
  assert.equal((await vraag(`client_id=${KLANT}&task_id=${ID}`)).j.vars.taak_titel, '')
})

test('mailvenster: lukt een lezing niet, dan een fout en geen lege link of de datum van vandaag', async () => {
  db.tabellen.contracts = [{ id: ID, client_id: KLANT, title: 'Contract', access_token: 'geheim' }]
  db.tabellen.shoot_briefings = [{ id: ID, client_id: KLANT, shoot_date: '2027-03-04', start_time: '09:30' }]
  db.tabellen.client_tasks = [{ id: ID, client_id: KLANT, title: 'Teksten nalezen' }]
  db.tabellen.content_goedkeuring_deadlines = [{ id: ID, client_id: KLANT, deadline: '2027-01-20', status: 'open', maanden: ['2027-02'], mail_verstuurd_op: '2027-01-02T10:00:00Z' }]
  const alles = `client_id=${KLANT}&contract_id=${ID}&shoot_id=${ID}&task_id=${ID}&deadline_id=${ID}`
  const goed = await vraag(alles)
  assert.deepEqual([goed.status, goed.j.vars.datum, goed.j.vars.uur, goed.j.vars.taak_titel, goed.j.vars.contract_link, goed.j.deadline.mail_verstuurd_op],
    [200, '4 maart 2027', '09:30', 'Teksten nalezen', 'https://app.test/sign/geheim', '2027-01-02T10:00:00Z'])
  for (const t of ['clients', 'contracts', 'client_services', 'shoot_briefings', 'client_tasks', 'content_goedkeuring_deadlines', 'social_content_items']) {
    db.stuk = new Set([t])
    assert.equal((await vraag(alles)).status, 400, t)
  }
})

test('standaardtemplates: niet te zien wat er al staat = niets toevoegen', async () => {
  const voegToe = () => templates.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify({ action: 'seed_defaults' }) }))
  db.tabellen.email_templates = DEFAULT_TEMPLATES.map((t) => ({ name: t.name }))
  db.stuk.add('email_templates')
  assert.equal((await voegToe()).status, 400)
  assert.equal(db.rijen('email_templates').length, DEFAULT_TEMPLATES.length)
  db.stuk.clear()
  assert.equal((await (await voegToe()).json()).added, 0)
  db.tabellen.email_templates.pop()
  assert.equal((await (await voegToe()).json()).added, 1)
})

test('templates: lezen kan altijd, wijzigen enkel met het E-mail Center', async () => {
  const verzoek = (method: string, b?: unknown) => new NextRequest('https://app.test/api?id=x', { method, ...(b ? { body: JSON.stringify(b) } : {}) })
  rechten.delete('email')
  assert.equal((await templates.GET()).status, 200)
  assert.equal((await templates.POST(verzoek('POST', { name: 'x' }))).status, 403)
  assert.equal((await templates.PATCH(verzoek('PATCH', { id: 'x', name: 'y' }))).status, 403)
  assert.equal((await templates.DELETE(verzoek('DELETE'))).status, 403)
  rechten.add('email')
  assert.equal((await templates.POST(verzoek('POST', { name: 'x' }))).status, 200)
})

// ── Versturen ────────────────────────────────────────────────────────────────
const post = async (b: object) => {
  const r = await verstuur.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify({ to_email: adres('bakker'), to_client_id: KLANT, subject: 'Dag', body: 'Tekst', verzend_sleutel: 'poging-0001', ...b }) }))
  return { status: r.status, j: await r.json() }
}

test('opnieuw na een onzeker antwoord: zelfde sleutel bij de provider, een aangepaste mail een nieuwe', async () => {
  antwoord = { ok: false, error: 'fetch failed', onzeker: true }
  assert.equal((await post({})).status, 400)
  await post({})
  await post({ body: 'Andere tekst' })
  assert.equal(mails.length, 3)
  assert.ok(mails[0].idempotencyKey)
  assert.equal(mails[1].idempotencyKey, mails[0].idempotencyKey)
  assert.notEqual(mails[2].idempotencyKey, mails[0].idempotencyKey)
  antwoord = { ok: true, id: 'm2' }
  assert.equal((await post({})).status, 200)
  assert.equal((await post({})).j.al_verstuurd, true)
  assert.equal(mails.length, 4)
})

test('al vertrokken en intussen een ander adres ingevuld: niet doen alsof die persoon iets kreeg', async () => {
  await post({})
  const r = await post({ to_email: adres('collega') })
  assert.equal(r.status, 409)
  assert.match(r.j.error, /vertrok al naar/)
  // Zelfde adres met andere hoofdletters, of een aangepaste tekst bij een oplevering: dat blijft "al verstuurd".
  assert.equal((await post({ to_email: adres('Bakker') })).j.al_verstuurd, true)
  assert.equal(mails.length, 1)
})

test('al vertrokken en intussen een andere tekst: enkel bij een oplevering (een sleutel per adres) blijft dat "al verstuurd"', async () => {
  await post({ kind: 'project_opvolging' })
  for (const anders of [{ body: 'Andere tekst' }, { subject: 'Ander onderwerp' }]) assert.equal((await post({ kind: 'project_opvolging', ...anders })).status, 409)
  assert.equal((await post({ kind: 'project_opvolging' })).j.al_verstuurd, true)
  assert.equal((await post({ kind: 'generic', body: 'Andere tekst' })).j.al_verstuurd, true)
  assert.equal(mails.length, 1)
})

test('vertrokken, maar de regel bleef op bezig staan: nog eens klikken loopt niet vast en stuurt geen andere mail', async () => {
  // De databank zwijgt net nadat de mail vertrok.
  tijdens = () => { db.stuk.add('email_messages') }
  await post({})
  db.stuk.clear()
  assert.deepEqual([mails.length, db.tabellen.email_messages[0].status], [1, 'bezig'])
  assert.equal((await post({ body: 'Andere tekst' })).status, 409)
  assert.equal((await post({ to_email: adres('collega') })).status, 409)
  assert.equal(mails.length, 1)
  // Loopt de eerste poging echt nog, dan weigert de provider: de regel blijft van die eerste.
  antwoord = { ok: false, error: 'concurrent_idempotent_requests' }
  assert.equal((await post({})).status, 409)
  assert.equal(db.tabellen.email_messages[0].status, 'bezig')
  antwoord = { ok: true, id: 'm1' }
  assert.equal((await post({})).status, 200)
  // Dezelfde sleutel en dezelfde inhoud: de provider stuurt ze geen tweede keer.
  assert.deepEqual(mails[2], mails[0])
  assert.deepEqual(db.tabellen.email_messages.map((r) => r.status), ['sent'])
  Object.assign(db.tabellen.email_messages[0], { status: 'bezig', created_at: new Date(Date.now() - 25 * 3_600_000).toISOString() })
  assert.equal((await post({})).status, 409, 'na een dag kent de provider de sleutel niet meer')
})

test('de opvolgmail op de kaart: één regel per mail, en een fout als ze er niet op raakte', async () => {
  rechten.add('opdrachten')
  db.uniek.mail_berichten = ['message_id']
  db.tabellen.opdrachten = [{ id: ANDER, titel: 'Website', client_id: KLANT, diensten: [] }]
  const mail = (id: string) => ({ id, status: 'sent', to_email: adres('bakker'), from_email: null, subject: 'Je project', created_at: new Date().toISOString() })
  db.tabellen.email_messages = [mail(ID)]
  const noteer = async (email_id = ID) => (await kaartMail.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify({ actie: 'verstuurd', email_id, soort: 'eigen' }) }), { params: Promise.resolve({ id: ANDER }) })).status
  const stand = () => [db.rijen('opdracht_notities').length, db.rijen('mail_berichten').length]
  db.stuk.add('opdracht_notities')
  assert.equal(await noteer(), 503)
  db.stuk.clear()
  assert.equal(await noteer(), 200); assert.deepEqual(stand(), [1, 1])
  assert.equal(await noteer(), 200); assert.deepEqual(stand(), [1, 1], 'het antwoord ging verloren en je klikt nog eens')
  // Een echte tweede mail met hetzelfde onderwerp krijgt haar eigen regel.
  await new Promise((r) => setTimeout(r, 5))
  db.rijen('email_messages').push(mail(KLANT))
  assert.equal(await noteer(KLANT), 200); assert.deepEqual(stand(), [2, 2])
})

test('de video van een workflow: dezelfde mail twee keer genoteerd is één regel', async () => {
  const { workflowActie } = await import('../lib/ngs/workflow-levering-server')
  db.tabellen.ngs_workflows = [{ id: ID, project_id: ANDER, deal_id: ANDER, naam: 'Offertes', fase: 'oplevering', video_email_id: null }]
  db.tabellen.ngs_projecten = [{ id: ANDER, client_id: KLANT }]
  db.tabellen.email_messages = [KLANT, ANDER].map((id) => ({ id, status: 'sent', kind: 'ngs_workflow', to_client_id: KLANT }))
  const noteer = (email_id: string) => workflowActie(db as any, { actie: 'wf.video_gestuurd', workflow: ID, email_id }, 'Test' as any)
  await noteer(KLANT)
  const eerst = db.tabellen.ngs_workflows[0].video_gestuurd_op
  await new Promise((r) => setTimeout(r, 5))
  await noteer(KLANT)
  assert.deepEqual([db.rijen('ngs_deal_notities').length, db.tabellen.ngs_workflows[0].video_gestuurd_op], [1, eerst])
  await noteer(ANDER)
  assert.equal(db.rijen('ngs_deal_notities').length, 2)
})

test('twee keer tegelijk opnieuw proberen verstuurt één mail', async () => {
  antwoord = { ok: false, error: 'geweigerd' }
  await post({})
  antwoord = { ok: true, id: 'm2' }
  const r = await Promise.all([post({}), post({})])
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409])
  assert.equal(mails.length, 2)
})

test('een fout adres of een foute knop vertrekt niet', async () => {
  assert.equal((await post({ to_email: `${adres('a')}, ${adres('b')}` })).status, 400)
  assert.equal((await post({ cta_text: 'Open', cta_link: 'javascript:alert(1)' })).status, 400)
  assert.equal(mails.length, 0)
})

test('een klant van het andere bedrijf: de mail vertrekt, maar komt niet in zijn dossier', async () => {
  koppelt = false
  assert.equal((await post({})).status, 200)
  assert.equal(db.tabellen.email_messages[0].to_client_id, null)
})

// ── Nieuwsbrief ──────────────────────────────────────────────────────────────
const brief = { id: ID, titel: 'Nieuws', slug: 'nieuws', blokken: [], samenvatting: '', categorie: 'nieuws', merk: 'nextgenmedia' } as any
const door = { userId: null, email: null, naam: 'Test' }

test('nieuwsbrief: niets versturen als de afmeldingen niet gelezen konden worden', async () => {
  db.tabellen.nieuwsbrief_afmeldingen = [{ email: adres('bakker') }]
  assert.equal((await nieuws.verstuurNieuwsbrief(db as any, brief, [adres('bakker')], door)).overgeslagen, 1)
  db.stuk.add('nieuwsbrief_afmeldingen')
  await assert.rejects(nieuws.verstuurNieuwsbrief(db as any, brief, [adres('bakker')], door), /niet volledig gelezen/)
  assert.equal(mails.length, 0)
})

test('nieuwsbrief: ook de 1500ste afmelding telt', async () => {
  db.tabellen.nieuwsbrief_afmeldingen = [...Array.from({ length: 1500 }, (_, i) => ({ email: adres(`weg${i}`) })), { email: adres('bakker') }]
  assert.equal((await nieuws.ontvangers(db as any, ID))[0].afgemeld, true)
})

test('nieuwsbrief: een afgebroken poging krijgt haar mail, een vertrokken mail nooit een tweede', async () => {
  const oudeRij = (min: number) => { db.tabellen.nieuwsbrief_verzendingen = [{ id: 'v1', nieuwsbrief_id: ID, email: adres('bakker'), status: 'bezig', created_at: new Date(Date.now() - min * 60_000).toISOString() }] }
  const doe = () => nieuws.verstuurNieuwsbrief(db as any, brief, [adres('bakker')], door)
  oudeRij(1)
  assert.deepEqual([(await doe()).overgeslagen, mails.length], [1, 0])
  oudeRij(20)
  const r = await Promise.all([doe(), doe()])
  assert.equal(r[0].verstuurd + r[1].verstuurd, 1)
  assert.equal(mails.length, 1)
  assert.equal(db.tabellen.nieuwsbrief_verzendingen[0].status, 'verstuurd')
  oudeRij(20) // de mail staat intussen als verstuurd in het logboek, enkel de stand liep achter
  assert.deepEqual([(await doe()).overgeslagen, mails.length, db.tabellen.nieuwsbrief_verzendingen[0].status], [1, 1, 'verstuurd'])
  db.tabellen.email_messages = []
  oudeRij(3 * 24 * 60)
  assert.deepEqual([(await doe()).mislukt.length, mails.length], [1, 1])
})

test('nieuwsbrief: geen zeker antwoord mag meteen opnieuw, maar niet meer als de sleutel verlopen is', async () => {
  const doe = () => nieuws.verstuurNieuwsbrief(db as any, brief, [adres('bakker')], door)
  const rij = () => db.tabellen.nieuwsbrief_verzendingen[0]
  antwoord = { ok: false, error: 'fetch failed', onzeker: true }
  assert.equal((await doe()).mislukt.length, 1)
  antwoord = { ok: false, error: 'Too many requests' } // zegt niets over de eerste poging
  assert.equal((await doe()).mislukt.length, 1)
  assert.equal(mails.length, 2)
  rij().created_at = new Date(Date.now() - 48 * 3600_000).toISOString()
  antwoord = { ok: true, id: 'm2' }
  assert.match((await doe()).mislukt[0].fout, /niet zeker/)
  assert.equal(mails.length, 2)
  rij().created_at = new Date(Date.now() - 3600_000).toISOString()
  assert.equal((await doe()).verstuurd, 1)
  assert.deepEqual([rij().status, rij().fout], ['verstuurd', null])
  // Zeker geweigerd: ook dagen later nog opnieuw.
  Object.assign(rij(), { status: 'mislukt', fout: 'geweigerd', created_at: new Date(Date.now() - 48 * 3600_000).toISOString() })
  assert.equal((await doe()).verstuurd, 1)
})

// ── Personeel ────────────────────────────────────────────────────────────────
const melding = { personeel_id: null, event: 'documenten' as const, titel: 'Document vervalt', sleutel: 'doc:1' }
const instelling = (inapp: boolean, email: boolean) => { db.tabellen.app_settings = [{ key: 'personeel_meldingen', value: { documenten: { inapp, email } } }, { key: 'organisatie', value: { email: adres('kantoor') } }] }

test('herinnering enkel per mail: één keer, en niet als melding in de app', async () => {
  instelling(false, true)
  await personeel.meld(db as any, melding)
  await personeel.meld(db as any, melding)
  assert.equal(mails.length, 1)
  assert.equal(db.rijen('personeel_meldingen').length, 0)
  assert.deepEqual(db.rijen('email_messages').map((r: any) => [r.verzend_sleutel, r.status]), [['personeel-doc:1', 'sent']])
  instelling(false, false)
  await personeel.meld(db as any, { ...melding, sleutel: 'doc:2' })
  assert.equal(mails.length, 1)
})

const cron = (url: string, bearer?: string) => personeelCron.GET(new NextRequest(url, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} }))

test('dagelijkse ronde: geheim enkel in de header, en geen valse "Overeenkomst ontbreekt" bij een leesfout', async () => {
  process.env.CRON_SECRET = 'test-geheim'
  assert.equal((await cron('https://app.test/api/cron/personeel?key=test-geheim')).status, 401)
  assert.equal((await cron('https://app.test/api/cron/personeel', 'fout')).status, 401)
  instelling(true, false)
  db.tabellen.personeel = [{ id: 'p1', voornaam: 'Jan', achternaam: null, actief: true }]
  db.stuk.add('personeel_documenten')
  assert.equal((await cron('https://app.test/api/cron/personeel', 'test-geheim')).status, 500)
  assert.equal(db.rijen('personeel_meldingen').length, 0)
  db.stuk.clear()
  assert.equal((await cron('https://app.test/api/cron/personeel', 'test-geheim')).status, 200)
  assert.equal(db.rijen('personeel_meldingen').length, 1)
})

// ── Aankoopfacturen ──────────────────────────────────────────────────────────
test('opruimen: een leesfout haalt nooit een pdf van een factuur weg', async () => {
  for (const k of Object.keys(process.env)) if (k.startsWith('IMAP_')) delete process.env[k]
  db.bestanden = { 'opgeladen/a.pdf': new Uint8Array([1]), 'opgeladen/b.pdf': new Uint8Array([2]) }
  db.tabellen.aankoop_facturen = [{ id: 'f1', pad: 'opgeladen/a.pdf', status: 'verwerkt', entiteit_gelezen_op: 'x' }]
  db.stuk.add('aankoop_facturen')
  await aankoop.haalFacturenOp(db as any, 1_000)
  assert.deepEqual(db.weggehaald, [])
  db.stuk.clear()
  await aankoop.haalFacturenOp(db as any, 1_000)
  assert.deepEqual(db.weggehaald, ['opgeladen/b.pdf'])
})

test('naar Clearfacts: een tweede poging is exact dezelfde mail', async () => {
  db.tabellen.app_settings = [{ key: 'aankoopfacturen', value: { clearfacts: { bv: { adres: ['aankoop-1', 'kantoor.clearfacts.be'].join('@'), aan: false } } } }]
  db.bestanden = { 'x/a.pdf': new Uint8Array([37, 80, 68, 70]) }
  db.tabellen.aankoop_facturen = [{ id: ID, pad: 'x/a.pdf', status: 'te_verwerken', entiteit: 'bv', leverancier: 'Winkel', factuurnummer: '1', bestandsnaam: 'a.pdf', ontvangen_op: '2026-12-20T10:00:00Z' }]
  antwoord = { ok: false, error: 'fetch failed', onzeker: true }
  const r = await aankoop.stuurNaarClearfacts(db as any, ID, { door: 'Test', auto: false })
  assert.match(r.fout ?? '', /Kijk eerst in Clearfacts/)
  await aankoop.stuurNaarClearfacts(db as any, ID, { door: 'Test', auto: false })
  assert.equal(mails.length, 2)
  assert.deepEqual(mails[0], mails[1])
})

// ── Solutions en blogs ───────────────────────────────────────────────────────
test('video van een workflow: enkel een vertrokken videomail van deze klant telt', async () => {
  const { workflowActie } = require('../lib/ngs/workflow-levering-server') as typeof import('../lib/ngs/workflow-levering-server') // eslint-disable-line @typescript-eslint/no-require-imports
  db.tabellen.ngs_workflows = [{ id: ID, project_id: 'p1', deal_id: null, naam: 'Offertes', fase: 'oplevering', nazorg_calls: [], verwijderd_op: null }]
  db.tabellen.ngs_projecten = [{ id: 'p1', client_id: KLANT }]
  const mail = { id: ANDER, status: 'sent', kind: 'ngs_workflow', to_client_id: KLANT }
  const doe = (m: object) => { db.tabellen.email_messages = [{ ...mail, ...m }]; return workflowActie(db as any, { actie: 'wf.video_gestuurd', workflow: ID, email_id: ANDER }, null) }
  for (const fout of [{ status: 'error' }, { kind: 'generic' }, { to_client_id: ANDER }]) await assert.rejects(doe(fout), /Geen verzonden mail/)
  assert.ok(!db.tabellen.ngs_workflows[0].video_gestuurd_op)
  await doe({ to_client_id: null })
  assert.ok(db.tabellen.ngs_workflows[0].video_gestuurd_op)
})

test('websiteanalyse opent nooit een intern adres', async () => {
  const { analyzeWebsiteDeep } = require('../lib/website-analyze') as any // eslint-disable-line @typescript-eslint/no-require-imports
  const echt = globalThis.fetch
  let gevraagd = 0
  globalThis.fetch = (async () => { gevraagd++; return new Response('<html>intern</html>', { headers: { 'content-type': 'text/html' } }) }) as typeof fetch
  try { await analyzeWebsiteDeep('http://169.254.169.254/latest') } finally { globalThis.fetch = echt }
  assert.equal(gevraagd, 0)
})
