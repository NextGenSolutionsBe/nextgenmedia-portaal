// Pipeline bij elk contract en voorstel (21 dec 2026, op vraag) — pure regels, getest in tests/opdrachten-keuze.test.ts.
//
// Wie in de app een contract of voorstel (offerte) maakt, kiest altijd: een nieuwe
// kaart in de Pipeline (de app maakt ze uit het contract of de offerte en de klant)
// of het aan een bestaande kaart hangen. Een kaart die zo ontstaat, heeft altijd
// een klant met bedrijfsnaam, btw-nummer en adres.

import { validateKlantBtw } from './facturen/btw-klant'

export type PipelineKeuze = { soort: 'nieuw' } | { soort: 'bestaand'; opdrachtId: string }

const UUID = /^[0-9a-f-]{36}$/i

/** Uit een formulier of JSON: `pipeline_soort` ('nieuw' | 'bestaand') en het id van de kaart. Niets = de oude werking. */
export function leesPipelineKeuze(soort: unknown, opdrachtId: unknown): PipelineKeuze | null {
  const s = String(soort ?? '').trim()
  if (s === 'nieuw') return { soort: 'nieuw' }
  if (s === 'bestaand') {
    const id = String(opdrachtId ?? '').trim()
    return UUID.test(id) ? { soort: 'bestaand', opdrachtId: id } : null
  }
  return null
}

export type KlantVoorKaart = { naam: string | null; btw: string | null; straat: string | null; postcode: string | null; gemeente: string | null; land?: string | null }

/** Wat er bij de klant nog ontbreekt voor een kaart: leeg = in orde. */
export function klantOntbreekt(k: KlantVoorKaart | null): string[] {
  if (!k) return ['klant']
  const uit: string[] = []
  if (!String(k.naam ?? '').trim()) uit.push('bedrijfsnaam')
  const btw = String(k.btw ?? '').trim()
  if (!btw) uit.push('btw-nummer')
  else if (!validateKlantBtw(btw, k.land).ok) uit.push('geldig btw-nummer')
  if (!String(k.straat ?? '').trim() || !String(k.postcode ?? '').trim() || !String(k.gemeente ?? '').trim()) uit.push('adres')
  return uit
}

/** "btw-nummer en adres" */
export function ontbreektTekst(lijst: string[]): string {
  if (lijst.length <= 1) return lijst[0] ?? ''
  return `${lijst.slice(0, -1).join(', ')} en ${lijst[lijst.length - 1]}`
}

/** De melding als de klant nog niet volledig is. */
export function klantFout(lijst: string[]): string | null {
  if (!lijst.length) return null
  if (lijst.includes('klant')) return 'Kies de klant: een kaart in de Pipeline heeft altijd een klant met bedrijfsnaam, btw-nummer en adres.'
  return `Vul eerst ${ontbreektTekst(lijst)} van de klant aan: een kaart in de Pipeline heeft altijd een bedrijfsnaam, btw-nummer en adres.`
}
