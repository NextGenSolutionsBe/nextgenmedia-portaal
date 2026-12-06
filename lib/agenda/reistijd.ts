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

/** Een link (Meet, Teams, Zoom) is geen plaats om naartoe te rijden. */
export function isRijAdres(adres: string | null | undefined): boolean {
  const a = (adres ?? '').trim()
  if (a.length < 3) return false
  if (/^https?:\/\//i.test(a) || /\b(meet\.google|teams\.microsoft|zoom\.us)\b/i.test(a)) return false
  if (/^(online|google meet|teams|zoom|telefonisch|bellen)$/i.test(a)) return false
  return !isKantoor(a)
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

/** Waar de zones op de dag komen (in minuten van 0 tot 1440): heen vóór de meeting, terug erna. */
export function reisZones(vanMin: number, totMin: number, min: number): { heen: { van: number; tot: number } | null; terug: { van: number; tot: number } | null } {
  if (!(min > 0)) return { heen: null, terug: null }
  const heen = vanMin > 0 ? { van: Math.max(0, vanMin - min), tot: vanMin } : null
  const terug = totMin < 1440 ? { van: totMin, tot: Math.min(1440, totMin + min) } : null
  return { heen, terug }
}

/** Welke items krijgen een reistijd: meetings (ook shoots en interne meetings) met een uur en een adres buiten het kantoor. */
export function heeftRit(i: { soort: string; heel_dag: boolean; start_op: string | null; eind_op: string | null; locatie: string | null }): boolean {
  return i.soort === 'meeting' && !i.heel_dag && !!i.start_op && !!i.eind_op && isRijAdres(i.locatie)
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
