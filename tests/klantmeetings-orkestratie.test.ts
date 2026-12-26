// Klantmeetings — de stappen naast de databank, met nagebootste Google- en
// Resend-API's (tests/hulp-meetings-nep.ts). Test de echte code van
// lib/meetings/server.ts, lib/sales/google-calendar.ts en lib/email.ts: geen
// dubbele afspraken of mails bij herhalingen. Sinds versie 3 (28 nov 2026)
// maakt een meeting geen ClickUp-taak meer: ze staat rechtstreeks in de Agenda
// van de app (uit klant_meetings). Er gaat niets naar ClickUp.
//
//   npx tsx tests/klantmeetings-orkestratie.test.ts

import { tabellen, nepDb, google, clickup, resend } from './hulp-meetings-nep'
import assert from 'node:assert/strict'
import {
  stapGoogle, stapClickup, planHerinnering, verwerkHerinneringen, herinneringOpnieuw, annuleer, leesMeeting, bewaarMeeting,
  laatsteHerinnering, veiligeFout, bestaatGoogleAfspraak, controleerKoppelingen, testAfspraak, type MeetingRij,
} from '../lib/meetings/server'
import { valideerMeeting, googleEventId, dag, uur } from '../lib/meetings/model'

let n = 0
const test = async (naam: string, fn: () => Promise<void>) => { await fn(); n++; console.log(`  ✓ ${naam}`) }
const db = nepDb as never

const AGENDA = 'a0000000-0000-4000-8000-000000000001'
const AGENDA_ZONDER_TOKEN = 'a0000000-0000-4000-8000-000000000002'
tabellen.sales_calendar_connections.push(
  { id: AGENDA, name: 'Bram', calendar_id: 'bram@agenda', access_token: 'plain:tok', refresh_token: 'plain:ref', token_expires_at: new Date(Date.now() + 3600e3).toISOString(), status: 'connected', active: true, pipeline_id: null, clickup_assignee_id: 200511713 },
  { id: AGENDA_ZONDER_TOKEN, name: 'Oud', calendar_id: 'oud@agenda', access_token: null, refresh_token: null, status: 'expired', active: true, pipeline_id: null, clickup_assignee_id: null },
)
tabellen.sales_pipelines.push({ id: 'p-ngm', key: 'nextgenmedia', clickup_list_id: 'L-NGM' }, { id: 'p-ngs', key: 'nextgensolutions', clickup_list_id: 'L-NGS' })

const overUren = (u: number) => new Date(Date.now() + u * 3600e3).toISOString()
/** Nieuwe meeting zoals de API ze in de databank zet. */
async function nieuweMeeting(startOverUren: number, extra: Partial<MeetingRij> = {}): Promise<MeetingRij> {
  const start = overUren(startOverUren)
  const v = valideerMeeting({ titel: 'Contentplanning', beschrijving: 'Planning overlopen', dag: dag(start), uur: uur(start), duur_minuten: 45, klant_ontvangers: [{ naam: 'Rob', email: 'rob@klant.be' }], deelnemers: [{ naam: 'Sam', email: 'sam@nextgenmedia.be' }] })
  if (!v.ok) throw new Error(v.fout)
  const { data, error } = await (nepDb.from('klant_meetings').insert({
    aanvraag_sleutel: crypto.randomUUID(), client_id: 'c1', klant_naam: 'ERA NOBIS', titel: v.waarde.titel, beschrijving: v.waarde.beschrijving,
    starts_at: v.waarde.startsAt, ends_at: v.waarde.endsAt, agenda_id: AGENDA, organisator_naam: 'Bram', organisator_email: null,
    klant_ontvangers: v.waarde.klant_ontvangers, deelnemers: v.waarde.deelnemers, herinnering_aan: true, created_by_email: 'info@nextgenmedia.be', ...extra,
  }).select().single() as unknown as Promise<{ data: MeetingRij; error: unknown }>)
  assert.equal(error, null)
  return data
}
async function plan(m: MeetingRij) {
  m = await stapGoogle(db, m)
  m = await stapClickup(db, m)
  const h = await planHerinnering(db, m)
  return { m, h }
}
/** Een kopie uit de oude ClickUp-import in de agenda (meetings van vóór versie 3). */
const oudeKopie = (clickupId: string) => { const r = { id: crypto.randomUUID(), soort: 'meeting', titel: 'Meeting: ERA NOBIS — Contentplanning', status: 'open', clickup_id: clickupId, verwijderd_op: null }; (tabellen.ag_items ??= []).push(r); return r }
const herinneringenVan = (id: string) => tabellen.klant_meeting_herinneringen.filter((h) => h.meeting_id === id)
const maakDue = (id: string) => { for (const h of herinneringenVan(id)) if (h.status === 'gepland') h.gepland_voor = new Date(Date.now() - 60e3).toISOString() }

