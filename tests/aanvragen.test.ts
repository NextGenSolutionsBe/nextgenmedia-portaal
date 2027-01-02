// Aanvragen — diensten en consultancy vanuit het klantportaal. Echte code
// (lib/aanvragen/*, lib/agenda/app-taken-server.ts) tegen een nagebootste
// databank en opslag (tests/hulp-meetings-nep.ts). Sinds versie 3 (28 nov 2026)
// komt elke aanvraag als taak in de Agenda van de app; er gaat niets naar ClickUp.
//
//   npx tsx tests/aanvragen.test.ts

import { tabellen, nepDb, clickup, resend, dbStoring, agendaKlaarzetten, appTaak, wieOp, AG } from './hulp-meetings-nep'
import assert from 'node:assert/strict'
import {
  DIENSTEN, CONSULTANCY, valideerAanvraag, relevanteExperts, vindType, clickupNaam, clickupOmschrijving, VORM_MET_ADRES, STATUS, type ExpertBron,
} from '../lib/aanvragen/model'
import { padVanKlant, bouwPad } from '../lib/aanvragen/bestanden'
import { clickupConfigured } from '../lib/clickup'
import { zoneNaarIso } from '../lib/meetings/model'
import {
  maakAanvraag, expertsVoor, aanvragenVanKlant, aanvraagVanKlant, klantBeslistOfferte, klantTrektIn, teamActie, teamDetail, stapClickup, AanvraagFout, CLICKUP_LIJST, type AanvraagRij,
} from '../lib/aanvragen/server'

let n = 0
const test = async (naam: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log(`  ✓ ${naam}`) }
const db = nepDb as never
process.env.NEXT_PUBLIC_SITE_URL = 'https://app.nextgenmedia.be'

const KLANT = 'c0000000-0000-4000-8000-0000000000a1'
const ANDER = 'c0000000-0000-4000-8000-0000000000b2'
tabellen.clients = [{ id: KLANT, company_name: 'Bakkerij Peeters' }, { id: ANDER, company_name: 'Garage Janssens' }]
const p = (id: string, voornaam: string, achternaam: string, expertises: string[], extra: Record<string, unknown> = {}) =>
  ({ id, voornaam, achternaam, actief: true, expert_zichtbaar: true, expertises, expert_rollen: [], functie: null, profielfoto_pad: null, ...extra })
const BRAM = 'e0000000-0000-4000-8000-000000000001', MARCO = 'e0000000-0000-4000-8000-000000000002', PJ = 'e0000000-0000-4000-8000-000000000003'
const SENNE = 'e0000000-0000-4000-8000-000000000004', CHIARA = 'e0000000-0000-4000-8000-000000000005', STUDENT = 'e0000000-0000-4000-8000-000000000006'
tabellen.personeel = [
  p(BRAM, 'Bram', 'Reinquin', ['marketing', 'foto_video', 'sales', 'branding', 'seo', 'meta_ads'], { profielfoto_pad: 'fotos/bram.jpg', expert_rollen: ['Zaakvoerder'], auth_user_id: 'u-bram' }),
  p(MARCO, 'Marco', 'Castermans', ['ai', 'websites', 'seo', 'google_ads'], { email: 'marco@nextgenmedia.be' }),
  p(PJ, 'Pieter-Jan', 'Vanstraelen', ['campagnes', 'performance']),
  p(SENNE, 'Senne', 'Wellens', ['grafisch']),
  p(CHIARA, 'Chiara', 'Walmagh', ['social', 'branding']),
  p(STUDENT, 'Alida', 'Daans', ['foto_video'], { expert_zichtbaar: false }),
]
// De agenda: Bram vinden we op zijn account, Marco op zijn e-mailadres (andere naam in de agenda), Chiara op haar naam.
agendaKlaarzetten({ BRAM: { naam: 'Bram R.' }, MARCO: { naam: 'M. Castermans' } })
const ref = (a: { id: string }) => `ngm-aanvraag:${a.id}`
const taakVan = (a: { id: string }) => appTaak(ref(a))!
tabellen.klant_aanvragen = []
tabellen.klant_aanvraag_bestanden = []
const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const overDagen = (d: number) => new Date(Date.now() + d * 86400e3).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const door = { userId: 'u1', email: 'ann@peeters.be', naam: 'Ann Peeters' }
const shoot = (extra: Record<string, unknown> = {}) => ({
  aanvraag_sleutel: crypto.randomUUID(), soort: 'dienst', type: 'content_shoot', wat: 'Het team aan het werk en de nieuwe taarten.',
  briefing: 'Warme, natuurlijke stijl.', antwoorden: { soort: ['Reels', 'Foto’s'] }, periode_van: overDagen(7), periode_tot: overDagen(21),
  voorkeursdagen: ['di', 'do', 'xx'], tijdstippen: ['voormiddag'], locatie: 'Kerkstraat 12, 3500 Hasselt', deadline: overDagen(30), expert_id: CHIARA, ...extra,
})

