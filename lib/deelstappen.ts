/** Eén sleutel per opslagactie: de server verwerkt dezelfde sleutel nooit twee keer. */
export const nieuweSleutel = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`)

export type Deelstappen = {
  /** true = bewaard (nu of eerder), false = geweigerd. Valt de verbinding weg, dan gooit `stuur` en blijft de stap open. */
  doe: (sleutel: string, stuur: () => Promise<boolean>, staatErAl: () => Promise<boolean>) => Promise<boolean>
}

/**
 * Verder opslaan waar het stopte. Elke deelstap (een interne kost, een bijlage) gebeurt hoogstens één keer: wat lukte,
 * slaan we bij een tweede klik over. Viel het antwoord weg, dan weten we niet of de server het bewaarde: dan kijken we
 * eerst na of het er al staat.
 */
export function deelstappen(): Deelstappen {
  const stand = new Map<string, 'klaar' | 'onzeker'>()
  return {
    async doe(sleutel, stuur, staatErAl) {
      if (stand.get(sleutel) === 'klaar') return true
      if (stand.get(sleutel) === 'onzeker' && (await staatErAl())) { stand.set(sleutel, 'klaar'); return true }
      stand.set(sleutel, 'onzeker')
      const ok = await stuur()
      if (ok) stand.set(sleutel, 'klaar')
      else stand.delete(sleutel)
      return ok
    },
  }
}

/**
 * Een vaste sleutel per rij, ook als er twee precies gelijke in de lijst staan of als iemand er intussen een weghaalt:
 * de inhoud plus de hoeveelste keer die inhoud voorkomt.
 */
export function metVolgnummer<T>(lijst: T[], inhoud: (x: T) => string): { rij: T; inhoud: string; keer: number; sleutel: string }[] {
  const gezien = new Map<string, number>()
  return lijst.map((rij) => {
    const i = inhoud(rij), keer = (gezien.get(i) ?? 0) + 1
    gezien.set(i, keer)
    return { rij, inhoud: i, keer, sleutel: `${i}#${keer}` }
  })
}
