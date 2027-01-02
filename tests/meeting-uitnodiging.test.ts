// Uitnodiging van de app zelf (1 dec 2026): vanaf het adres van de organisator, met agendabestand.
//   npx tsx tests/meeting-uitnodiging.test.ts
import assert from 'node:assert/strict'
import {
  viaApp, afzenderVoor, ontvangersVan, bouwUitnodigingIcs, uitnodigingMail, verzendSleutel, volgnummer, vouw, icsUid,
} from '../lib/meetings/uitnodiging'
import { leesIcs } from '../lib/agenda/ics'
import { googleEventId, googleOmschrijving, contactAdres, contactRegel, herinneringsMail } from '../lib/meetings/model'
import { bouwKlantOmschrijving } from '../lib/sales/briefing'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

const ORG = { naam: 'Bram Reinquin', email: 'bram@nextgenmedia.be' }
const m = {
  id: '11111111-2222-3333-4444-555555555555', titel: 'Kennismaking; social media, website', beschrijving: 'Doelen\nBudget',
  starts_at: '2026-12-01T12:00:00.000Z', ends_at: '2026-12-01T13:00:00.000Z', tijdzone: 'Europe/Brussels',
  meet_url: 'https://meet.google.com/abc-defg-hij', vorm: 'online', locatie: null, met_meet: true, google_event_id: null,
  klant_naam: 'Voorbeeld bv', klant_ontvangers: [{ naam: 'Jana Peeters', email: 'Jana@Voorbeeld.be' }],
  deelnemers: [{ naam: 'Bram', email: 'bram@nextgenmedia.be' }, { naam: null, email: 'chiara@nextgenmedia.be' }],
}

test('nieuwe meetings via de app, meetings van vroeger blijven via Google', () => {
  const adres = { organisator_email: 'bram@nextgenmedia.be' }
  assert.equal(viaApp({ ...adres, uitnodiging_status: 'wacht', google_event_id: null }), true)
  // Zonder adres van de organisator kan de app niet in iemands naam uitnodigen: Google, zoals vroeger.
  assert.equal(viaApp({ organisator_email: null, uitnodiging_status: 'wacht', google_event_id: null }), false)
  assert.equal(viaApp({ ...adres, uitnodiging_status: 'verzonden', google_event_id: 'ngmx' }), false)
  assert.equal(viaApp({ ...adres, uitnodiging_status: 'wacht', google_event_id: 'ngmx' }), false)
  assert.equal(viaApp({ uitnodiging_via: 'app', uitnodiging_status: 'verzonden', google_event_id: 'ngmx' }), true)
  assert.equal(viaApp({ uitnodiging_via: 'google', uitnodiging_status: 'wacht' }), false)
  assert.equal(viaApp({ ...adres, uitnodiging_status: 'wacht' }, false), false)
})

test('afzender: eigen domein zelf, anders via het hoofdadres met antwoordadres', () => {
  assert.deepEqual(afzenderVoor(ORG), { from: 'Bram Reinquin <bram@nextgenmedia.be>', replyTo: null })
  assert.deepEqual(afzenderVoor({ naam: 'Marco "M" Castermans', email: 'Marco@NextGenMedia.be' }), { from: 'Marco M Castermans <marco@nextgenmedia.be>', replyTo: null })
  const ander = afzenderVoor({ naam: 'Bram', email: 'bram@ander.be' }, 'info@voorbeeld.be')
  assert.equal(ander.from, 'Bram via NextGenMedia <info@voorbeeld.be>')
  assert.equal(ander.replyTo, 'bram@ander.be')
})

test('ontvangers: klant en deelnemers, zonder de organisator, zonder dubbels', () => {
  const o = ontvangersVan({ ...m, deelnemers: [...m.deelnemers, { naam: 'Jana', email: 'jana@voorbeeld.be' }] }, 'Bram@nextgenmedia.be')
  assert.deepEqual(o.map((p) => p.email), ['jana@voorbeeld.be', 'chiara@nextgenmedia.be'])
})

