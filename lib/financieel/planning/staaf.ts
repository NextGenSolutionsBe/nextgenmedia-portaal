import type { PlanMaand } from './model'

/**
 * Eén maand als staaf voor de grafiek van het doel: wat er binnenkomt dekt eerst de kosten van die maand,
 * wat daarboven komt is winst. `nodig` = de kosten plus de winst die we willen overhouden.
 */
export type MaandStand = 'doel' | 'gedekt' | 'tekort'

export type DoelStaaf = {
  /** Gefactureerd + nog te factureren (negatief = meer creditnota's dan facturen: getekend als 0). */
  binnen: number
  /** Kosten, budget vennoten en lonen samen. */
  kosten: number
  /** Wat overblijft (negatief = tekort). */
  over: number
  nodig: number
  stand: MaandStand
  /** Het stuk dat de kosten dekt: al gefactureerd en nog te factureren. */
  dekt: { zeker: number; verwacht: number }
  /** Het stuk boven de kosten. */
  winst: { zeker: number; verwacht: number }
  /** Wat ontbreekt om de kosten te dekken. */
  tekort: number
  /** Wat daarboven nog ontbreekt tot het doel. */
  totDoel: number
}

export function doelStaaf(m: Pick<PlanMaand, 'omzetGefactureerd' | 'omzetTeFactureren' | 'kosten' | 'loonkost' | 'winst'>, doelPerMaand: number): DoelStaaf {
  const kosten = Math.max(0, m.kosten + m.loonkost), doel = Math.max(0, doelPerMaand)
  const binnen = m.omzetGefactureerd + m.omzetTeFactureren, vol = Math.max(0, binnen)
  const g = Math.min(Math.max(0, m.omzetGefactureerd), vol)
  const dektZeker = Math.min(g, kosten), dektAlles = Math.min(vol, kosten)
  const nodig = kosten + doel
  return {
    binnen, kosten, over: m.winst, nodig,
    stand: m.winst < 0 ? 'tekort' : m.winst >= doel ? 'doel' : 'gedekt',
    dekt: { zeker: dektZeker, verwacht: dektAlles - dektZeker },
    winst: { zeker: Math.max(0, g - kosten), verwacht: Math.max(0, vol - Math.max(g, kosten)) },
    tekort: Math.max(0, kosten - vol),
    totDoel: Math.max(0, nodig - Math.max(vol, kosten)),
  }
}

/** Hoeveel maanden het doel halen, enkel hun kosten dekken, of te weinig hebben. */
export function telStanden(staven: DoelStaaf[]): Record<MaandStand, number> {
  const t: Record<MaandStand, number> = { doel: 0, gedekt: 0, tekort: 0 }
  for (const s of staven) t[s.stand]++
  return t
}
