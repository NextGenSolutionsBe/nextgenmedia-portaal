/**
 * De opvolgtaak op een kaart van Projecten (29 nov 2026): de vroegste open taak
 * bij de kaart (of bij de deal van NextGenSolutions die eraan hangt), als één
 * duidelijke regel: "Opvolgen morgen · Marco", "Bellen · 2 dagen te laat · Bram".
 * Pure regels, getest in tests/deal-kaarten.test.ts.
 */

export type TaakVoorKaart = {
  omschrijving: string | null
  deadline: string | null
  wie: string | null
  af: boolean
  url?: string | null
}

export type OpvolgTaak = { omschrijving: string; deadline: string | null; wie: string | null; url: string | null }

/** De vroegste open taak (met deadline eerst; zonder deadline enkel als er geen andere is). */
export function eersteOpenTaak(taken: TaakVoorKaart[]): OpvolgTaak | null {
  const open = taken.filter((t) => !t.af)
  if (!open.length) return null
  const t = [...open].sort((a, b) => (a.deadline ?? '9999-12-31').localeCompare(b.deadline ?? '9999-12-31'))[0]
  return { omschrijving: (t.omschrijving ?? '').replace(/\s+/g, ' ').trim() || 'Opvolgen', deadline: t.deadline, wie: t.wie ? t.wie.trim().split(/\s+/)[0] : null, url: t.url ?? null }
}

const DAG = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za']
const MAAND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']

/** "vandaag", "morgen", "op do 3 dec", "gisteren te laat", "3 dagen te laat". */
export function wanneerTekst(deadline: string, vandaag: string): { tekst: string; telaat: boolean; vandaag: boolean } {
  const n = Math.round((Date.parse(`${deadline}T12:00:00Z`) - Date.parse(`${vandaag}T12:00:00Z`)) / 86_400_000)
  if (!Number.isFinite(n)) return { tekst: deadline, telaat: false, vandaag: false }
  if (n === 0) return { tekst: 'vandaag', telaat: false, vandaag: true }
  if (n === 1) return { tekst: 'morgen', telaat: false, vandaag: false }
  if (n < 0) return { tekst: n === -1 ? '1 dag te laat' : `${-n} dagen te laat`, telaat: true, vandaag: false }
  const d = new Date(`${deadline}T12:00:00Z`)
  return { tekst: `op ${DAG[d.getUTCDay()]} ${d.getUTCDate()} ${MAAND[d.getUTCMonth()]}`, telaat: false, vandaag: false }
}

/** De regel op de kaart. */
export function opvolgRegel(t: OpvolgTaak, vandaag: string): { tekst: string; telaat: boolean; vandaag: boolean } {
  const w = t.deadline ? wanneerTekst(t.deadline, vandaag) : null
  const wat = t.omschrijving.length > 40 ? `${t.omschrijving.slice(0, 38).trim()}…` : t.omschrijving
  const tekst = [w ? (w.telaat ? `${wat} · ${w.tekst}` : `${wat} ${w.tekst}`) : wat, t.wie].filter(Boolean).join(' · ')
  return { tekst, telaat: !!w?.telaat, vandaag: !!w?.vandaag }
}
