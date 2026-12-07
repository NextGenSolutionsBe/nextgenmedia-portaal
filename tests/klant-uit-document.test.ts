// De klant uit een contract of offerte: nakijken wat de AI las (7 dec 2026).
// Uitvoeren: npx tsx tests/klant-uit-document.test.ts
import assert from 'node:assert/strict'
import { bestaandeKlant, hoortBijVoorstel, klantRegel, klantUitAntwoord, leesKlantUitDocument, watErInStaat } from '../lib/clients/uit-document'
import { leesAcVoorstel } from '../lib/algemene-contracten/model'

let n = 0
const t = (naam: string, f: () => void) => { f(); n++; console.log(`ok ${n} - ${naam}`) }

const VOLLEDIG = {
  bedrijfsnaam: 'Voorbeeld Bouw BV', btw_nummer: 'BE 0123.456.749', contactpersoon: 'Jan Voorbeeld',
  email: 'Jan@Voorbeeld-Bouw.be', telefoon: '+32 470 12 34 56', straat: 'Dorpsstraat 12 bus 3', postcode: '3500', gemeente: 'Hasselt',
}

t('alles wat klopt komt mee, netjes', () => {
  const k = leesKlantUitDocument(VOLLEDIG)
  assert.ok(k)
  assert.equal(k.company_name, 'Voorbeeld Bouw BV')
  assert.equal(k.btw_nummer, 'BE0123456749')
  assert.equal(k.email, 'jan@voorbeeld-bouw.be')
  assert.equal(k.contact_name, 'Jan Voorbeeld')
  assert.equal(k.telefoon, '+32 470 12 34 56')
  assert.deepEqual([k.adres_straat, k.adres_postcode, k.adres_gemeente], ['Dorpsstraat 12 bus 3', '3500', 'Hasselt'])
})

t('ons eigen bedrijf is nooit de klant', () => {
  assert.equal(leesKlantUitDocument({ ...VOLLEDIG, bedrijfsnaam: 'NextGen Agency BV' }), null)
  assert.equal(leesKlantUitDocument({ ...VOLLEDIG, bedrijfsnaam: 'NextGenMedia' }), null)
  assert.equal(leesKlantUitDocument({ ...VOLLEDIG, bedrijfsnaam: 'nextgensolutions' }), null)
  // Wel een klant met "Next Generation" in de naam.
  assert.ok(leesKlantUitDocument({ ...VOLLEDIG, bedrijfsnaam: 'Next Generation Bakkers' }))
  const k = leesKlantUitDocument({ ...VOLLEDIG, btw_nummer: 'BE1044.961.303', email: 'info@nextgenmedia.be', contactpersoon: 'Bram Reinquin', straat: 'Kempische Steenweg 293/16 B', gemeente: 'Hasselt' })
  assert.ok(k)
  assert.equal(k.btw_nummer, null)
  assert.equal(k.email, null)
  assert.equal(k.contact_name, null)
  assert.equal(k.adres_straat, null)
  assert.equal(k.adres_gemeente, null)
})

t('een contactpersoon die toevallig Marco heet, blijft staan', () => {
  assert.equal(leesKlantUitDocument({ ...VOLLEDIG, contactpersoon: 'Marco Voorbeeld' })?.contact_name, 'Marco Voorbeeld')
})

t('ongeldig btw-nummer, e-mail of telefoon valt weg, de rest blijft', () => {
  const k = leesKlantUitDocument({ ...VOLLEDIG, btw_nummer: 'BE0123456789', email: 'geen-mail', telefoon: '12' })
  assert.ok(k)
  assert.equal(k.btw_nummer, null) // controlegetal klopt niet
  assert.equal(k.email, null)
  assert.equal(k.telefoon, null)
  assert.equal(k.company_name, 'Voorbeeld Bouw BV')
})

