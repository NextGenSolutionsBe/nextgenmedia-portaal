/**
 * Website-onderhoud met uren (werking versie 3, fase 6b). Per klant een
 * onderhoudspakket (onepager, tot 5 of tot 10 pagina's) met inbegrepen uren
 * per maand; bij het afronden van een onderhoudsaanvraag vult het team de
 * bestede tijd in. Hier: tijd lezen zoals mensen ze typen, en per maand de
 * gebruikte uren tegenover de inbegrepen uren. Uren en drempels komen uit
 * Instellingen → Werking (lib/werking/uitvoering.ts).
 * Pure regels (client-safe), getest in tests/werking-v3-fase6b.test.ts.
 */
import { isOnderhoudPakket, type UitvoeringInstellingen, type OnderhoudPakketKey } from '@/lib/werking/uitvoering'

/** Hoogstens zoveel minuten op één aanvraag (een sanity check, geen afspraak). */
export const MAX_MINUTEN = 100 * 60

/**
 * Bestede tijd zoals mensen ze typen: "45" (minuten), "45 min", "1u30", "1:30",
 * "1,5u", "2 uur", "1h15". Ongeldig of leeg = null. 0 mag (niets besteed).
 */
export function minutenUit(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= MAX_MINUTEN ? Math.round(v) : null
  const t = String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (!t) return null
  let m: RegExpExecArray | null
  const terug = (n: number) => (Number.isFinite(n) && n >= 0 && n <= MAX_MINUTEN ? Math.round(n) : null)
  if ((m = /^(\d{1,3})\s*(?:u|h|uur|:)\s*(\d{1,2})\s*(?:m|min)?$/.exec(t))) return Number(m[2]) < 60 ? terug(Number(m[1]) * 60 + Number(m[2])) : null
  if ((m = /^(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:u|h|uur|uren)$/.exec(t))) return terug(Number(m[1].replace(',', '.')) * 60)
  if ((m = /^(\d{1,4})\s*(?:m|min|minuten|minuut)?$/.exec(t))) return terug(Number(m[1]))
  return null
}

/** "45 min", "1 uur", "1u30", "2 uur". */
export function urenTekst(minuten: number): string {
  const m = Math.max(0, Math.round(minuten))
  if (m < 60) return `${m} min`
  const u = Math.floor(m / 60), r = m % 60
  return r ? `${u}u${String(r).padStart(2, '0')}` : `${u} uur`
}

/** De maand (JJJJ-MM) van een tijdstip, in Belgische tijd. */
export function maandBrussel(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit' }).format(d).slice(0, 7)
}
export function vorigeMaand(maand: string): string {
  const [j, m] = maand.split('-').map(Number)
  return m === 1 ? `${j - 1}-12` : `${j}-${String(m - 1).padStart(2, '0')}`
}

export type OnderhoudWerk = { besteed_minuten: number | null; afgerond_op: string | null }

export type OnderhoudStand = {
  pakket: OnderhoudPakketKey; pakketNaam: string
  /** Minuten deze maand: inbegrepen, erbij van vorige maand, beschikbaar, gebruikt en over. */
  inbegrepen: number; doorgeschoven: number; beschikbaar: number; gebruikt: number; over: number
  /** Gebruikt tegenover beschikbaar, in procent (afgerond). */
  pct: number
  /** Vanaf de drempel uit de instellingen (beginwaarde 80%): een melding in het belletje. */
  melding: boolean
}

/** Gebruikte minuten in een maand: elke afgeronde aanvraag telt in de maand van haar afronding. */
export function gebruiktIn(werk: OnderhoudWerk[], maand: string): number {
  return werk.reduce((n, w) => n + (w.afgerond_op && w.besteed_minuten && maandBrussel(w.afgerond_op) === maand ? w.besteed_minuten : 0), 0)
}

/**
 * De stand van deze maand. Zonder pakket: null. Schuiven ongebruikte uren door
 * (instelling, beginwaarde nee), dan komt wat vorige maand overbleef erbij,
 * maar enkel als het onderhoud toen al liep en nooit meer dan één maand.
 */
export function onderhoudStand(i: {
  pakket: string | null | undefined; werk: OnderhoudWerk[]; maand: string
  /** Startdatum van het onderhoud (JJJJ-MM-DD); bepaalt of vorige maand meetelt. */
  start?: string | null
  instellingen: Pick<UitvoeringInstellingen, 'onderhoud'>
}): OnderhoudStand | null {
  if (!isOnderhoudPakket(i.pakket)) return null
  const O = i.instellingen.onderhoud
  const p = O.pakketten.find((x) => x.key === i.pakket)
  if (!p) return null
  const inbegrepen = Math.round(p.uren * 60)
  const vorige = vorigeMaand(i.maand)
  const liepVorige = !i.start || i.start.slice(0, 7) <= vorige
  const doorgeschoven = O.doorschuiven && liepVorige ? Math.max(0, inbegrepen - gebruiktIn(i.werk, vorige)) : 0
  const beschikbaar = inbegrepen + doorgeschoven
  const gebruikt = gebruiktIn(i.werk, i.maand)
  const pct = beschikbaar > 0 ? Math.round((gebruikt / beschikbaar) * 100) : gebruikt > 0 ? 100 : 0
  return {
    pakket: p.key, pakketNaam: p.naam, inbegrepen, doorgeschoven, beschikbaar, gebruikt, over: Math.max(0, beschikbaar - gebruikt), pct,
    melding: gebruikt > 0 && pct >= O.melding_pct,
  }
}

/** Wat de klant leest in de klantapp: hoeveel uur er deze maand nog over is. */
export function klantUrenZin(s: OnderhoudStand, extraUurPrijs: number | null): string {
  if (s.over <= 0) {
    const prijs = extraUurPrijs !== null ? ` Een extra uur kost € ${extraUurPrijs.toLocaleString('nl-BE')} excl. btw.` : ''
    return `De uren van deze maand zijn op.${prijs}`
  }
  return `Nog ${urenTekst(s.over)} van ${urenTekst(s.beschikbaar)} deze maand.`
}
