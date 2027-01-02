// E-mailhandtekening per persoon en per huisstijl (16 dec 2026).
// Uitvoeren: npx tsx tests/mail-handtekening.test.ts
import assert from 'node:assert/strict'
import { handtekeningVoor, splitsAfsluiter, handtekeningHtml, handtekeningTekst, STANDAARD_GROET } from '../lib/mail-handtekening'
import { buildEmailHtml, buildEmailText } from '../lib/email-html'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }

console.log('\nE-mailhandtekening\n')

test('Bram: Media bij NextGenMedia, Solutions bij NextGenSolutions, Agency apart', () => {
  const media = handtekeningVoor('bram@nextgenmedia.be', 'nextgenmedia')!
  const sol = handtekeningVoor('Bram@NextGenMedia.be ', 'nextgensolutions')!
  const ag = handtekeningVoor('bram@nextgenmedia.be', 'agency')!
  assert.equal(media.naam, 'NextGenMedia')
  assert.equal(media.email, 'info@nextgenmedia.be')
  assert.ok(media.logo.endsWith('/handtekeningen/bram/media/logo.gif'))
  assert.equal(sol.naam, 'NextGenSolutions')
  assert.equal(sol.email, 'info@nextgensolutions.be')
  assert.ok(sol.foto.endsWith('/handtekeningen/bram/solutions/foto.png'))
  assert.equal(ag.naam, 'NextGen Agency')
  assert.equal(ag.email, null)
  // zonder merk = NextGenMedia, zoals de mails zelf
  assert.equal(handtekeningVoor('bram@nextgenmedia.be', null)!.naam, 'NextGenMedia')
})

test('Marco en Chiara: hun eigen gegevens per merk, de eigen afbeeldingen', () => {
  const marcoMedia = handtekeningVoor('marco@nextgenmedia.be', 'nextgenmedia')!
  assert.equal(`${marcoMedia.voornaam} ${marcoMedia.achternaam}`, 'Marco Castermans')
  assert.equal(marcoMedia.functie, 'Zaakvoerder · Websites & verkoop')
  assert.equal(marcoMedia.telefoonLink, '+32468493376')
  assert.equal(marcoMedia.email, 'marco@nextgenmedia.be')
  assert.ok(marcoMedia.foto.endsWith('/handtekeningen/marco/media/foto.png'))
  assert.ok(marcoMedia.linkedin!.includes('marco-castermans'))
  assert.equal(handtekeningVoor('marco@nextgenmedia.be', 'nextgensolutions')!.email, 'info@nextgensolutions.be')
  const chiaraSol = handtekeningVoor('chiara@nextgenmedia.be', 'nextgensolutions')!
  assert.equal(chiaraSol.functie, 'Zaakvoerder · Content & planning')
  assert.equal(chiaraSol.telefoon, '+32 493 47 42 63')
  assert.equal(chiaraSol.linkedin, null)
  assert.ok(chiaraSol.logo.endsWith('/handtekeningen/chiara/solutions/logo.gif'))
  assert.equal(handtekeningVoor('chiara@nextgenmedia.be', 'nextgenmedia')!.email, 'chiara@nextgenmedia.be')
  assert.equal(handtekeningVoor('chiara@nextgenmedia.be', 'agency')!.email, null)
  // Chiara heeft geen LinkedIn: geen icoon in de handtekening
  assert.ok(!handtekeningHtml(chiaraSol).includes('LinkedIn'))
})

test('Onbekenden en geen login: geen handtekening, de mail blijft zoals ze was', () => {
  assert.equal(handtekeningVoor('jonathan@nextgensolutions.be', 'nextgensolutions'), null)
  assert.equal(handtekeningVoor(null, 'nextgenmedia'), null)
  assert.equal(handtekeningVoor('', 'nextgenmedia'), null)
})

test('Automatische meetingmails eindigen op "Tot dan," met naam en bedrijf: de groet blijft, de naam zit in de handtekening', () => {
  assert.deepEqual(splitsAfsluiter('Beste Wim,\n\nTot morgen om 10:00.\n\nTot dan,\nChiara Walmagh\nNextGenMedia'), { tekst: 'Beste Wim,\n\nTot morgen om 10:00.', groet: 'Tot dan,' })
})

