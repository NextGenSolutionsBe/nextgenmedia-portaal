// E-mailhandtekening per persoon en per huisstijl (16 dec 2026, op vraag).
// Wie een mail verstuurt vanuit de app krijgt zijn eigen handtekening onder de mail,
// in de huisstijl die gekozen is: NextGenMedia = die van Media, NextGenSolutions =
// die van Solutions. Enkel wie hier staat krijgt een handtekening (Bram, Marco en
// Chiara); voor de anderen blijft de mail zoals ze was. De afbeeldingen staan in
// public/handtekeningen/<persoon>/<merk>/ (uit de aangeleverde handtekeningen, nooit
// natekenen). Het logo is een geanimeerde GIF die blijft herhalen; het eerste beeld is
// het volledige logo, dus wie geen animatie toont (Outlook op Windows) ziet gewoon het logo.
import type { MailMerk } from './merk-mail'

export type HandtekeningMerk = MailMerk | 'agency'

export type Handtekening = {
  voornaam: string
  achternaam: string
  functie: string
  telefoon: string
  /** Voor tel:, enkel cijfers en een plus. */
  telefoonLink: string
  linkedin: string | null
  adresRegels: string[]
  naam: string // bedrijf onder het adres
  website: string // https-link
  websiteLabel: string // in kapitalen onderaan
  email: string | null
  kleur: string
  websiteKleur: string
  logo: string
  foto: string
  linkedinIcoon: string
}

const BASIS = 'https://app.nextgenmedia.be/handtekeningen'
const map = (m: HandtekeningMerk) => (m === 'nextgenmedia' ? 'media' : m === 'nextgensolutions' ? 'solutions' : 'agency')

type Persoon = Pick<Handtekening, 'voornaam' | 'achternaam' | 'functie' | 'telefoon' | 'telefoonLink' | 'linkedin'> & {
  map: string
  /** Het e-mailadres onder de telefoon, per merk (Agency heeft er geen). */
  email: Record<HandtekeningMerk, string | null>
}
type MerkDeel = Pick<Handtekening, 'naam' | 'website' | 'websiteLabel' | 'kleur' | 'websiteKleur'>

const ADRES = ['Corda Campus, Hal A', 'Kempische Steenweg 303', '3500 Hasselt - België']

/** Wat per merk hetzelfde is voor iedereen (kleuren, website, naam). */
const MERKEN: Record<HandtekeningMerk, MerkDeel> = {
  nextgenmedia: { naam: 'NextGenMedia', website: 'https://nextgenmedia.be', websiteLabel: 'NEXTGENMEDIA.BE', kleur: '#0c2b1e', websiteKleur: '#0c2b1e' },
  nextgensolutions: { naam: 'NextGenSolutions', website: 'https://www.nextgensolutions.be', websiteLabel: 'NEXTGENSOLUTIONS.BE', kleur: '#0a0a0a', websiteKleur: '#2350f5' },
  agency: { naam: 'NextGen Agency', website: 'https://www.nextgenagency.be', websiteLabel: 'NEXTGENAGENCY.BE', kleur: '#0f0f0f', websiteKleur: '#0f0f0f' },
}

/** Per persoon, op het e-mailadres van de login. */
const PERSONEN: Record<string, Persoon> = {
  'bram@nextgenmedia.be': {
    map: 'bram', voornaam: 'Bram', achternaam: 'Reinquin', functie: 'Zaakvoerder · Strategie & marketing',
    telefoon: '+32 469 66 99 19', telefoonLink: '+32469669919',
    linkedin: 'https://www.linkedin.com/in/bram-reinquin-279849275/',
    email: { nextgenmedia: 'info@nextgenmedia.be', nextgensolutions: 'info@nextgensolutions.be', agency: null },
  },
  'marco@nextgenmedia.be': {
    map: 'marco', voornaam: 'Marco', achternaam: 'Castermans', functie: 'Zaakvoerder · Websites & verkoop',
    telefoon: '+32 468 49 33 76', telefoonLink: '+32468493376',
    linkedin: 'https://www.linkedin.com/in/marco-castermans/',
    email: { nextgenmedia: 'marco@nextgenmedia.be', nextgensolutions: 'info@nextgensolutions.be', agency: null },
  },
  'chiara@nextgenmedia.be': {
    map: 'chiara', voornaam: 'Chiara', achternaam: 'Walmagh', functie: 'Zaakvoerder · Content & planning',
    telefoon: '+32 493 47 42 63', telefoonLink: '+32493474263',
    linkedin: null,
    email: { nextgenmedia: 'chiara@nextgenmedia.be', nextgensolutions: 'info@nextgensolutions.be', agency: null },
  },
}

/** De handtekening van wie verstuurt (e-mailadres van de login) in deze huisstijl, of null. */
export function handtekeningVoor(email: string | null | undefined, merk: HandtekeningMerk | null | undefined): Handtekening | null {
  const p = PERSONEN[(email ?? '').trim().toLowerCase()]
  if (!p) return null
  const m: HandtekeningMerk = merk === 'nextgensolutions' || merk === 'agency' ? merk : 'nextgenmedia'
  const { map: persoonMap, email: adressen, ...persoon } = p
  const pad = `${BASIS}/${persoonMap}/${map(m)}`
  return { ...persoon, ...MERKEN[m], adresRegels: ADRES, email: adressen[m], logo: `${pad}/logo.gif`, foto: `${pad}/foto.png`, linkedinIcoon: `${pad}/li.png` }
}

