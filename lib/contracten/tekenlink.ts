import { createHash } from 'crypto'
import { klantVelden, saneerVelden } from './ons-velden'

/**
 * Wat er via de publieke tekenlink (/sign/<token> → /api/sign) binnenkomt, nakijken op de
 * server. Puur, getest in tests/tekenlink.test.ts. Enkel op de server gebruiken.
 */

/** Eén regel tekst: geen nieuwe regels (die komen anders in de mail aan Legal terecht), geen stuurtekens en geen halve emoji aan het einde. */
export const eenRegel = (v: unknown, max = 200): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '') : ''

/** Merkteken van de pdf die de ondertekenaar ziet, zonder het pad te tonen. */
export const documentVersie = (pdfPad: unknown): string => createHash('sha256').update(String(pdfPad ?? '')).digest('hex').slice(0, 32)

type Contract = { signer_name?: string | null; signer_email?: string | null }
type Klant = { company_name?: string | null; contact_name?: string | null; email?: string | null } | null

/** De naam en het e-mailadres die wij zelf kennen (tekenpagina en server gelijk). Enkel spaties telt als leeg. */
export const gekendeTekenaar = (c: Contract, k: Klant): { naam: string; email: string } => ({
  naam: eenRegel(c.signer_name) || eenRegel(k?.contact_name) || eenRegel(k?.company_name),
  email: eenRegel(c.signer_email, 254) || eenRegel(k?.email, 254),
})

/**
 * Wie tekent: wat wij kennen gaat voor (zoals op de tekenpagina), enkel wat bij ons
 * ontbreekt komt uit het formulier.
 */
export function ondertekenaarVan(c: Contract, k: Klant, invoer: { naam: unknown; email: unknown }): { ok: true; naam: string; email: string } | { ok: false; fout: string } {
  const gekend = gekendeTekenaar(c, k)
  const naam = gekend.naam || eenRegel(invoer.naam, 120)
  if (!naam) return { ok: false, fout: 'Vul uw naam in.' }
  if (gekend.email) return { ok: true, naam, email: gekend.email }
  const email = eenRegel(invoer.email, 254)
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) return { ok: false, fout: 'Vul een geldig e-mailadres in.' }
  return { ok: true, naam, email }
}

/** Ingevulde velden: enkel de velden van de klant, tekst of een vinkje; verplicht en leeg = weigeren (zelfde regel als het formulier). */
export function klantWaarden(velden: unknown, invoer: unknown): { ok: true; waarden: Record<string, string | boolean> } | { ok: false; fout: string } {
  const bron = invoer && typeof invoer === 'object' && !Array.isArray(invoer) ? invoer as Record<string, unknown> : {}
  const waarden: Record<string, string | boolean> = {}
  const ontbreekt = new Set<string>()
  for (const f of klantVelden(saneerVelden(velden))) {
    if (f.type === 'signature') continue
    const ruw = Object.prototype.hasOwnProperty.call(bron, f.label) ? bron[f.label] : undefined
    if (typeof ruw === 'boolean') waarden[f.label] = ruw
    else if (typeof ruw === 'string' || typeof ruw === 'number') waarden[f.label] = String(ruw).slice(0, 2000)
    const v = waarden[f.label]
    if (f.required && (f.type === 'checkbox' ? v !== true : !String(v ?? '').trim())) ontbreekt.add(f.label)
  }
  if (ontbreekt.size) return { ok: false, fout: `Vul nog in: ${[...ontbreekt].join(', ')}.` }
  return { ok: true, waarden }
}

const LETTERS: Record<string, string> = { ł: 'l', Ł: 'L', ı: 'i', đ: 'd', Đ: 'D', '\u2010': '-', '\u2011': '-', '\u2212': '-' }

/**
 * Tekst voor een standaardlettertype van pdf-lib (Helvetica): dat weigert elk teken buiten
 * WinAnsi (ş, ł, een emoji, een onzichtbare spatie). Enkel wat het lettertype niet kent
 * verandert, liefst in de letter zonder teken; al de rest (€, –, ’, é) blijft exact.
 */
export function tekstVoorFont(font: { encodeText: (t: string) => unknown }, tekst: string): string {
  const past = (t: string) => { try { font.encodeText(t); return true } catch { return false } }
  return Array.from(tekst.normalize('NFC')).map((c) => {
    // Witruimte die pdf-lib zelf verwerkt (nieuwe regel, tab).
    if (/[\n\r\t\f\v\b\u0085\u2028\u2029]/.test(c) || past(c)) return c
    if (/[\u200b-\u200f\u2060\ufe00-\ufe0f\ufeff]/.test(c)) return ''
    if (/\s/.test(c)) return ' '
    const kaal = LETTERS[c] ?? c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    return kaal && past(kaal) ? kaal : '?'
  }).join('')
}