async function main() {
  console.log('\nKlantmeetings — orkestratie\n')

  await test('1. Inplannen: echte afspraak met Meet-link en herinnering 24 uur vooraf; geen ClickUp-taak meer', async () => {
    const items = (tabellen.ag_items ?? []).length
    const { m, h } = await plan(await nieuweMeeting(72))
    assert.equal(m.google_status, 'ok')
    assert.equal(m.google_event_id, googleEventId(m.id))
    assert.match(m.meet_url ?? '', /^https:\/\/meet\.google\.com\//)
    const ev = google.events.get(m.google_event_id!)!
    assert.deepEqual(ev.attendees.map((a: { email: string }) => a.email), ['rob@klant.be', 'sam@nextgenmedia.be'])
    assert.equal(ev.start.timeZone, 'Europe/Brussels')
    // De meeting staat zelf in de agenda (uit klant_meetings): de stap maakt niets aan.
    assert.equal(m.clickup_status, 'overgeslagen')
    assert.equal(m.clickup_fout, null)
    assert.equal(m.clickup_task_id, null)
    assert.equal((tabellen.ag_items ?? []).length, items, 'geen kopie in de agenda')
    assert.equal(clickup.verzoeken, 0, 'niets naar ClickUp')
    assert.equal(h?.moment, '24u')
    assert.equal(new Date(h!.gepland_voor).getTime(), new Date(m.starts_at).getTime() - 24 * 3600e3)
    assert.deepEqual(h?.ontvangers.map((p) => p.email), ['rob@klant.be']) // deelnemers krijgen geen herinnering
  })

  await test('2. Laat ingepland (over 5 uur): herinnering 2 uur vooraf, nooit in het verleden', async () => {
    const { h } = await plan(await nieuweMeeting(5))
    assert.equal(h?.moment, '2u')
    assert.ok(new Date(h!.gepland_voor).getTime() > Date.now())
  })

  await test('3. Heel laat ingepland (over 1 uur): geen herinnering, en dat is zichtbaar', async () => {
    const { m, h } = await plan(await nieuweMeeting(1))
    assert.equal(h, null)
    assert.equal(herinneringenVan(m.id).length, 0)
    assert.equal(await laatsteHerinnering(db, m.id), null)
  })

  await test('4. Google antwoordt niet na het aanmaken: opnieuw proberen geeft dezelfde afspraak, geen tweede', async () => {
    const voor = google.aangemaakt
    google.verliesAntwoord = true
    let m = await stapGoogle(db, await nieuweMeeting(48))
    assert.equal(m.google_status, 'fout')
    assert.equal(google.aangemaakt, voor + 1)
    m = await stapGoogle(db, m)
    assert.equal(m.google_status, 'ok')
    assert.equal(google.aangemaakt, voor + 1)
    assert.equal(m.google_event_id, googleEventId(m.id))
    assert.ok(m.meet_url)
  })

  await test('5. Meet-link laat op zich wachten: opnieuw aanvragen zonder tweede afspraak', async () => {
    google.meetTraag = true
    let m = await stapGoogle(db, await nieuweMeeting(48))
    google.meetTraag = false
    assert.equal(m.google_status, 'ok')
    assert.equal(m.meet_url, null)
    const voor = google.aangemaakt
    m = await stapGoogle(db, m)
    assert.ok(m.meet_url)
    assert.equal(google.aangemaakt, voor)
  })

  await test('6. Meeting van vóór versie 3 met een ClickUp-taak: de stap staat op ok, er gaat niets naar ClickUp', async () => {
    let m = await stapGoogle(db, await nieuweMeeting(48))
    m = await bewaarMeeting(db, m.id, { clickup_task_id: 'cu-oud-6', clickup_status: 'fout', clickup_fout: 'ClickUp antwoordde niet' })
    m = await stapClickup(db, m)
    assert.equal(m.clickup_status, 'ok')
    assert.equal(m.clickup_fout, null)
    assert.equal(m.clickup_task_id, 'cu-oud-6', 'de oude koppeling blijft bewaard')
    const nog = await stapClickup(db, m)
    assert.equal(nog.updated_at, m.updated_at, 'al ok: niets meer te bewaren')
    assert.equal(clickup.verzoeken, 0)
  })

  await test('7. De stap opnieuw (of twee keer tegelijk): niets aangemaakt, blijft overgeslagen; een geannuleerde meeting blijft zoals ze is', async () => {
    const items = (tabellen.ag_items ?? []).length
    const m = await stapGoogle(db, await nieuweMeeting(48))
    const [a, b] = await Promise.all([stapClickup(db, m), stapClickup(db, m)])
    assert.equal(a.clickup_status, 'overgeslagen')
    assert.equal(b.clickup_status, 'overgeslagen')
    const eind = (await leesMeeting(db, m.id))!
    assert.equal(eind.clickup_status, 'overgeslagen')
    assert.equal((await stapClickup(db, eind)).updated_at, eind.updated_at, 'overgeslagen blijft overgeslagen zonder te bewaren')
    const weg = await bewaarMeeting(db, (await nieuweMeeting(48)).id, { status: 'geannuleerd' })
    assert.equal((await stapClickup(db, weg)).clickup_status, 'wacht')
    assert.equal((tabellen.ag_items ?? []).length, items)
    assert.equal(clickup.verzoeken, 0)
  })

  await test('8. Aanpassen: zelfde afspraak bijgewerkt, Meet-link blijft, niets naar ClickUp, herinnering vervangen', async () => {
    let { m, h } = await plan(await nieuweMeeting(72))
    const link = m.meet_url
    const nieuweStart = overUren(96)
    m = await bewaarMeeting(db, m.id, { starts_at: nieuweStart, ends_at: new Date(new Date(nieuweStart).getTime() + 45 * 60e3).toISOString(), titel: 'Contentplanning (verzet)' })
    const voor = google.aangemaakt
    m = await stapGoogle(db, m, { bijwerken: true })
    m = await stapClickup(db, m)
    const h2 = await planHerinnering(db, m)
    assert.equal(google.aangemaakt, voor)
    assert.equal(m.meet_url, link)
    const patch = google.patches.find((p) => p.id === m.google_event_id && p.body.summary === 'Contentplanning (verzet)')
    assert.ok(patch && patch.sendUpdates === 'all' && !patch.body.conferenceData)
    assert.equal(m.clickup_status, 'overgeslagen')
    assert.equal(clickup.verzoeken, 0)
    assert.equal(herinneringenVan(m.id).find((x) => x.id === h!.id)!.status, 'geannuleerd')
    assert.equal(h2!.status, 'gepland')
    assert.equal(new Date(h2!.gepland_voor).getTime(), new Date(nieuweStart).getTime() - 24 * 3600e3)
    assert.equal(herinneringenVan(m.id).filter((x) => x.status === 'gepland').length, 1)
  })

  await test('9. Annuleren: afspraak geannuleerd, herinnering ingetrokken, geen mail; een oude kopie uit ClickUp gaat naar de prullenbak van de agenda', async () => {
    let { m } = await plan(await nieuweMeeting(72))
    const mails = resend.verstuurd.length
    m = await annuleer(db, m, 'info@nextgenmedia.be', true)
    assert.equal(m.status, 'geannuleerd')
    assert.equal(m.google_status, 'geannuleerd')
    assert.equal(google.events.get(m.google_event_id!)!.status, 'cancelled')
    assert.equal(google.verwijderd.find((x) => x.id === m.google_event_id)?.sendUpdates, 'all')
    assert.equal(m.clickup_status, 'overgeslagen')
    assert.ok(herinneringenVan(m.id).every((x) => x.status === 'geannuleerd'))
    maakDue(m.id); await verwerkHerinneringen(db)
    assert.equal(resend.verstuurd.length, mails)
    // Een meeting van vóór versie 3: haar kopie uit de ClickUp-import staat in de agenda.
    let { m: oud } = await plan(await nieuweMeeting(72))
    oud = await bewaarMeeting(db, oud.id, { clickup_task_id: 'cu-oud-9', clickup_status: 'ok' })
    const kopie = oudeKopie('cu-oud-9'), ander = oudeKopie('cu-ander')
    oud = await annuleer(db, oud, 'info@nextgenmedia.be', false)
    assert.equal(oud.status, 'geannuleerd')
    assert.equal(oud.clickup_status, 'ok')
    const k = tabellen.ag_items.find((i) => i.id === kopie.id)!
    assert.ok(k.verwijderd_op, 'kopie naar de prullenbak (terug te zetten)')
    assert.match(String(k.verwijderd_door), /meeting geannuleerd/)
    assert.equal(tabellen.ag_items.find((i) => i.id === ander.id)!.verwijderd_op, null, 'andere items blijven staan')
    assert.equal(clickup.verzoeken, 0)
  })

  await test('10. Scheduler: herinnering vertrekt één keer, met Meet-link; een tweede run verstuurt niets', async () => {
    const { m } = await plan(await nieuweMeeting(72))
    maakDue(m.id)
    const voor = resend.verstuurd.length
    const r1 = await verwerkHerinneringen(db)
    const r2 = await verwerkHerinneringen(db)
    assert.equal(r1.verzonden, 1)
    assert.equal(r2.verzonden, 0)
    assert.equal(resend.verstuurd.length, voor + 1)
    const mail = resend.verstuurd[resend.verstuurd.length - 1]
    assert.deepEqual(mail.to, ['rob@klant.be'])
    assert.ok(String(mail.text).includes(m.meet_url!))
    assert.match(mail.subject, /^Herinnering: Contentplanning op /)
    const h = herinneringenVan(m.id)[0]
    assert.equal(h.status, 'verzonden')
    assert.ok(h.verzonden_op)
    assert.ok(tabellen.email_messages.some((e) => e.verzend_sleutel === h.verzend_sleutel && e.kind === 'klantmeeting_herinnering'))
  })

  await test('11. Verbinding valt weg na verzenden: herkansing met dezelfde sleutel, nog steeds één mail', async () => {
    const { m } = await plan(await nieuweMeeting(72))
    maakDue(m.id)
    const voor = resend.verstuurd.length
    resend.verliesAntwoord = true
    const r1 = await verwerkHerinneringen(db)
    assert.equal(r1.onzeker, 1)
    const h = herinneringenVan(m.id)[0]
    assert.equal(h.status, 'bezig')
    assert.equal((await verwerkHerinneringen(db)).verzonden, 0) // nog geen tien minuten: niet aanraken
    h.bezig_sinds = new Date(Date.now() - 11 * 60e3).toISOString()
    const r3 = await verwerkHerinneringen(db)
    assert.equal(r3.verzonden, 1)
    assert.equal(resend.verstuurd.length, voor + 1)
    assert.equal(herinneringenVan(m.id)[0].status, 'verzonden')
  })

  await test('12. Mailprovider weigert: status mislukt met de fout; opnieuw versturen lukt, één mail', async () => {
    const { m } = await plan(await nieuweMeeting(72))
    maakDue(m.id)
    resend.weiger = 'The domain is not verified'
    const voor = resend.verstuurd.length
    assert.equal((await verwerkHerinneringen(db)).mislukt, 1)
    const h = herinneringenVan(m.id)[0]
    assert.equal(h.status, 'mislukt')
    assert.equal(h.fout, 'The domain is not verified')
    const r = await herinneringOpnieuw(db, (await leesMeeting(db, m.id))!)
    assert.equal(r.ok, true)
    assert.equal(resend.verstuurd.length, voor + 1)
    assert.equal(herinneringenVan(m.id).filter((x) => x.status === 'verzonden').length, 1)
  })

  await test('13. Scheduler liep achter tot vlak voor de start: niet meer versturen', async () => {
    const { m } = await plan(await nieuweMeeting(3))
    await bewaarMeeting(db, m.id, { starts_at: overUren(0.1) })
    maakDue(m.id)
    const voor = resend.verstuurd.length
    assert.equal((await verwerkHerinneringen(db)).overgeslagen, 1)
    assert.equal(herinneringenVan(m.id)[0].status, 'overgeslagen')
    assert.equal(resend.verstuurd.length, voor)
  })

  await test('14. Geen Meet-link: de herinnering vertrekt niet zonder link en meldt waarom', async () => {
    const m0 = await nieuweMeeting(72)
    await planHerinnering(db, m0) // Google-stap nog niet gelukt
    maakDue(m0.id)
    const voor = resend.verstuurd.length
    assert.equal((await verwerkHerinneringen(db)).mislukt, 1)
    assert.match(herinneringenVan(m0.id)[0].fout, /Meet-link/)
    assert.equal(resend.verstuurd.length, voor)
  })

  await test('15. Agenda niet (meer) gekoppeld: duidelijke fout op de agenda-stap, rest blijft werken', async () => {
    const m0 = await nieuweMeeting(72, { agenda_id: AGENDA_ZONDER_TOKEN })
    const { m, h } = await plan(m0)
    assert.equal(m.google_status, 'fout')
    assert.match(m.google_fout ?? '', /niet \(meer\) gekoppeld/)
    assert.equal(m.clickup_status, 'overgeslagen')
    assert.ok(h)
  })

  await test('16. Foutmeldingen bevatten geen sleutels', async () => {
    assert.equal(veiligeFout(new Error('401 Bearer ya29.a0AfH6SMBx-geheim')), '401 Bearer ***')
    assert.equal(veiligeFout('fout bij https://x.test/?key=abc123&b=1'), 'fout bij https://x.test/?key=***&b=1')
    assert.ok(!veiligeFout(new Error('re_123456789abcdef mislukt')).includes('re_123456789'))
  })

  await test('17. Nooit twee lopende herinneringen voor dezelfde meeting', async () => {
    const m = await nieuweMeeting(72)
    await Promise.all([planHerinnering(db, m), planHerinnering(db, m), planHerinnering(db, m)])
    assert.equal(herinneringenVan(m.id).filter((x) => ['gepland', 'bezig', 'mislukt'].includes(x.status)).length, 1)
  })

  await test('18. Zonder klant: los e-mailadres krijgt uitnodiging via Google en de herinnering', async () => {
    const m0 = await nieuweMeeting(72, { client_id: null, klant_naam: 'Jan Peeters', klant_ontvangers: [{ naam: 'Jan Peeters', email: 'jan@gmail.com' }], deelnemers: [] })
    const { m, h } = await plan(m0)
    assert.equal(m.google_status, 'ok')
    assert.equal(m.uitnodiging_status, 'verzonden')
    assert.deepEqual(m.uitnodiging_naar, ['jan@gmail.com'])
    assert.ok(m.uitnodiging_op)
    assert.deepEqual(google.events.get(m.google_event_id!)!.attendees, [{ email: 'jan@gmail.com', displayName: 'Jan Peeters' }])
    assert.equal(m.client_id, null)
    assert.equal(m.clickup_status, 'overgeslagen')
    assert.deepEqual(h?.ontvangers.map((p) => p.email), ['jan@gmail.com'])
  })

  await test('18b. Met het adres van de organisator (1 dec 2026): de app stuurt uitnodiging, wijziging en annulering vanaf dat adres; Google stuurt niets', async () => {
    const voor = resend.verstuurd.length
    let { m } = await plan(await nieuweMeeting(72, { organisator_email: 'bram@nextgenmedia.be' }))
    assert.equal(google.aanmaken.find((x) => x.id === m.google_event_id)?.sendUpdates, 'none')
    assert.equal(m.uitnodiging_via, 'app')
    assert.equal(m.uitnodiging_status, 'verzonden')
    assert.deepEqual(m.uitnodiging_naar, ['rob@klant.be', 'sam@nextgenmedia.be'])
    assert.equal(resend.verstuurd.length, voor + 1)
    const uitn = resend.verstuurd[resend.verstuurd.length - 1]
    assert.match(String(uitn.from), /<bram@nextgenmedia\.be>$/)
    assert.match(String(uitn.subject), /^Uitnodiging: Contentplanning/)
    assert.match(String(uitn.text), /^Beste Rob,/)
    const ics = Buffer.from(String((uitn.attachments as { content: string }[])[0].content), 'base64').toString('utf8').replace(/\r\n /g, '')
    assert.match(ics, /METHOD:REQUEST/)
    assert.match(ics, /ORGANIZER;CN="[^"]+":mailto:bram@nextgenmedia\.be/)
    assert.ok(ics.includes(m.meet_url!))
    // Opnieuw de stap zonder wijziging: geen tweede uitnodiging.
    m = await stapGoogle(db, m)
    assert.equal(resend.verstuurd.length, voor + 1)
    // Verplaatst: Google werkt bij zonder te mailen, de app stuurt de wijziging.
    const nieuw = overUren(96)
    m = await bewaarMeeting(db, m.id, { starts_at: nieuw, ends_at: new Date(new Date(nieuw).getTime() + 45 * 60e3).toISOString() })
    m = await stapGoogle(db, m, { bijwerken: true })
    assert.ok(google.patches.filter((p) => p.id === m.google_event_id).every((p) => p.sendUpdates === 'none'))
    assert.equal(resend.verstuurd.length, voor + 2)
    assert.match(String(resend.verstuurd[resend.verstuurd.length - 1].subject), /^Gewijzigd:/)
    // Annuleren: Google annuleert zonder te mailen, de app stuurt de annulering.
    m = await annuleer(db, m, 'bram@nextgenmedia.be', true)
    assert.equal(google.verwijderd.find((x) => x.id === m.google_event_id)?.sendUpdates, 'none')
    assert.equal(resend.verstuurd.length, voor + 3)
    assert.match(String(resend.verstuurd[resend.verstuurd.length - 1].subject), /^Geannuleerd:/)
    assert.ok(tabellen.email_messages.some((e) => e.kind === 'meeting_uitnodiging' && e.related_id === m.id))
  })

  await test('18c. Mailprovider weigert de uitnodiging: meeting staat in Google, uitnodiging mislukt met reden, opnieuw lukt', async () => {
    resend.weiger = 'Domein niet geverifieerd'
    let { m } = await plan(await nieuweMeeting(72, { organisator_email: 'bram@nextgenmedia.be' }))
    assert.equal(m.google_status, 'ok')
    assert.equal(m.uitnodiging_status, 'mislukt')
    assert.match(String(m.uitnodiging_fout), /Domein niet geverifieerd/)
    const voor = resend.verstuurd.length
    m = await stapGoogle(db, m)
    assert.equal(m.uitnodiging_status, 'verzonden')
    assert.equal(m.uitnodiging_fout, null)
    assert.equal(resend.verstuurd.length, voor + 1)
  })

  await test('19. Koppeling met klant, project en een oud ClickUp-item blijft op de meeting; er gaat niets naar ClickUp', async () => {
    tabellen.clients = [{ id: 'c-era', company_name: 'ERA NOBIS', contact_name: 'Rob' }]
    tabellen.opdrachten = [{ id: 'p-web', titel: 'Website ERA NOBIS' }]
    const voor = clickup.verzoeken
    const { m } = await plan(await nieuweMeeting(72, { client_id: 'c-era', project_id: 'p-web', clickup_item_id: '86c0abc12' }))
    const x = (await leesMeeting(db, m.id))!
    assert.deepEqual([x.client_id, x.project_id, x.clickup_item_id], ['c-era', 'p-web', '86c0abc12'])
    assert.equal(x.google_status, 'ok')
    assert.equal(x.clickup_status, 'overgeslagen')
    assert.equal(clickup.verzoeken, voor)
  })

  await test('20. Andere tijdzone: Google krijgt die zone, de mail toont de tijd in die zone', async () => {
    const start = overUren(72)
    const { m } = await plan(await nieuweMeeting(72, { tijdzone: 'America/New_York' }))
    assert.equal(google.events.get(m.google_event_id!)!.start.timeZone, 'America/New_York')
    maakDue(m.id)
    await verwerkHerinneringen(db)
    const mail = resend.verstuurd[resend.verstuurd.length - 1]
    assert.match(String(mail.text), /\(tijd New York \(America\/New_York\)\)/)
    assert.ok(start)
  })

  await test('21. Eerste poging mislukt: weten of de afspraak er toch staat (geen tweede afspraak)', async () => {
    // Agenda zonder geldige koppeling: zeker niets aangemaakt.
    const zonder = await stapGoogle(db, await nieuweMeeting(72, { agenda_id: AGENDA_ZONDER_TOKEN }))
    assert.equal(zonder.uitnodiging_status, 'mislukt')
    assert.equal(await bestaatGoogleAfspraak(db, zonder), 'nee')
    // Antwoord verloren: de afspraak staat er wel.
    google.verliesAntwoord = true
    const verloren = await stapGoogle(db, await nieuweMeeting(72))
    assert.equal(verloren.google_status, 'fout')
    assert.equal(await bestaatGoogleAfspraak(db, verloren), 'ja')
    const voor = google.aangemaakt
    const herstel = await stapGoogle(db, verloren)
    assert.equal(herstel.google_status, 'ok')
    assert.equal(herstel.uitnodiging_status, 'verzonden')
    assert.equal(google.aangemaakt, voor)
  })

  await test('22. Aanpassen stuurt de genodigden een update via dezelfde afspraak', async () => {
    let { m } = await plan(await nieuweMeeting(72))
    const eerste = m.uitnodiging_op
    await new Promise((r) => setTimeout(r, 5))
    m = await bewaarMeeting(db, m.id, { klant_ontvangers: [...m.klant_ontvangers, { naam: 'Lies', email: 'lies@klant.be' }] })
    m = await stapGoogle(db, m, { bijwerken: true })
    assert.ok(m.uitnodiging_naar!.includes('lies@klant.be'))
    assert.notEqual(m.uitnodiging_op, eerste)
    const patch = google.patches.filter((p) => p.id === m.google_event_id).pop()!
    assert.equal(patch.sendUpdates, 'all')
    assert.ok(patch.body.attendees.some((a: { email: string }) => a.email === 'lies@klant.be'))
  })

  await test('23. Koppelingen controleren: leest enkel, geeft per onderdeel een uitkomst zonder sleutels', async () => {
    const voor = { g: google.aangemaakt, c: clickup.verzoeken, r: resend.verstuurd.length }
    const checks = await controleerKoppelingen(db, AGENDA)
    // ClickUp is geen koppeling meer (versie 3): enkel Google en Resend.
    assert.deepEqual(checks.map((c) => [c.onderdeel, c.ok]), [['Google Agenda', true], ['Herinneringsmail (Resend)', true]])
    assert.ok(!JSON.stringify(checks).includes('test-resend') && !JSON.stringify(checks).includes('tok'))
    const kapot = await controleerKoppelingen(db, AGENDA_ZONDER_TOKEN)
    assert.equal(kapot[0].ok, false)
    assert.match(kapot[0].melding, /niet \(meer\) gekoppeld/)
    assert.deepEqual({ g: google.aangemaakt, c: clickup.verzoeken, r: resend.verstuurd.length }, voor)
  })

  await test('24. Schrijftest: afspraak zonder genodigden met Meet-link, meteen stil verwijderd', async () => {
    const r = await testAfspraak(AGENDA)
    assert.equal(r.ok, true)
    assert.equal(r.meet, true)
    const laatste = google.verwijderd[google.verwijderd.length - 1]
    assert.equal(laatste.sendUpdates, 'none')
    assert.match(laatste.id, /^ngmtest[0-9a-f]{32}$/)
    const ev = google.events.get(laatste.id)!
    assert.deepEqual(ev.attendees, [])
    assert.equal(ev.status, 'cancelled')
  })

  console.log(`\n${n} tests geslaagd\n`)
}

main().catch((e) => { console.error(e); process.exit(1) })