/** De groet die de handtekening opent als de tekst er zelf geen heeft. */
export const STANDAARD_GROET = 'Met vriendelijke groeten,'

// Een regel die een mail afsluit ("Groetjes," "Met vriendelijke groet," "Tot dan,").
const AFSLUITER = /^(met\s+)?((vriendelijke|hartelijke|beste|warme|veel)\s+)?(groet|groeten|groetjes)[\s,.!]*$|^(tot\s+(dan|snel|binnenkort|straks|later))[\s,.!]*$|^mvg[\s,.!]*$|^(kind|best)\s+regards[\s,.!]*$/i

/**
 * Haalt de afsluiter onderaan de tekst weg ("Groetjes,\nBram Reinquin\nNextGenMedia"), want de
 * handtekening zet de groet en de naam er zelf onder. De groet zelf blijft (die opent de handtekening).
 * Enkel als na de groet hoogstens vijf korte regels staan (naam, bedrijf, telefoon); anders blijft alles staan.
 */
export function splitsAfsluiter(tekst: string): { tekst: string; groet: string | null } {
  const t = (tekst ?? '').replace(/\s+$/, '')
  const regels = t.split('\n')
  for (let i = regels.length - 1; i >= 0 && i >= regels.length - 6; i--) {
    const r = regels[i].trim()
    if (!AFSLUITER.test(r)) continue
    const na = regels.slice(i + 1).map((x) => x.trim()).filter(Boolean)
    if (na.length > 5 || na.some((x) => x.length > 60)) return { tekst: t, groet: null }
    return { tekst: regels.slice(0, i).join('\n').replace(/\s+$/, ''), groet: r }
  }
  return { tekst: t, groet: null }
}

function esc(s: string): string {
  return (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** De handtekening als HTML, zoals ze aangeleverd werd (tabellen en inline stijl voor elke mailclient). */
export function handtekeningHtml(h: Handtekening, groet: string | null = null): string {
  const k = h.kleur
  const font = 'font-family:Helvetica,Arial,sans-serif'
  return `<div style="${font};font-size:14px;line-height:20px;color:${k};margin:8px 0 18px 0;">${esc(groet || STANDAARD_GROET)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${font};color:${k};">
<tr><td colspan="2" style="padding:0 0 12px 0;"><a href="${esc(h.website)}" target="_blank"><img src="${esc(h.logo)}" width="320" height="50" alt="${esc(h.naam)}" style="display:block;border:0;width:320px;max-width:100%;height:auto;"></a></td></tr>
<tr><td colspan="2" style="border-top:1.5px solid ${k};font-size:0;line-height:0;height:16px;">&nbsp;</td></tr>
<tr>
<td valign="top" style="vertical-align:top;width:150px;padding-right:20px;${font};font-size:17px;line-height:22px;color:${k};">
<img src="${esc(h.foto)}" width="96" height="96" alt="${esc(`${h.voornaam} ${h.achternaam}`)}" style="display:block;border:0;width:96px;height:96px;margin-bottom:10px;">
<b>${esc(h.voornaam)}</b><br>${esc(h.achternaam)}<br>
${h.linkedin ? `<a href="${esc(h.linkedin)}" target="_blank"><img src="${esc(h.linkedinIcoon)}" width="20" height="20" alt="LinkedIn" style="display:block;border:0;width:20px;height:20px;margin-top:8px;"></a>` : ''}
</td>
<td valign="top" style="vertical-align:top;${font};font-size:14px;line-height:20px;color:${k};">
<b style="font-size:15px;">${esc(h.functie)}</b><br>
<a href="tel:${esc(h.telefoonLink)}" style="color:${k};text-decoration:none;">${esc(h.telefoon)}</a><br>
${h.email ? `<a href="mailto:${esc(h.email)}" style="color:${k};text-decoration:none;">${esc(h.email)}</a><br><br>` : '<br>'}
${h.adresRegels.map(esc).join('<br>')}<br><br>
<b>${esc(h.naam)}</b><br><br>
<a href="${esc(h.website)}" target="_blank" style="color:${h.websiteKleur};font-weight:bold;text-decoration:none;letter-spacing:.5px;">${esc(h.websiteLabel)}</a>
</td></tr></table>`
}

/** Dezelfde handtekening in platte tekst (mailclients zonder HTML). */
export function handtekeningTekst(h: Handtekening, groet: string | null = null): string {
  return [
    groet || STANDAARD_GROET,
    `${h.voornaam} ${h.achternaam}`,
    h.functie,
    h.telefoon,
    h.email,
    '',
    ...h.adresRegels,
    '',
    h.naam,
    h.website.replace(/^https:\/\/(www\.)?/, ''),
  ].filter((r) => r !== null).join('\n')
}
