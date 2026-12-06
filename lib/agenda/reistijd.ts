// Reistijd in de agenda (6 dec 2026): een meeting op locatie krijgt ervoor en erna een
// vervaagde zone met de rijtijd vanaf Corda Campus. Op kantoor = niets.
// Enkel regels (geen netwerk), zodat de tests ze kunnen nakijken; berekenen en bewaren
// staat in reistijd-server.ts.

import { KANTOOR } from '@/lib/meetings/model'

/** Corda Campus (gebouw 6A, Kempische Steenweg 293, Hasselt) op de kaart: hier vertrekt elke rit. */
export const KANTOOR_PUNT = { lat: 50.953011, lon: 5.349995 } as const

/** Is dit adres ons kantoor? Dan rijden we niet. */
export function isKantoor(adres: string | null | undefined): boolean {
  const a = (adres ?? '').toLowerCase().replace(/\s+/g, ' ')
  if (!a.trim()) return false
  return a.includes('corda') || /kempische ?steenweg 293\b/.test(a) || a.trim() === KANTOOR.adres.toLowerCase() || /^(op )?kantoor$/.test(a.trim())
}

/** Een adres als sleutel: kleine letters, zonder dubbele spaties of leestekens aan de randen. */
export function reisSleutel(adres: string): string {
  return adres.toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '').slice(0, 300)
}

/** Een link of een online vergadering (Meet, Teams, Zoom) is geen plaats om naartoe te rijden. */
export function isRijAdres(adres: string | null | undefined): boolean {
  const a = (adres ?? '').trim()
  if (a.length < 3) return false
  if (/^https?:\/\//i.test(a) || /\b(meet\.google|teams\.microsoft|teams\.live|zoom\.us|webex\.com|whereby\.com)\b/i.test(a)) return false
  if (/\b(online|google meet|microsoft teams|teams[- ]?(vergadering|meeting|call)|zoom[- ]?(meeting|call|vergadering)?|webex|skype|videocall|videogesprek|telefonisch|bellen|via meet)\b/i.test(a) && !/\d{4}/.test(a)) return false
  if (/^(teams|zoom|meet)$/i.test(a)) return false
  return !isKantoor(a)
}

/** Waar de rit naartoe gaat: een apart adres (shoot) of de locatie zelf. */
export function reisAdresVan(i: { locatie: string | null; reisAdres?: string | null }): string | null {
  return i.reisAdres?.trim() || i.locatie?.trim() || null
}

/** Vond de kaart het adres niet, dan rekenen we zoveel minuten (en zeggen we dat het een schatting is). */
export const GESCHAT_MIN = 30

/** In de tabel: het adres bestaat niet op de kaart (pas na een week opnieuw proberen). */
export const NIET_GEVONDEN = 'Niet gevonden op de kaart'

/** Wanneer een adres zonder reistijd opnieuw berekend mag worden: niet gevonden na een week, een fout van de kaart na 10 minuten. */
export function opnieuwNaMs(fout: string | null): number {
  return fout === NIET_GEVONDEN ? 7 * 24 * 3_600_000 : 10 * 60_000
}

/**
 * Seconden over de weg → minuten in de agenda: afgerond op 5 minuten, minstens 5.
 * Minder dan 2 minuten rijden = geen zone (zelfde buurt als het kantoor).
 * Zonhoven (± 10 min) = 10, Antwerpen (± 63 min) = 65.
 */
export function reisMinuten(sec: number): number {
  if (!Number.isFinite(sec) || sec < 120) return 0
  return Math.max(5, Math.round(sec / 60 / 5) * 5)
}

/** Hoe een reistijd er in de agenda uitziet: "10 min", "1 u", "1 u 5". */
export function reisTekst(min: number): string {
  const h = Math.floor(min / 60), m = min % 60
  return h ? `${h} u${m ? ` ${m}` : ''}` : `${m} min`
}

/** Waar de zones op de dag komen (in minuten van 0 tot 1440): heen vóór de afspraak, terug erna (eventueel met een andere rijtijd). */
export function reisZones(vanMin: number, totMin: number, min: number, minTerug: number = min): { heen: { van: number; tot: number } | null; terug: { van: number; tot: number } | null } {
  const heen = min > 0 && vanMin > 0 ? { van: Math.max(0, vanMin - min), tot: vanMin } : null
  const terug = minTerug > 0 && totMin < 1440 ? { van: totMin, tot: Math.min(1440, totMin + minTerug) } : null
  return { heen, terug }
}

/**
 * Welke items krijgen een reistijd: alles met een uur en een adres buiten het kantoor, wat het ook is
 * (meeting, interne meeting, taak, shoot, afspraak uit ClickUp). Zonder uur weten we niet wanneer je rijdt.
 */
export function heeftRit(i: { heel_dag: boolean; start_op: string | null; locatie: string | null; reisAdres?: string | null }): boolean {
  return !i.heel_dag && !!i.start_op && isRijAdres(reisAdresVan(i))
}

/** Woorden die niets zeggen over waar het is ("Kantoor Bram": enkel "bram" telt). */
const LEEG = new Set(['kantoor', 'bureau', 'office', 'bij', 'van', 'het', 'de', 'den', 'der', 'op', 'aan', 'in', 'te', 'en', 'klant', 'locatie', 'adres', 'bus', 'gebouw', 'meeting', 'afspraak', 'thuis'])
const woorden = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !LEEG.has(w))