t('zonder naam of met "null" als tekst: geen voorstel', () => {
  assert.equal(leesKlantUitDocument({ ...VOLLEDIG, bedrijfsnaam: null }), null)
  assert.equal(leesKlantUitDocument({ ...VOLLEDIG, bedrijfsnaam: 'null' }), null)
  assert.equal(leesKlantUitDocument(null), null)
  assert.equal(leesKlantUitDocument('Voorbeeld'), null)
  const k = leesKlantUitDocument({ bedrijfsnaam: 'Voorbeeld', email: 'onbekend', telefoon: 'null' })
  assert.ok(k)
  assert.equal(k.email, null)
  assert.equal(k.telefoon, null)
})

t('uit een volledig antwoord van de AI, met of zonder "klant"', () => {
  assert.equal(klantUitAntwoord(`Hier is het: {"klant": ${JSON.stringify(VOLLEDIG)}}`)?.company_name, 'Voorbeeld Bouw BV')
  assert.equal(klantUitAntwoord(JSON.stringify(VOLLEDIG))?.company_name, 'Voorbeeld Bouw BV')
  assert.equal(klantUitAntwoord('{"klant": null}'), null)
  assert.equal(klantUitAntwoord('geen json'), null)
})

t('wat erin staat en één regel voor onder de naam', () => {
  const k = leesKlantUitDocument(VOLLEDIG)!
  assert.deepEqual(watErInStaat(k), ['btw-nummer', 'adres', 'contactpersoon', 'e-mail', 'telefoon'])
  assert.match(klantRegel(k), /BE0123456749 · Jan Voorbeeld · .* · Dorpsstraat 12 bus 3, 3500 Hasselt$/)
  assert.deepEqual(watErInStaat(leesKlantUitDocument({ bedrijfsnaam: 'Kaal BV' })!), [])
})

t('bestaat de klant al: op btw, op naam zonder rechtsvorm, op e-mail', () => {
  const k = leesKlantUitDocument(VOLLEDIG)!
  const lijst = [
    { id: 'a', company_name: 'Iets Anders', email: null, btw_nummer: 'BE0123456749', archived_at: null },
    { id: 'b', company_name: 'Voorbeeld Bouw', email: null, btw_nummer: null, archived_at: null },
  ]
  assert.equal(bestaandeKlant(k, lijst)?.id, 'a') // btw weegt het zwaarst
  assert.equal(bestaandeKlant(k, lijst.slice(1))?.id, 'b')
  assert.equal(bestaandeKlant(k, [{ id: 'c', company_name: 'X', email: 'jan@voorbeeld-bouw.be', btw_nummer: null, archived_at: null }])?.id, 'c')
  assert.equal(bestaandeKlant(k, [{ id: 'd', company_name: 'Ander bedrijf', email: null, btw_nummer: null, archived_at: null }]), null)
})

t('hoort de zoektekst bij het voorstel', () => {
  assert.ok(hoortBijVoorstel('', 'Voorbeeld Bouw BV'))
  assert.ok(hoortBijVoorstel('voorbeeld', 'Voorbeeld Bouw BV'))
  assert.ok(hoortBijVoorstel('Voorbeeld Bouw bvba', 'Voorbeeld Bouw BV'))
  assert.ok(!hoortBijVoorstel('Bakkerij', 'Voorbeeld Bouw BV'))
})

t('contractbibliotheek: de andere partij met haar gegevens, e-mail aangevuld', () => {
  const v = leesAcVoorstel(JSON.stringify({ titel: 'Samenwerking', tegenpartij: 'Voorbeeld Bouw BV', klant: VOLLEDIG }), [])
  assert.equal(v.klant?.btw_nummer, 'BE0123456749')
  assert.equal(v.tegenpartij_email, 'jan@voorbeeld-bouw.be')
  const w = leesAcVoorstel(JSON.stringify({ titel: 'Polis', tegenpartij: null, klant: null }), [])
  assert.equal(w.klant, null)
  assert.equal(w.tegenpartij, null)
  // Geen andere partij vermeld maar wel klantgegevens: de naam komt mee.
  assert.equal(leesAcVoorstel(JSON.stringify({ klant: VOLLEDIG }), []).tegenpartij, 'Voorbeeld Bouw BV')
})

console.log(`\n${n} tests geslaagd`)