test('agendabestand: organisator, genodigden, Meet-link, zelfde id als Google, leesbaar', () => {
  const ontv = ontvangersVan(m, ORG.email)
  const uid = icsUid(m, googleEventId)
  assert.equal(uid, `${googleEventId(m.id)}@google.com`)
  const ics = bouwUitnodigingIcs(m, { soort: 'nieuw', organisator: ORG, genodigden: ontv, uid, volgnummer: 42, nu: new Date('2026-11-30T10:00:00Z') })
  const plat = ics.replace(/\r\n /g, '') // gevouwen regels terug aan elkaar
  assert.match(plat, /METHOD:REQUEST\r\n/)
  assert.match(plat, /ORGANIZER;CN="Bram Reinquin":mailto:bram@nextgenmedia\.be/)
  assert.match(plat, /ATTENDEE;CN="Jana Peeters";[^\r]*RSVP=TRUE:mailto:jana@voorbeeld\.be/)
  assert.match(plat, /SEQUENCE:42/)
  assert.ok(plat.includes('SUMMARY:Kennismaking\\; social media\\, website'))
  assert.ok(ics.split('\r\n').every((r) => new TextEncoder().encode(r).length <= 75), 'elke regel hoogstens 75 bytes')
  const [ev] = leesIcs(ics)
  assert.equal(ev.uid, uid)
  assert.equal(ev.titel, 'Kennismaking; social media, website')
  assert.equal(new Date(ev.start_op!).toISOString(), '2026-12-01T12:00:00.000Z')
  assert.equal(new Date(ev.eind_op!).toISOString(), '2026-12-01T13:00:00.000Z')
  assert.equal(ev.organisator?.email, 'bram@nextgenmedia.be')
  assert.deepEqual(ev.deelnemers.map((d) => d.email), ['jana@voorbeeld.be', 'chiara@nextgenmedia.be'])
  assert.equal(ev.meet_url, m.meet_url)
})

test('annulering: METHOD:CANCEL en STATUS:CANCELLED, zonder herinnering', () => {
  const ics = bouwUitnodigingIcs(m, { soort: 'annulering', organisator: ORG, genodigden: ontvangersVan(m, ORG.email), uid: 'x@google.com', volgnummer: 43 })
  assert.match(ics, /METHOD:CANCEL/)
  assert.match(ics, /STATUS:CANCELLED/)
  assert.doesNotMatch(ics, /VALARM/)
})

test('op locatie zonder Meet: het adres, geen link', () => {
  const loc = { ...m, vorm: 'locatie', locatie: 'Corda Campus, Hasselt', met_meet: false }
  const ics = bouwUitnodigingIcs(loc, { soort: 'nieuw', organisator: ORG, genodigden: [], uid: 'x', volgnummer: 1 })
  assert.match(ics, /LOCATION:Corda Campus\\, Hasselt/)
  assert.doesNotMatch(ics, /meet\.google/)
  const mail = uitnodigingMail(loc, { soort: 'nieuw', organisator: ORG, bedrijf: 'NextGenMedia', ontvangers: [] })
  assert.equal(mail.ctaLink, null)
  assert.match(mail.tekst, /Waar: Corda Campus, Hasselt/)
})

test('mail: aanhef met de voornaam van de klant, Meet-knop, ondertekend door de organisator', () => {
  const mail = uitnodigingMail(m, { soort: 'nieuw', organisator: ORG, bedrijf: 'NextGenMedia', ontvangers: ontvangersVan(m, ORG.email) })
  assert.match(mail.onderwerp, /^Uitnodiging: Kennismaking/)
  assert.match(mail.tekst, /^Beste Jana,/)
  assert.match(mail.tekst, /Wanneer: dinsdag 1 december 2026, 13:00 tot 14:00 \(Belgische tijd\)/)
  assert.match(mail.tekst, /Tot dan,\nBram Reinquin\nNextGenMedia$/)
  assert.equal(mail.ctaLink, m.meet_url)
  assert.doesNotMatch(mail.tekst, /—/)
  const upd = uitnodigingMail(m, { soort: 'update', organisator: ORG, bedrijf: 'NextGenMedia', ontvangers: [] })
  assert.match(upd.onderwerp, /^Gewijzigd:/)
  const ann = uitnodigingMail(m, { soort: 'annulering', organisator: ORG, bedrijf: 'NextGenMedia', ontvangers: [] })
  assert.match(ann.onderwerp, /^Geannuleerd:/)
  assert.equal(ann.ctaLink, null)
})

