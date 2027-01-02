/**
 * Sms na een gemist belletje (werking versie 3, fase 5). Er vertrekt nooit iets
 * vanzelf: op de gsm opent de berichtenapp met een voorgestelde tekst, op de
 * laptop kopieer je de tekst. Pure regels, getest in tests/werking-v3-fase5.test.ts.
 */
import { SMS_STANDAARD } from '@/lib/werking/verkoop-v3'

const voornaamVan = (v: string | null | undefined) => (v ?? '').trim().split(/\s+/)[0] || ''

/** De voorgestelde tekst: [voornaam], [afzender] en [bedrijf] ingevuld; wat leeg is valt netjes weg. */
export function smsTekst(sjabloon: string | null | undefined, v: { voornaam?: string | null; afzender?: string | null; bedrijf?: string | null }): string {
  const t = (sjabloon && sjabloon.trim()) || SMS_STANDAARD
  const bedrijf = (v.bedrijf ?? '').trim()
  return t
    .replace(/\s*van \[bedrijf\]/gi, bedrijf ? ` van ${bedrijf}` : '')
    .replace(/\[bedrijf\]/gi, bedrijf)
    .replace(/\[voornaam\]/gi, voornaamVan(v.voornaam))
    .replace(/\[afzender\]/gi, voornaamVan(v.afzender))
    .replace(/Hallo\s+,/g, 'Hallo,')
    .replace(/Groeten,\s*$/g, 'Groeten')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** De sms-link voor de gsm: werkt op iPhone en Android (`?&body=`). */
export function smsLink(tel: string, tekst: string): string {
  const nr = tel.replace(/[^\d+]/g, '')
  return `sms:${nr}?&body=${encodeURIComponent(tekst)}`
}