test('afsluiter: groet blijft, naam en bedrijf eronder gaan weg', () => {
  assert.deepEqual(splitsAfsluiter('Beste Wim,\n\nTot later.\n\nGroetjes,\nBram Reinquin\nNextGenMedia\n+32 469 66 99 19'), { tekst: 'Beste Wim,\n\nTot later.', groet: 'Groetjes,' })
  assert.deepEqual(splitsAfsluiter('Beste,\n\nKlik hieronder.\n\nMet vriendelijke groet,\nNextGenMedia'), { tekst: 'Beste,\n\nKlik hieronder.', groet: 'Met vriendelijke groet,' })
  assert.deepEqual(splitsAfsluiter('Hoi\n\nGroetjes\nNextGenMedia\n'), { tekst: 'Hoi', groet: 'Groetjes' })
  assert.deepEqual(splitsAfsluiter('Hoi,\n\nTot dan,\nBram Reinquin\nNextGenMedia'), { tekst: 'Hoi,', groet: 'Tot dan,' })
  assert.deepEqual(splitsAfsluiter('Hoi,\nKlik hieronder.\nMet vriendelijke groeten,\nBram'), { tekst: 'Hoi,\nKlik hieronder.', groet: 'Met vriendelijke groeten,' })
})

test('afsluiter: zonder groet of met een lange zin erna blijft de tekst ongewijzigd', () => {
  assert.deepEqual(splitsAfsluiter('Beste Wim,\n\nKlik op de knop.'), { tekst: 'Beste Wim,\n\nKlik op de knop.', groet: null })
  const lang = 'Groetjes,\nIk wou nog zeggen dat we volgende week nog eens langskomen om alles samen te overlopen.'
  assert.deepEqual(splitsAfsluiter(lang), { tekst: lang, groet: null })
  // "groet" midden in een zin telt niet
  assert.equal(splitsAfsluiter('Doe de groeten aan Wim.').groet, null)
})

test('html: gegevens, foto, LinkedIn en de groet uit de tekst (anders de standaardgroet)', () => {
  const h = handtekeningVoor('bram@nextgenmedia.be', 'nextgenmedia')!
  const html = handtekeningHtml(h, 'Groetjes,')
  for (const x of ['Groetjes,', 'Zaakvoerder · Strategie &amp; marketing', 'tel:+32469669919', '+32 469 66 99 19', 'mailto:info@nextgenmedia.be', 'Corda Campus, Hal A', 'Kempische Steenweg 303', '3500 Hasselt - België', 'NEXTGENMEDIA.BE', 'linkedin.com/in/bram-reinquin', '/bram/media/foto.png', '/bram/media/logo.gif']) assert.ok(html.includes(x), x)
  assert.ok(handtekeningHtml(h, null).includes(STANDAARD_GROET))
  assert.ok(handtekeningHtml(h, '<script>').includes('&lt;script&gt;') && !handtekeningHtml(h, '<script>').includes('<script>'))
  const ag = handtekeningHtml(handtekeningVoor('bram@nextgenmedia.be', 'agency')!)
  assert.ok(!ag.includes('mailto:') && ag.includes('NEXTGENAGENCY.BE'))
  const sol = handtekeningHtml(handtekeningVoor('bram@nextgenmedia.be', 'nextgensolutions')!)
  assert.ok(sol.includes('#2350f5') && sol.includes('mailto:info@nextgensolutions.be'))
})

test('mail met handtekening: geen dubbele groet, handtekening onder de knoppen, tekstversie ook', () => {
  const h = handtekeningVoor('bram@nextgenmedia.be', 'nextgensolutions')
  const opts = { bodyText: 'Beste Wim,\n\nZie hieronder.\n\nGroetjes,\nBram Reinquin\nNextGenSolutions', ctaText: 'Afspraak aanvragen', ctaLink: 'https://app.nextgenmedia.be/afspraak/x', merk: 'nextgensolutions' as const, handtekening: h }
  const html = buildEmailHtml(opts)
  assert.equal(html.split('Groetjes,').length - 1, 1)
  assert.ok(html.indexOf('Afspraak aanvragen') < html.indexOf('Groetjes,'))
  assert.ok(html.includes('NEXTGENSOLUTIONS.BE') && !html.includes('NEXTGENMEDIA.BE'))
  const text = buildEmailText(opts)
  assert.ok(text.startsWith('Beste Wim,\n\nZie hieronder.'))
  assert.ok(text.includes('Groetjes,\nBram Reinquin\nZaakvoerder'))
  assert.equal(text.split('Groetjes,').length - 1, 1)
  assert.ok(handtekeningTekst(h!).includes('nextgensolutions.be'))
})

test('zonder handtekening: de mail blijft exact zoals ze was', () => {
  const opts = { bodyText: 'Beste,\n\nMet vriendelijke groet,\nNextGenMedia', merk: 'nextgenmedia' as const }
  assert.equal(buildEmailHtml(opts), buildEmailHtml({ ...opts, handtekening: null }))
  assert.equal(buildEmailText(opts), buildEmailText({ ...opts, handtekening: null }))
  assert.ok(buildEmailHtml(opts).includes('Met vriendelijke groet,<br>NextGenMedia'))
  assert.ok(!buildEmailHtml(opts).includes('/handtekeningen/'))
})

console.log(`\n${n} tests geslaagd\n`)
