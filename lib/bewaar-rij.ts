/**
 * Vanzelf bewaren tijdens het typen: één bewaring tegelijk, daarna enkel de laatste versie.
 *
 * Zonder dit vertrekken twee bewaringen naast elkaar. Duurt de eerste lang, of herhaalt de browser ze bij een
 * drukke databank (lib/snel-laden.ts), dan komt de oude tekst na de nieuwe toe en is het laatste stuk weg.
 * Pure module (client-safe, getest in tests/bewaar-rij.test.ts).
 */
export type BewaarRij<T> = {
  /** Een nieuwe versie: meteen bewaren, of zodra de lopende bewaring klaar is. Klaar = alles is bewaard. */
  zet: (waarde: T) => Promise<void>
  /** Wat nog klaarstaat alsnog bewaren, bv. bij het sluiten van een venster. */
  rest: () => Promise<void>
}

/** `samen` voegt twee versies samen die elk maar een deel bevatten (bv. enkel de titel); standaard telt de nieuwste. */
export function bewaarRij<T>(bewaar: (waarde: T) => Promise<void>, samen: (oud: T, nieuw: T) => T = (_oud, nieuw) => nieuw): BewaarRij<T> {
  const wacht: T[] = []
  let loopt: Promise<void> | null = null
  const erbij = (w: T) => { wacht.splice(0, wacht.length, wacht.length ? samen(wacht[0], w) : w) }
  const ronde = async () => {
    while (wacht.length) {
      const deze = wacht.splice(0, 1)[0]
      try { await bewaar(deze) } catch (e) {
        // Kwam er intussen een nieuwere versie bij, dan is die aan de beurt. Anders blijft deze klaarstaan voor de volgende poging.
        const nieuwer = wacht.length > 0
        wacht.splice(0, wacht.length, nieuwer ? samen(deze, wacht[0]) : deze)
        if (!nieuwer) throw e
      }
    }
  }
  const start = () => {
    loopt ??= ronde().finally(() => { loopt = null })
    return loopt
  }
  return { zet: (w) => { erbij(w); return start() }, rest: () => (loopt ?? (wacht.length ? start() : Promise.resolve())) }
}
