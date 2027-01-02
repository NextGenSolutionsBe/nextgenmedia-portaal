// Verkoop: mail vanuit de bellijst en een afspraak aanvragen via de link.
// Uitvoeren: npx tsx tests/bellijst-mail.test.ts
import assert from 'node:assert/strict'
import {
  voornaamVan, aanhef, handtekening, belMailVoorstellen, isAlgemeenAdres, adresVoorstellen, belMailAfzender,
  aanvraagStartUren, aanvraagKandidaten, vrijeAanvraagMomenten, metRit, momentenPerDag, valideerAanvraag, weekdag,
} from '../lib/bellijsten/mail'
import { buildEmailHtml, buildEmailText } from '../lib/email-html'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }

console.log('\nVerkoop — mail en afspraak aanvragen\n')

test('voornaam: titels weg, enkel de voornaam, geen e-mail of cijfers', () => {
  assert.equal(voornaamVan('Wim Peeters'), 'Wim')
  assert.equal(voornaamVan('Dhr. wim Peeters'), 'Wim')
  assert.equal(voornaamVan('Mevrouw An Claes'), 'An')
  assert.equal(voornaamVan('info@bedrijf.be'), '')
  assert.equal(voornaamVan(''), '')
  assert.equal(aanhef('Wim'), 'Beste Wim,')
  assert.equal(aanhef(''), 'Beste,')
})

test('handtekening: groetjes met de naam van wie belt en het bedrijf', () => {
  assert.equal(handtekening({ naam: 'Chiara Walmagh' }, 'nextgenmedia'), 'Groetjes,\nChiara Walmagh\nNextGenMedia')
  assert.equal(handtekening({ naam: 'Marco Castermans', telefoon: '+32 470 00 00 00' }, 'nextgensolutions'), 'Groetjes,\nMarco Castermans\nNextGenSolutions\n+32 470 00 00 00')
})