test('eigen adres om te mailen: in de mail, het agendabestand, Google en de herinnering (niet het Gmail-account)', () => {
  assert.equal(contactAdres({ organisator_email: ' Bram@NextGenMedia.be ' }), 'bram@nextgenmedia.be')
  assert.equal(contactAdres({ organisator_email: 'nextgenmedia@gmail.com' }), null)
  assert.equal(contactAdres({ organisator_email: '7462abc@group.calendar.google.com' }), null)
  assert.equal(contactAdres({ organisator_email: null }), null)
  assert.equal(contactRegel({ organisator_naam: 'Bram Reinquin', organisator_email: 'bram@nextgenmedia.be' }), 'Vragen, iets verplaatsen of afzeggen? Mail Bram op bram@nextgenmedia.be.')
  assert.equal(contactRegel({ organisator_naam: null, organisator_email: 'chiara@nextgenmedia.be' }), 'Vragen, iets verplaatsen of afzeggen? Mail naar chiara@nextgenmedia.be.')

  const g = googleOmschrijving({ beschrijving: 'Doelen', organisator_naam: 'Bram', organisator_email: 'bram@nextgenmedia.be' })
  assert.equal(g, 'Vragen, iets verplaatsen of afzeggen? Mail Bram op bram@nextgenmedia.be.\n\nDoelen\n\nIngepland door NextGenMedia.')
  // Zonder bruikbaar adres: zoals vroeger.
  assert.equal(googleOmschrijving({ beschrijving: null, organisator_naam: 'Bram', organisator_email: 'x@gmail.com' }), 'Ingepland door NextGenMedia.')

  const mail = uitnodigingMail(m, { soort: 'nieuw', organisator: ORG, bedrijf: 'NextGenMedia', ontvangers: ontvangersVan(m, ORG.email) })
  assert.match(mail.tekst, /Past het moment niet of wil je afzeggen\? Antwoord gewoon op deze mail of mail naar bram@nextgenmedia\.be\./)
  const ann = uitnodigingMail(m, { soort: 'annulering', organisator: ORG, bedrijf: 'NextGenMedia', ontvangers: [] })
  assert.match(ann.tekst, /Antwoord gewoon op deze mail of mail naar bram@nextgenmedia\.be\./)
  const zonder = uitnodigingMail(m, { soort: 'nieuw', organisator: { naam: 'Bram', email: 'bram@gmail.com' }, bedrijf: 'NextGenMedia', ontvangers: [] })
  assert.match(zonder.tekst, /Antwoord gewoon op deze mail\./)
  assert.doesNotMatch(zonder.tekst, /gmail/)

  const ics = bouwUitnodigingIcs(m, { soort: 'nieuw', organisator: ORG, genodigden: [], uid: 'x', volgnummer: 1 })
  const plat = ics.replace(/\r\n /g, '')
  assert.ok(plat.includes('DESCRIPTION:Vragen\\, iets verplaatsen of afzeggen? Mail Bram op bram@nextgenmedia.be.'))
  assert.match(plat, /ORGANIZER;CN="Bram Reinquin":mailto:bram@nextgenmedia\.be/)

  const h = herinneringsMail({ klant_naam: 'X', titel: 'Call', starts_at: m.starts_at, meet_url: null, beschrijving: null, organisator_naam: 'Bram', organisator_email: 'bram@nextgenmedia.be', ontvangers: [{ naam: 'Jana', email: 'jana@voorbeeld.be' }] })
  assert.match(h.tekst, /Lukt het toch niet\? Mail naar bram@nextgenmedia\.be, dan zoeken we een ander moment\./)
  const h2 = herinneringsMail({ klant_naam: 'X', titel: 'Call', starts_at: m.starts_at, meet_url: null, beschrijving: null, organisator_naam: 'Bram', ontvangers: [] })
  assert.doesNotMatch(h2.tekst, /Lukt het toch niet/)

  // Verkoopafspraak met een lead: Google stuurt die zelf, dus het adres staat in de omschrijving.
  const lead = bouwKlantOmschrijving({ merk: 'NextGenMedia', meetUrl: 'https://meet.google.com/a', closerNaam: 'Marco', closerEmail: 'marco@nextgenmedia.be' })
  assert.match(lead, /Mail Marco op marco@nextgenmedia\.be\.$/)
  assert.equal(bouwKlantOmschrijving({ merk: 'NextGenMedia' }), 'Afspraak met NextGenMedia')
  assert.doesNotMatch(lead, /—/)
})