/**
 * Past wat de kaart vond bij wat er getypt werd? Een adres raden is erger dan geen reistijd:
 * "Kantoor Bram" mag geen CM-kantoor in Zoutleeuw worden. Minstens één woord van vier letters
 * of meer (of een postcode) uit de vraag moet in het gevonden adres staan; staat er een postcode
 * in de vraag, dan moet die kloppen.
 */
export function adresPast(vraag: string, gevonden: string): boolean {
  const v = woorden(vraag), g = new Set(woorden(gevonden))
  const postcode = vraag.match(/\b\d{4}\b/)?.[0]
  if (postcode && !g.has(postcode)) return false
  return v.some((w) => (w.length >= 4 || /^\d{4}$/.test(w)) && g.has(w))
}

/**
 * Wat we de kaart achtereenvolgens vragen: het adres zoals getypt, zonder busnummer
 * ("1154/Bus 4" → "1154"), zonder de naam ervoor ("Fruit At Work, …") en tot slot
 * enkel postcode en gemeente. Zo vindt de kaart een adres dat ze anders niet kent.
 */
export function adresVarianten(adres: string): string[] {
  const zonderBus = (s: string) => s.replace(/\s*\/\s*bus\s*\w+/gi, '').replace(/\bbus\s*\w+\b/gi, '').replace(/(\d+)\s*\/\s*[\w ]+?(?=,|$)/g, '$1').replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim()
  const delen = adres.split(',').map((d) => d.trim()).filter(Boolean)
  const uit = [adres.trim(), zonderBus(adres)]
  if (delen.length >= 3) uit.push(zonderBus(delen.slice(1).join(', ')))
  const laatste = delen[delen.length - 1] ?? ''
  if (delen.length >= 2 && /\b\d{4}\b/.test(laatste)) uit.push(laatste)
  return [...new Set(uit.filter((x) => x.length >= 3))]
}

/** Een adres buiten België: het adressenregister van Vlaanderen kent het niet. */
export function isBuitenland(adres: string): boolean {
  return /\b(nederland|netherlands|holland|france|frankrijk|deutschland|duitsland|germany|luxemb\w*)\b/i.test(adres) || /\b\d{4}\s?[A-Z]{2}\b/.test(adres)
}

const STRAAT = /([\p{L}'.-]*(?:straat|laan|weg|steenweg|plein|baan|dreef|lei|kaai|singel|ring|markt|dijk|pad|vest|hof|park|berg|veld|gracht|kade|allee|wal|heide|broek|beemd|hoek|rue|avenue|chaussée))\s+(\d+[a-z]?)\b/iu

/**
 * Een adres zonder komma's met er een naam rond ("Pyxis College Lanaken Stationsstraat 232"):
 * straat en nummer met elk ander woord als gemeente, enkel voor het adressenregister van
 * Vlaanderen, dat een gemeente die niet bestaat niet raadt.
 */
export function registerVarianten(adres: string): string[] {
  const m = adres.match(STRAAT)
  if (!m) return []
  const straat = `${m[1]} ${m[2]}`
  const rest = adres.replace(m[0], ' ').split(/[\s,]+/).map((w) => w.replace(/[^\p{L}-]/gu, '')).filter((w) => w.length >= 3 && !LEEG.has(w.toLowerCase()) && /^\p{Lu}/u.test(w))
  return [...new Set(rest)].reverse().slice(0, 3).map((w) => `${straat}, ${w}`)
}
