import { validateBtw } from '@/lib/btw'
import { naamSleutel, zoekDubbel, type BestaandeKlant } from '@/lib/clients/snel'

/**
 * De klant uit een document (contract, offerte, pdf uit de contractbibliotheek):
 * naam, btw-nummer, contactpersoon, e-mail, telefoon en adres zoals ze in het
 * document staan. De AI leest ze, deze module kijkt ze na. Enkel een voorstel:
 * de klantkiezer toont het en vult er "Nieuwe klant" mee in; er wordt pas iets
 * bewaard als iemand op Klant aanmaken klikt. Pure module, los te testen.
 */

export type KlantUitDocument = {
  company_name: string
  btw_nummer: string | null
  contact_name: string | null
  email: string | null
  telefoon: string | null
  adres_straat: string | null
  adres_postcode: string | null
  adres_gemeente: string | null
}

/** Het stuk JSON dat de AI moet teruggeven (gedeeld tussen de prompts). */
export const KLANT_JSON = `{
    "bedrijfsnaam": "officiële naam zoals in het document, met rechtsvorm (bv. \\"MC Development BV\\"); bij een particulier de naam van de persoon",
    "btw_nummer": "btw- of ondernemingsnummer zoals het er staat, anders null",
    "contactpersoon": "wie voor hen tekent, hen vertegenwoordigt of het contact is (voor- en achternaam), anders null",
    "email": "hun e-mailadres, anders null",
    "telefoon": "hun telefoonnummer, anders null",
    "straat": "straat en huisnummer (met bus), anders null",
    "postcode": "postcode, anders null",
    "gemeente": "gemeente of stad, anders null"
  }`

/** Ons eigen bedrijf: nooit als klant voorstellen. */
const ONS_BTW = '1044961303'
const isOnsNaam = (s: string) => /^\s*next\s*gen\b/i.test(s) || /\bnext\s*gen\s*(agency|media|solutions)\b/i.test(s)
const isOnsMail = (e: string) => /@nextgen(media|solutions|agency)\.be$/i.test(e)
const isOnsAdres = (straat: string | null, gemeente: string | null) => !!straat && /kempische\s*steenweg\s*293/i.test(straat) && (!gemeente || /hasselt/i.test(gemeente))

const tekst = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.replace(/\s+/g, ' ').trim().slice(0, max)
  return s && !/^(null|onbekend|n\/?a|-|–)$/i.test(s) ? s : null
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * Het antwoord van de AI (het object "klant") nakijken. Wat niet klopt valt weg:
 * een ongeldig btw-nummer, e-mail of telefoon, en alles van ons eigen bedrijf
 * (NextGen Agency, NextGenMedia, NextGenSolutions, BE1044.961.303, ons adres).
 * Geen bruikbare naam = geen voorstel.
 */
export function leesKlantUitDocument(p: unknown): KlantUitDocument | null {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null
  const o = p as Record<string, unknown>
  const naam = tekst(o.bedrijfsnaam ?? o.company_name ?? o.naam, 120)
  if (!naam || naam.length < 2 || isOnsNaam(naam)) return null

  const ruwBtw = tekst(o.btw_nummer ?? o.btw, 60)
  const btw = ruwBtw ? validateBtw(ruwBtw) : null
  const btwNummer = btw?.ok && btw.value && !btw.value.replace(/\D/g, '').endsWith(ONS_BTW) ? btw.value : null

  const ruwMail = tekst(o.email, 200)?.toLowerCase() ?? null
  const email = ruwMail && EMAIL.test(ruwMail) && !isOnsMail(ruwMail) ? ruwMail : null

  const ruwTel = tekst(o.telefoon ?? o.telefoonnummer, 40)
  const telefoon = ruwTel && /^[+0-9 ()./-]{6,}$/.test(ruwTel) && ruwTel.replace(/\D/g, '').length >= 8 ? ruwTel : null

  let straat = tekst(o.straat ?? o.adres_straat, 200)
  let postcode = tekst(o.postcode ?? o.adres_postcode, 12)
  let gemeente = tekst(o.gemeente ?? o.adres_gemeente, 120)
  if (postcode && !/^[0-9A-Z][0-9A-Z -]{2,9}$/i.test(postcode)) postcode = null
  if (isOnsAdres(straat, gemeente)) { straat = null; postcode = null; gemeente = null }

  const contact = tekst(o.contactpersoon ?? o.contact_name, 120)
  return {
    company_name: naam,
    btw_nummer: btwNummer,
    contact_name: contact && !isOnsNaam(contact) && !/reinquin|castermans|walmagh/i.test(contact) ? contact : null,
    email, telefoon,
    adres_straat: straat, adres_postcode: postcode, adres_gemeente: gemeente,
  }
}

/** Het object "klant" uit een volledig AI-antwoord (tekst met JSON) halen. */
export function klantUitAntwoord(text: string): KlantUitDocument | null {
  const a = text.indexOf('{'), z = text.lastIndexOf('}')
  if (a === -1 || z <= a) return null
  try {
    const p = JSON.parse(text.slice(a, z + 1)) as Record<string, unknown>
    return leesKlantUitDocument(p && typeof p === 'object' && 'klant' in p ? p.klant : p)
  } catch { return null }
}

/** Wat er in het voorstel staat, in mensentaal: "btw-nummer, adres, contactpersoon". */
export function watErInStaat(k: KlantUitDocument): string[] {
  return [
    k.btw_nummer && 'btw-nummer',
    (k.adres_straat || k.adres_gemeente) && 'adres',
    k.contact_name && 'contactpersoon',
    k.email && 'e-mail',
    k.telefoon && 'telefoon',
  ].filter(Boolean) as string[]
}

/** Eén regel met de gegevens, voor onder de naam. */
export function klantRegel(k: KlantUitDocument): string {
  const adres = [k.adres_straat, [k.adres_postcode, k.adres_gemeente].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [k.btw_nummer, k.contact_name, k.email, k.telefoon, adres].filter(Boolean).join(' · ')
}

/**
 * Bestaat de voorgestelde klant al in de lijst (zelfde btw, naam zonder rechtsvorm
 * of e-mail)? Enkel klanten die je in de kiezer ziet; actieve gaan voor gearchiveerde.
 */
export function bestaandeKlant<T extends BestaandeKlant>(k: KlantUitDocument, lijst: T[]): T | null {
  const d = zoekDubbel({ company_name: k.company_name, email: k.email, btw_nummer: k.btw_nummer ? k.btw_nummer.replace(/[^0-9A-Z]/gi, '').toUpperCase() : null }, lijst)
  return d ? lijst.find((x) => x.id === d.id) ?? null : null
}

/** Hoort een getypte zoektekst bij het voorstel ("mc dev" ↔ "MC Development BV")? Dan vult Nieuwe klant alles in. */
export function hoortBijVoorstel(zoek: string, naam: string): boolean {
  const a = naamSleutel(zoek), b = naamSleutel(naam)
  return !a || (a.length >= 2 && !!b && (b.includes(a) || a.includes(b)))
}