test('voorstellen: drie per bedrijf, aanhef bovenaan, handtekening onderaan', () => {
  const v = belMailVoorstellen({ voornaam: 'Wim', afzender: { naam: 'Bram Reinquin' } })
  assert.equal(v.length, 6)
  for (const m of ['nextgenmedia', 'nextgensolutions'] as const) {
    assert.deepEqual(v.filter((x) => x.merk === m).map((x) => x.soort).sort(), ['afspraak', 'terugbellen', 'voorstellen'])
  }
  for (const x of v) {
    assert.ok(x.tekst.startsWith('Beste Wim,'))
    assert.ok(x.tekst.endsWith(`Bram Reinquin\n${x.merk === 'nextgenmedia' ? 'NextGenMedia' : 'NextGenSolutions'}`))
    assert.ok(!x.tekst.includes('—'), 'geen lange streepjes')
    assert.ok(!/https?:\/\//.test(x.tekst), 'links staan enkel in de knoppen')
  }
  assert.ok(belMailVoorstellen({ voornaam: '', afzender: { naam: 'Bram' } })[0].tekst.startsWith('Beste,'))
})

test('algemeen adres: voorstel voornaam@ op hun domein, nooit bij gmail of een persoonlijk adres', () => {
  assert.equal(isAlgemeenAdres('info@peeters.be'), true)
  assert.equal(isAlgemeenAdres('wim@peeters.be'), false)
  const v = adresVoorstellen({ email: 'info@peeters.be', website: null, contactpersoon: 'Wim Peeters' })
  assert.deepEqual(v.map((x) => x.email), ['wim@peeters.be', 'wim.peeters@peeters.be'])
  assert.deepEqual(adresVoorstellen({ email: 'wim@peeters.be', website: null, contactpersoon: 'Wim Peeters' }), [])
  assert.deepEqual(adresVoorstellen({ email: 'info@gmail.com', website: null, contactpersoon: 'Wim Peeters' }), [])
})

test('afzender: eigen adres, Solutions via terugval met antwoorden naar je eigen adres', () => {
  const m = belMailAfzender({ naam: 'Bram Reinquin', email: 'bram@nextgenmedia.be' })
  assert.ok(m.from.includes('bram@nextgenmedia.be'))
  assert.equal(m.terugval, false)
  const s = belMailAfzender({ naam: 'Jonathan De Prest', email: 'jonathan@nextgensolutions.be' })
  assert.equal(s.terugval, true)
  assert.equal(s.replyTo, 'jonathan@nextgensolutions.be')
  const g = belMailAfzender({ naam: 'Iemand', email: 'iemand@gmail.com' })
  assert.ok(g.from.includes('info@nextgenmedia.be'))
  assert.equal(g.replyTo, 'iemand@gmail.com')
})

test('momenten: 9 tot 17, halfuur, laatste om 16:30', () => {
  const u = aanvraagStartUren()
  assert.equal(u[0], '09:00')
  assert.equal(u[u.length - 1], '16:30')
  assert.equal(u.length, 16)
})

test('kandidaten: vanaf morgen, enkel werkdagen, Belgische tijd', () => {
  const k = aanvraagKandidaten(new Date('2026-12-18T10:00:00Z'), 7) // vrijdag
  assert.ok(k.length > 0)
  assert.equal(k[0], '2026-12-21T08:00:00.000Z') // maandag 9:00 in Brussel
  for (const iso of k) {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels' }).format(new Date(iso))
    assert.ok(weekdag(d) <= 5, `geen weekend: ${iso}`)
    assert.ok(d > '2026-12-18', 'vandaag niet')
  }
})

test('vrij: overlap en rit eruit, beschikbaarheid telt', () => {
  const k = aanvraagKandidaten(new Date('2026-12-18T10:00:00Z'), 3).filter((x) => x.startsWith('2026-12-21'))
  const tien = Date.parse('2026-12-21T09:00:00Z') // 10:00 Brussel
  const bezet = [metRit({ start: tien, end: tien + 3600000 }, 30, 30)] // 9:30–11:30 Brussel
  const vrij = vrijeAanvraagMomenten(k, { bezet })
  assert.ok(vrij.includes('2026-12-21T08:00:00.000Z')) // 9:00 vrij
  assert.ok(!vrij.includes('2026-12-21T08:30:00.000Z')) // 9:30 bezet (rit)
  assert.ok(!vrij.includes('2026-12-21T10:00:00.000Z')) // 11:00 bezet (rit terug)
  assert.ok(vrij.includes('2026-12-21T10:30:00.000Z')) // 11:30 weer vrij
  const enkelNamiddag = vrijeAanvraagMomenten(k, { bezet: [], beschikbaar: [{ weekdag: 1, van: '13:00', tot: '17:00' }] })
  assert.equal(enkelNamiddag[0], '2026-12-21T12:00:00.000Z')
  assert.equal(momentenPerDag(vrij)[0].slots[0].uur, '09:00')
})

test('aanvraag nakijken: enkel een moment uit de lijst, naam en e-mail verplicht, honeypot', () => {
  const nu = new Date('2026-12-18T10:00:00Z')
  const goed = valideerAanvraag({ start: '2026-12-21T08:00:00.000Z', naam: ' Wim  Peeters ', email: 'WIM@peeters.be' }, nu)
  assert.ok(goed.ok)
  if (goed.ok) { assert.equal(goed.waarde.naam, 'Wim Peeters'); assert.equal(goed.waarde.email, 'wim@peeters.be'); assert.equal(goed.waarde.endsAt, '2026-12-21T08:30:00.000Z') }
  assert.equal(valideerAanvraag({ start: '2026-12-20T08:00:00.000Z', naam: 'Wim', email: 'wim@peeters.be' }, nu).ok, false) // zondag
  assert.equal(valideerAanvraag({ start: '2026-12-21T07:00:00.000Z', naam: 'Wim', email: 'wim@peeters.be' }, nu).ok, false) // 8:00
  assert.equal(valideerAanvraag({ start: '2026-12-21T08:00:00.000Z', naam: 'Wim', email: 'geen-adres' }, nu).ok, false)
  assert.equal(valideerAanvraag({ start: '2026-12-21T08:00:00.000Z', naam: 'Wim', email: 'wim@peeters.be', website: 'x' }, nu).ok, false)
})

test('mail: tweede knop enkel met een https-link, ook in de tekstversie; zonder tweede knop niets anders', () => {
  const basis = { bodyText: 'Hallo Wim', ctaText: 'Afspraak aanvragen', ctaLink: 'https://app.nextgenmedia.be/afspraak/abc' }
  const zonder = buildEmailHtml(basis as never)
  const met = buildEmailHtml({ ...basis, cta2Text: 'Website bekijken', cta2Link: 'https://www.nextgensolutions.be', merk: 'nextgensolutions' } as never)
  assert.ok(met.includes('https://www.nextgensolutions.be') && met.includes('Hallo Wim'))
  assert.ok(!zonder.includes('Website bekijken'))
  assert.ok(!buildEmailHtml({ ...basis, cta2Text: 'X', cta2Link: 'javascript:alert(1)' } as never).includes('javascript:'))
  assert.ok(buildEmailText({ ...basis, cta2Text: 'Website bekijken', cta2Link: 'https://www.nextgenmedia.be' } as never).includes('https://www.nextgenmedia.be'))
})

console.log(`\n${n} tests geslaagd\n`)