test('verplaatst: onderwerp "Verplaatst", het oude moment in de tekst; enkel als het moment echt veranderde', () => {
  const nieuw = { ...m, starts_at: '2026-12-08T09:00:00.000Z', ends_at: '2026-12-08T09:30:00.000Z' }
  const o = { soort: 'update' as const, organisator: ORG, bedrijf: 'NextGenMedia', ontvangers: ontvangersVan(nieuw, ORG.email) }
  const v = uitnodigingMail(nieuw, { ...o, verplaatstVan: { starts_at: m.starts_at, ends_at: m.ends_at } })
  assert.match(v.onderwerp, /^Verplaatst: /)
  assert.match(v.tekst, /is verplaatst\. Ze stond op .+ om \d{2}:\d{2}\. Dit is het nieuwe moment:/)
  assert.match(v.tekst, /Wanneer: dinsdag 8 december 2026, 10:00 tot 10:30/)
  assert.match(v.tekst, /schuift de meeting in je agenda mee/)
  assert.doesNotMatch(v.tekst, /—/)
  // Zelfde moment (bv. enkel de beschrijving aangepast): gewoon "Gewijzigd".
  assert.match(uitnodigingMail(nieuw, { ...o, verplaatstVan: { starts_at: nieuw.starts_at, ends_at: nieuw.ends_at } }).onderwerp, /^Gewijzigd: /)
  assert.match(uitnodigingMail(nieuw, o).onderwerp, /^Gewijzigd: /)
  // Een nieuwe uitnodiging blijft een uitnodiging, ook met een vorig moment erbij.
  assert.match(uitnodigingMail(nieuw, { ...o, soort: 'nieuw', verplaatstVan: { starts_at: m.starts_at, ends_at: m.ends_at } }).onderwerp, /^Uitnodiging: /)
})

test('verzendsleutel: zelfde inhoud = zelfde sleutel, ander uur = andere', () => {
  const o = ontvangersVan(m, ORG.email)
  assert.equal(verzendSleutel(m, 'nieuw', o), verzendSleutel({ ...m }, 'nieuw', [...o].reverse()))
  assert.notEqual(verzendSleutel(m, 'nieuw', o), verzendSleutel({ ...m, starts_at: '2026-12-01T13:00:00.000Z' }, 'nieuw', o))
  assert.notEqual(verzendSleutel(m, 'nieuw', o), verzendSleutel(m, 'update', o))
})

test('volgnummer stijgt altijd; vouwen knipt geen tekens door', () => {
  assert.ok(volgnummer(Date.UTC(2026, 11, 2)) > volgnummer(Date.UTC(2026, 11, 1)))
  const lang = 'DESCRIPTION:' + 'é'.repeat(100)
  const delen = vouw(lang).split('\r\n')
  assert.ok(delen.every((d) => new TextEncoder().encode(d).length <= 75))
  assert.equal(delen.map((d, i) => (i ? d.slice(1) : d)).join(''), lang)
})

console.log(`\n${n} tests geslaagd`)