async function main() {
  console.log('\nAanvragen — diensten en consultancy\n')

  await test('1. Catalogus: de 11 diensten en 14 consultancyopties (branding onder Grafisch ontwerp, Meta en Google onder Advertising)', () => {
    assert.deepEqual(DIENSTEN.map((d) => d.label), ['Social media management', 'Foto- en videografie', 'Content shoot', 'Grafisch ontwerp', 'Websiteontwerp en -ontwikkeling', 'SEO', 'Advertising', 'E-mailmarketing', 'AI-automatisaties', 'Strategie en marketingadvies', 'Overige'])
    assert.deepEqual(CONSULTANCY.map((d) => d.label), ['Strategische marketingconsultancy', 'AI-workshop', 'AI- en automatisatiescan', 'Performance marketing scan', 'Advertising-scan', 'Workflow- en efficiëntiescan', 'Sales operations scan', 'Leadgeneratie- en salesfunnelanalyse', 'CRM- en opvolgingsprocesadvies', 'Website- en conversiescan', 'SEO-scan', 'Social media- en contentstrategie', 'Klantreis- en positioneringsadvies', 'Overige consultancy'])
  })

  await test('2. Validatie: wat-vraag, verplichte velden per dienst, opties en webadres', () => {
    assert.equal(valideerAanvraag({ soort: 'dienst', type: 'seo', wat: 'Beter gevonden worden', periode_van: vandaag }, vandaag).ok, false, 'SEO vraagt de website')
    const seo = { soort: 'dienst', type: 'seo', wat: 'Beter gevonden worden', antwoorden: { website: 'peeters.be', doelen: ['Meer leads', 'Iets anders'], regio: 'Limburg' } }
    assert.match((valideerAanvraag(seo, vandaag) as { fout: string }).fout, /gewenste datum/, 'zonder datum geen aanvraag')
    assert.match((valideerAanvraag({ ...seo, periode_van: overDagen(-1) }, vandaag) as { fout: string }).fout, /verleden/)
    const ok = valideerAanvraag({ ...seo, periode_van: vandaag }, vandaag)
    assert.ok(ok.ok)
    if (ok.ok) { assert.equal(ok.waarde.antwoorden.website, 'https://peeters.be'); assert.deepEqual(ok.waarde.antwoorden.doelen, ['Meer leads']); assert.equal(ok.waarde.locatie, null) }
    assert.equal(valideerAanvraag({ soort: 'dienst', type: 'grafisch', wat: 'Een flyer graag', antwoorden: { huisstijl: 'Misschien' } }, vandaag).ok, false)
    assert.equal(valideerAanvraag({ soort: 'dienst', type: 'onbekend', wat: 'x x x x x' }, vandaag).ok, false)
    assert.equal(valideerAanvraag({ soort: 'dienst', type: 'grafisch', wat: 'kort' }, vandaag).ok, false)
  })

  await test('3. Timing en locatie: geen verleden, logische periode; locatie verplicht bij een shoot, adres bij consultancy op kantoor', () => {
    assert.match((valideerAanvraag({ ...shoot(), deadline: '2020-01-01' }, vandaag) as { fout: string }).fout, /verleden/)
    assert.match((valideerAanvraag({ ...shoot(), periode_van: overDagen(10), periode_tot: overDagen(5) }, vandaag) as { fout: string }).fout, /vóór het begin/)
    assert.match((valideerAanvraag({ ...shoot(), locatie: '' }, vandaag) as { fout: string }).fout, /locatie/)
    const v = valideerAanvraag(shoot(), vandaag)
    assert.ok(v.ok && v.waarde.locatie === 'Kerkstraat 12, 3500 Hasselt' && v.waarde.voorkeursdagen.join() === 'di,do')
    const basis = { soort: 'consultancy', type: 'seo_scan', wat: 'We staan nergens in Google.', periode_van: overDagen(3), antwoorden: { onderwerp: 'Vindbaarheid', website: 'https://peeters.be' } }
    assert.match((valideerAanvraag(basis, vandaag) as { fout: string }).fout, /Waar/)
    assert.equal(valideerAanvraag({ ...basis, antwoorden: { ...basis.antwoorden, vorm: 'Online' }, locatie: 'genegeerd' }, vandaag).ok, true)
    assert.match((valideerAanvraag({ ...basis, antwoorden: { ...basis.antwoorden, vorm: VORM_MET_ADRES } }, vandaag) as { fout: string }).fout, /adres/)
    assert.match((valideerAanvraag({ soort: 'consultancy', type: 'ai_scan', wat: 'Veel handwerk', periode_van: overDagen(3), antwoorden: { vorm: 'Online' } }, vandaag) as { fout: string }).fout, /Onderwerp/)
  })

  await test('4. Relevante experts: enkel zichtbare en actieve teamleden met een passende expertise', () => {
    const lijst = tabellen.personeel as unknown as ExpertBron[]
    const namen = (soort: 'dienst' | 'consultancy', key: string) => relevanteExperts(lijst, vindType(soort, key)!).map((e) => e.voornaam)
    assert.deepEqual(namen('dienst', 'content_shoot'), ['Bram', 'Chiara'], 'student Alida staat niet als expert aan')
    // Branding valt onder grafisch ontwerp: wie "branding" als expertise had, telt hier mee.
    assert.deepEqual(namen('dienst', 'grafisch').sort(), ['Bram', 'Chiara', 'Senne'])
    assert.deepEqual(namen('dienst', 'sea').sort(), ['Bram', 'Marco', 'Pieter-Jan'])
    assert.deepEqual(namen('consultancy', 'ai_workshop'), ['Marco'])
    assert.deepEqual(namen('consultancy', 'seo_scan').sort(), ['Bram', 'Marco'])
    assert.equal(namen('dienst', 'overige').length, 5, 'Overige: iedereen die als expert aan staat')
    const r = relevanteExperts(lijst, vindType('dienst', 'branding')!)
    assert.equal(vindType('dienst', 'branding')!.key, 'grafisch', 'oude aanvragen voor branding horen bij grafisch ontwerp')
    assert.deepEqual(r.find((e) => e.voornaam === 'Bram')!.relevant, ['grafisch'], 'enkel de expertises die passen')
    assert.deepEqual(relevanteExperts(lijst, vindType('dienst', 'sea')!).find((e) => e.voornaam === 'Marco')!.relevant, ['advertising'], 'Google ads = advertising')
  })

  await test('5. Kies jouw expert: naam, foto, rollen en passende expertises; uitgezet of inactief verdwijnt meteen', async () => {
    // Instelling "enkel specialisten" (Instellingen → Team in de klantapp).
    tabellen.app_settings = [{ key: 'team_klantapp', value: { diensten_iedereen: false } }]
    let e = await expertsVoor(db, 'dienst', 'content_shoot')
    assert.deepEqual(e.map((x) => x.naam), ['Bram Reinquin', 'Chiara Walmagh'])
    assert.equal(e[0].foto_url, 'https://opslag.test/personeel/fotos/bram.jpg')
    assert.deepEqual(e[0].rollen, ['Zaakvoerder'])
    assert.deepEqual(e[0].expertises, ['Foto- en videografie'])
    tabellen.personeel.find((x) => x.id === CHIARA)!.expert_zichtbaar = false
    e = await expertsVoor(db, 'dienst', 'content_shoot')
    assert.deepEqual(e.map((x) => x.naam), ['Bram Reinquin'])
    tabellen.personeel.find((x) => x.id === CHIARA)!.expert_zichtbaar = true
  })

  await test('5b. Standaard bij diensten: iedereen die zichtbaar staat, specialisten eerst; consultancy blijft op expertise', async () => {
    tabellen.app_settings = []
    const e = await expertsVoor(db, 'dienst', 'content_shoot')
    assert.equal(e.length, 5, 'Bram, Chiara, Marco, Pieter-Jan en Senne')
    assert.deepEqual(e.slice(0, 2).map((x) => x.naam), ['Bram Reinquin', 'Chiara Walmagh'], 'specialisten bovenaan')
    assert.ok(e[0].specialist && e[1].specialist && !e[4].specialist)
    assert.deepEqual((await expertsVoor(db, 'consultancy', 'ai_workshop')).map((x) => x.naam), ['Marco Castermans'])
  })

  await test('6. Taaknaam en omschrijving in de agenda: altijd herkenbaar als aanvraag, nooit als opdracht', () => {
    assert.equal(clickupNaam('dienst', 'Bakkerij Peeters', 'Content shoot'), 'Dienstenaanvraag – Bakkerij Peeters – Content shoot')
    assert.equal(clickupNaam('consultancy', 'Bakkerij Peeters', 'SEO-scan'), 'Consultancy aanvraag – Bakkerij Peeters – SEO-scan')
    const o = clickupOmschrijving({
      id: 'x', soort: 'consultancy', type: 'seo_scan', type_label: 'SEO-scan', klant: 'Bakkerij Peeters', wat: 'We staan nergens.', briefing: null, aandachtspunten: null,
      antwoorden: { onderwerp: 'Vindbaarheid', vorm: 'Online' }, periode_van: null, periode_tot: null, voorkeursdagen: ['ma'], tijdstippen: [], locatie: null, deadline: null,
      expert_naam: null, ingediend_door: 'Ann', bestanden: [],
    }, 'https://app.nextgenmedia.be/admin/aanvragen?aanvraag=x')
    assert.match(o, /^AANVRAAG – nog geen bevestigde opdracht of boeking/)
    assert.match(o, /Consultancy: duur en eventuele offerte bepalen wij\./)
    assert.doesNotMatch(o, /€|per uur|tarief/i, 'geen uurtarief in de taak')
    assert.match(o, /Expertvoorkeur: Geen voorkeur – stel zelf een expert voor \(voorkeur, nog niet bevestigd\)/)
    assert.match(o, /Onderwerp: Vindbaarheid/)
    assert.match(o, /Voorkeursdagen: Ma/)
    assert.match(o, /Aanvraag in de app: https:\/\/app\.nextgenmedia\.be\/admin\/aanvragen\?aanvraag=x/)
  })

  let eerste: AanvraagRij
  await test('7. Indienen: taak in de lijst "Aanvragen" van de agenda op de gewenste datum, toegewezen aan de gekozen expert, en een mail naar info@', async () => {
    const pad = bouwPad(KLANT, 'application/pdf', crypto.randomUUID())
    const voor = tabellen.ag_items.length
    const { aanvraag } = await maakAanvraag(db, KLANT, { ...shoot(), bestanden: [{ pad, bestandsnaam: 'moodboard.pdf', mimetype: 'application/pdf', grootte: 12000 }] }, door)
    eerste = aanvraag
    assert.equal(aanvraag.status, 'ontvangen')
    assert.equal(aanvraag.expert_naam, 'Chiara Walmagh')
    assert.equal(aanvraag.clickup_status, 'ok')
    assert.equal(tabellen.ag_items.length, voor + 1)
    const taak = taakVan(aanvraag)
    assert.ok(taak, 'de taak heeft een vaste terugverwijzing naar de aanvraag')
    assert.equal(aanvraag.ag_item_id, taak.id)
    assert.equal(aanvraag.clickup_url, `/admin/agenda?item=${taak.id}`)
    assert.equal(aanvraag.clickup_task_id ?? null, null, 'geen ClickUp-taak meer')
    assert.equal(taak.lijst_id, AG.LIJST_AANVRAGEN)
    assert.equal(tabellen.ag_lijsten.find((l) => l.id === taak.lijst_id)!.naam, CLICKUP_LIJST)
    assert.equal(taak.titel, 'Dienstenaanvraag – Bakkerij Peeters – Content shoot')
    assert.equal(taak.soort, 'taak')
    assert.equal(taak.status, 'open')
    assert.equal(taak.deadline_op, zoneNaarIso(overDagen(7), '17:00'), 'op de gewenste datum van de klant')
    assert.equal(taak.start_op, null, 'enkel een deadline, geen werkblok')
    assert.equal(taak.client_id, KLANT)
    assert.deepEqual(wieOp(taak.id), [AG.CHIARA], 'toegewezen aan de gekozen expert (Chiara, op naam)')
    assert.equal(aanvraag.team_mail_status, 'ok')
    const mail = resend.verstuurd.at(-1)!
    assert.deepEqual([mail.to].flat(), ['info@nextgenmedia.be'])
    assert.equal(mail.subject, 'Nieuwe dienstenaanvraag – Bakkerij Peeters – Content shoot')
    assert.match(String(mail.text), /Gewenste periode: .+ tot /)
    assert.ok(String(mail.text).includes(`Taak in de agenda: https://app.nextgenmedia.be/admin/agenda?item=${taak.id}`), 'volledige link naar de taak')
    assert.doesNotMatch(String(mail.text), /ClickUp/)
    assert.match(String(mail.html), /admin\/aanvragen\?aanvraag=/)
    assert.match(String(taak.beschrijving), /AANVRAAG – nog geen bevestigde opdracht/)
    assert.match(String(taak.beschrijving), /Locatie: Kerkstraat 12, 3500 Hasselt/)
    assert.match(String(taak.beschrijving), /moodboard\.pdf/)
    assert.equal(tabellen.klant_aanvraag_bestanden.filter((b) => b.aanvraag_id === aanvraag.id).length, 1)
    assert.equal(clickup.verzoeken, 0, 'niets naar ClickUp')
  })

  await test('8. Dubbele klik: zelfde aanvraag, geen tweede taak; een tweede aanvraag komt in dezelfde lijst', async () => {
    const voor = tabellen.ag_items.length, lijsten = tabellen.ag_lijsten.length, mails = resend.verstuurd.length
    const r = await maakAanvraag(db, KLANT, { ...shoot(), aanvraag_sleutel: eerste.aanvraag_sleutel }, door)
    assert.equal(r.herhaald, true)
    assert.equal(tabellen.ag_items.length, voor)
    assert.equal(resend.verstuurd.length, mails, 'geen tweede mail')
    const c = await maakAanvraag(db, KLANT, { aanvraag_sleutel: crypto.randomUUID(), soort: 'consultancy', type: 'seo_scan', wat: 'We staan nergens in Google.', periode_van: vandaag, antwoorden: { onderwerp: 'Vindbaarheid', website: 'https://peeters.be', vorm: 'Online' }, expert_id: MARCO }, door)
    const t = taakVan(c.aanvraag)
    assert.deepEqual(wieOp(t.id), [AG.MARCO], 'Marco teruggevonden op e-mailadres')
    assert.equal(t.deadline_op, zoneNaarIso(vandaag, '17:00'), 'vandaag gekozen = taak vandaag')
    assert.equal(t.titel, 'Consultancy aanvraag – Bakkerij Peeters – SEO-scan')
    assert.equal(t.lijst_id, AG.LIJST_AANVRAGEN)
    assert.equal(resend.verstuurd.at(-1)!.subject, 'Nieuwe consultancy aanvraag – Bakkerij Peeters – SEO-scan')
    assert.equal(tabellen.ag_lijsten.length, lijsten, 'de app maakt geen lijsten aan')
  })

  await test('9. Geweigerd: bestand van een andere klant, of een expert die niet past of uitstaat', async () => {
    const vreemd = bouwPad(ANDER, 'image/png', crypto.randomUUID())
    assert.equal(padVanKlant(vreemd, KLANT), false)
    await assert.rejects(maakAanvraag(db, KLANT, { ...shoot(), bestanden: [{ pad: vreemd, bestandsnaam: 'x.png', mimetype: 'image/png', grootte: 1 }] }, door), (e: unknown) => e instanceof AanvraagFout && /hoort niet/.test(e.publiek))
    // Met "enkel specialisten" past Senne (grafisch) niet bij een shoot; standaard staat iedereen open.
    tabellen.app_settings = [{ key: 'team_klantapp', value: { diensten_iedereen: false } }]
    await assert.rejects(maakAanvraag(db, KLANT, shoot({ expert_id: SENNE }), door), (e: unknown) => e instanceof AanvraagFout && /niet \(meer\) beschikbaar/.test(e.publiek))
    tabellen.app_settings = []
    // Wie niet als expert zichtbaar staat, is nooit te kiezen.
    await assert.rejects(maakAanvraag(db, KLANT, shoot({ expert_id: STUDENT }), door), (e: unknown) => e instanceof AanvraagFout)
  })

  await test('10. Mijn aanvragen: enkel de eigen klant, zonder interne velden', async () => {
    await teamActie(db, eerste, { actie: 'notitie', tekst: 'Intern: Arthur vragen' }, 'Bram')
    const lijst = await aanvragenVanKlant(db, KLANT, 'dienst')
    assert.equal(lijst.length, 1)
    assert.equal(lijst[0].status_label, 'Aanvraag ontvangen')
    const tekst = JSON.stringify(lijst)
    assert.equal(/interne_notitie|Arthur|clickup|ag_item|agenda|scope/.test(tekst), false)
    assert.equal((await aanvragenVanKlant(db, ANDER, 'dienst')).length, 0)
    assert.equal(await aanvraagVanKlant(db, ANDER, eerste.id), null)
  })

  await test('11. Team: scope binnen contract, aanvaarden, intern inplannen; de taak krijgt een regel bij elke stap', async () => {
    let a = await teamActie(db, eerste, { actie: 'status', status: 'in_behandeling' }, 'Bram')
    a = await teamActie(db, a, { actie: 'scope', scope: 'binnen', notitie: '1 ad-hoc shoot per maand in het contract' }, 'Bram')
    await assert.rejects(teamActie(db, a, { actie: 'planning', datum: overDagen(10) }, 'Bram'), (e: unknown) => e instanceof AanvraagFout && /pas in nadat ze aanvaard/.test(e.publiek))
    a = await teamActie(db, a, { actie: 'status', status: 'aanvaard' }, 'Bram')
    a = await teamActie(db, a, { actie: 'toewijzen', personeel_id: BRAM }, 'Bram')
    assert.deepEqual(wieOp(a.ag_item_id!), [AG.BRAM], 'de agenda volgt de toewijzing (Bram, op zijn account)')
    a = await teamActie(db, a, { actie: 'toewijzen', personeel_id: null }, 'Bram')
    assert.deepEqual(wieOp(a.ag_item_id!), [AG.CHIARA], 'zonder toewijzing terug op de gekozen expert')
    a = await teamActie(db, a, { actie: 'toewijzen', personeel_id: CHIARA }, 'Bram')
    a = await teamActie(db, a, { actie: 'planning', datum: overDagen(10), notitie: 'Shoot met Arthur' }, 'Bram')
    assert.equal(a.status, 'ingepland')
    assert.equal(a.scope, 'binnen')
    assert.equal(a.toegewezen_naam, 'Chiara Walmagh')
    assert.deepEqual(wieOp(a.ag_item_id!), [AG.CHIARA])
    const tekst = String(taakVan(a).beschrijving)
    assert.match(tekst, /AANVRAAG – nog geen bevestigde opdracht/, 'de omschrijving blijft staan')
    assert.match(tekst, /Scope: binnen het bestaande contract \(door Bram\)/)
    assert.match(tekst, /Opvolging bevestigd: Chiara Walmagh/)
    assert.match(tekst, /Intern ingepland op .+ \(door Bram\)\.$/, 'nieuwste regel onderaan')
    assert.equal(taakVan(a).status, 'open')
    const d = await teamDetail(db, a.id)
    assert.equal(d!.bestanden[0].url?.startsWith('https://opslag.test/aanvragen/'), true)
    assert.equal(d!.aanvraag.klant, 'Bakkerij Peeters')
  })

  await test('12. Buiten scope met offerte: klant opent en aanvaardt; daarna inplannen', async () => {
    const { aanvraag } = await maakAanvraag(db, KLANT, shoot({ type: 'website', wat: 'Een nieuwe website met webshop', antwoorden: { soort: 'Webshop' }, locatie: null, expert_id: MARCO }), door)
    await assert.rejects(teamActie(db, aanvraag, { actie: 'offerte', url: 'http://onveilig.be' }, 'Marco'), (e: unknown) => e instanceof AanvraagFout && /https/.test(e.publiek))
    let a = await teamActie(db, aanvraag, { actie: 'offerte', titel: 'Offerte webshop', pad: `offertes/${aanvraag.id}/${crypto.randomUUID()}.pdf`, bestandsnaam: 'offerte.pdf', notitie: 'Inclusief 3 maanden support' }, 'Marco')
    assert.equal(a.status, 'offerte')
    assert.equal(a.scope, 'buiten')
    assert.equal(a.offerte_status, 'open')
    const zicht = (await aanvragenVanKlant(db, KLANT, 'dienst')).find((x) => x.id === a.id)!
    assert.equal(zicht.status_label, 'Offerte klaar voor jou')
    assert.equal(zicht.offerte?.heeft_bestand, true)
    a = await klantBeslistOfferte(db, a, 'aanvaard', null, 'Ann Peeters')
    assert.equal(a.status, 'aanvaard')
    assert.equal(a.offerte_beslist_door, 'Ann Peeters')
    await assert.rejects(klantBeslistOfferte(db, a, 'geweigerd', null, 'Ann'), (e: unknown) => e instanceof AanvraagFout && e.status === 409)
    a = await teamActie(db, a, { actie: 'planning', datum: overDagen(20) }, 'Marco')
    assert.equal(a.status, 'ingepland')
  })

  await test('13. Offerte geweigerd: terug bij ons; afwijzen vinkt de taak af met een reden voor de klant', async () => {
    const { aanvraag } = await maakAanvraag(db, KLANT, shoot({ type: 'grafisch', wat: 'Een flyer voor de opendeurdag', antwoorden: {}, locatie: null, expert_id: null }), door)
    assert.deepEqual(wieOp(aanvraag.ag_item_id!), [], 'geen voorkeur = nog niemand toegewezen')
    let a = await teamActie(db, aanvraag, { actie: 'offerte', url: 'https://docs.example/offerte' }, 'Bram')
    a = await klantBeslistOfferte(db, a, 'geweigerd', 'Te duur', 'Ann')
    assert.equal(a.status, 'in_behandeling')
    assert.equal(a.offerte_reden, 'Te duur')
    assert.match(String(taakVan(a).beschrijving), /Offerte GEWEIGERD door Ann via het klantportaal\. Reden: Te duur/)
    a = await teamActie(db, a, { actie: 'status', status: 'afgewezen', reden_klant: 'We kunnen dit niet goedkoper.' }, 'Bram')
    const taak = taakVan(a)
    assert.equal(taak.status, 'klaar', 'taak afgevinkt')
    assert.ok(taak.afgerond_op)
    assert.match(String(taak.beschrijving), /Reden voor de klant: We kunnen dit niet goedkoper\./)
    const zicht = (await aanvragenVanKlant(db, KLANT, 'dienst')).find((x) => x.id === a.id)!
    assert.equal(zicht.status_label, STATUS.afgewezen.klant)
    assert.equal(zicht.reden_klant, 'We kunnen dit niet goedkoper.')
  })

  await test('14. Intrekken door de klant: enkel zolang wij nog niets beslisten', async () => {
    const { aanvraag } = await maakAanvraag(db, KLANT, shoot({ type: 'social_media', wat: 'Maandelijks 8 posts', antwoorden: {}, locatie: null, expert_id: null }), door)
    const a = await klantTrektIn(db, aanvraag, 'Ann')
    assert.equal(a.status, 'ingetrokken')
    assert.equal(taakVan(a).status, 'klaar', 'ingetrokken = taak afgevinkt')
    assert.match(String(taakVan(a).beschrijving), /Aanvraag INGETROKKEN door Ann via het klantportaal\./)
    await assert.rejects(klantTrektIn(db, eerste, 'Ann'), (e: unknown) => e instanceof AanvraagFout && e.status === 409)
    await assert.rejects(teamActie(db, a, { actie: 'status', status: 'aanvaard' }, 'Bram'), (e: unknown) => e instanceof AanvraagFout)
  })

  await test('15. Antwoord van de agenda onderweg kwijt: aanvraag blijft, "opnieuw" vindt de taak terug zonder dubbel', async () => {
    dbStoring.verliesAntwoord.add('ag_items')
    const voor = tabellen.ag_items.length
    const { aanvraag } = await maakAanvraag(db, KLANT, shoot({ type: 'email', wat: 'Een maandelijkse nieuwsbrief', antwoorden: {}, locatie: null, expert_id: null }), door)
    assert.equal(aanvraag.clickup_status, 'fout')
    assert.ok(aanvraag.clickup_fout)
    assert.equal(tabellen.ag_items.length, voor + 1, 'de taak kwam wel in de agenda')
    assert.match(String(resend.verstuurd.at(-1)!.text), /Let op: de taak in de agenda kon niet aangemaakt worden/)
    const x = await teamActie(db, aanvraag, { actie: 'clickup_opnieuw' }, 'Bram')
    assert.equal(x.clickup_status, 'ok')
    assert.equal(tabellen.ag_items.length, voor + 1, 'teruggevonden op de terugverwijzing')
    assert.equal(x.ag_item_id, taakVan(aanvraag).id)
  })

  await test('16. Deadline en lijst: zonder gewenste datum geen deadline; zonder lijst "Aanvragen" de lijst van NextGenMedia', async () => {
    assert.equal(clickupConfigured(), false, 'ClickUp staat uit, ook met een sleutel in de omgeving')
    // Een oudere aanvraag zonder datum: geen deadline (vroeger zette een ClickUp-automatisering er een vaste datum op).
    const oud = { ...eerste, id: crypto.randomUUID(), aanvraag_sleutel: crypto.randomUUID(), periode_van: null, periode_tot: null, ag_item_id: null, clickup_status: 'wacht', clickup_url: null }
    tabellen.klant_aanvragen.push(oud)
    const x = await stapClickup(db, oud as AanvraagRij)
    assert.equal(x.clickup_status, 'ok')
    assert.equal(taakVan(oud).deadline_op, null)
    // De lijst "Aanvragen" staat in de prullenbak: de taak komt in de lijst NextGenMedia (niet in de contentkalender).
    const lijst = tabellen.ag_lijsten.find((l) => l.id === AG.LIJST_AANVRAGEN)!
    lijst.verwijderd_op = new Date().toISOString()
    const { aanvraag } = await maakAanvraag(db, KLANT, shoot({ type: 'branding', wat: 'Een nieuw logo en huisstijl', antwoorden: {}, locatie: null, expert_id: null }), door)
    lijst.verwijderd_op = null
    assert.equal(taakVan(aanvraag).lijst_id, AG.LIJST_NGM)
    assert.equal(taakVan(aanvraag).deadline_op, zoneNaarIso(overDagen(7), '17:00'))
    assert.equal(clickup.verzoeken, 0)
  })

  await test('17. Mail naar info@ lukt niet: de aanvraag staat er wel, met de fout erbij voor het team', async () => {
    resend.weiger = 'The nextgenmedia.be domain is not verified'
    const { aanvraag } = await maakAanvraag(db, KLANT, shoot({ type: 'ai', wat: 'Offertes automatisch opmaken', antwoorden: {}, locatie: null, expert_id: null }), door)
    assert.equal(aanvraag.status, 'ontvangen')
    assert.equal(aanvraag.clickup_status, 'ok')
    assert.equal(aanvraag.team_mail_status, 'fout')
    assert.match(String(aanvraag.team_mail_fout), /not verified/)
  })

  await test('18. In de API rondt de agenda af na het antwoord; een fout in de agenda laat een actie niet mislukken', async () => {
    const { aanvraag } = await maakAanvraag(db, KLANT, shoot({ type: 'branding', wat: 'Een nieuwe huisstijl', antwoorden: {}, locatie: null, expert_id: null }), door)
    const achtergrond: Promise<unknown>[] = []
    const voor = String(taakVan(aanvraag).beschrijving)
    let x = await teamActie(db, aanvraag, { actie: 'status', status: 'in_behandeling' }, 'Bram', { achtergrond: (p) => { achtergrond.push(p) } })
    assert.equal(x.status, 'in_behandeling')
    assert.equal(achtergrond.length, 1, 'de agenda loopt op de achtergrond')
    await Promise.all(achtergrond)
    const na = String(taakVan(aanvraag).beschrijving)
    assert.ok(na.startsWith(voor) && na.length > voor.length, 'er kwam een regel bij')
    assert.match(na, /Status: .+ \(door Bram\)\.$/)
    // Agenda onbereikbaar: de status staat er toch.
    const echteFrom = nepDb.from
    nepDb.from = ((t: string) => { if (t === 'ag_items') throw new TypeError('fetch failed'); return echteFrom(t) }) as typeof nepDb.from
    try { x = await teamActie(db, x, { actie: 'status', status: 'aanvaard' }, 'Bram') } finally { nepDb.from = echteFrom }
    assert.equal(x.status, 'aanvaard')
    assert.equal(String(taakVan(aanvraag).beschrijving), na, 'agenda ongewijzigd')
    assert.equal(clickup.verzoeken, 0)
  })

  console.log(`\n${n} tests geslaagd\n`)
}

main().catch((e) => { console.error(e); process.exit(1) })
