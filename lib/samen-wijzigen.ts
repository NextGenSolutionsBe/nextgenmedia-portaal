/**
 * Een lijst of object dat in één veld bewaard wordt (labels, kleuren, vaste taken) en dat twee mensen kunnen aanpassen.
 * Het venster stuurt mee wat het toonde (`gezien`), de server past enkel het verschil toe op wat er nu staat (`nu`, vers
 * gelezen). Zo blijft wat een collega of de klant intussen toevoegde, aanpaste of weghaalde.
 * Losse velden van één rij: enkelGewijzigd (lib/enkel-gewijzigd.ts).
 * Pure module (client-safe, getest in tests/oud-venster-inhoud.test.ts).
 */

const gelijk = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Losse waarden, bv. de labels op een post: wat jij aantikte komt erbij, wat jij weghaalde gaat eraf. */
export function samenIds(nu: string[], gezien: string[], nieuw: string[]): string[] {
  const blijft = nu.filter((x) => nieuw.includes(x) || !gezien.includes(x))
  return [...blijft, ...nieuw.filter((x) => !gezien.includes(x) && !blijft.includes(x))]
}

/** Een object per sleutel, bv. een kleur per fase. Weg uit `nieuw` (of leeg) = die sleutel is weer leeg. */
export function samenObject<T>(nu: Record<string, T>, gezien: Record<string, unknown>, nieuw: Record<string, T | null | undefined>): Record<string, T> {
  const uit = { ...nu }
  for (const k of new Set([...Object.keys(gezien), ...Object.keys(nieuw)])) {
    const waarde = nieuw[k]
    if (gelijk(gezien[k], waarde)) continue
    if (waarde === null || waarde === undefined) delete uit[k]
    else uit[k] = waarde
  }
  return uit
}

/**
 * Een lijst van rijen met een eigen sleutel, bv. de vaste taken. Per rij telt jouw versie als je ze aanpaste, anders die
 * van nu. De volgorde is die van nu, tenzij jij iets verplaatste.
 */
export function samenLijst<T extends object>(nu: T[], gezien: T[], nieuw: T[], sleutel: (rij: T) => string): T[] {
  const op = (l: T[]) => new Map(l.map((rij) => [sleutel(rij), rij]))
  const nuOp = op(nu), gezienOp = op(gezien), nieuwOp = op(nieuw)
  const uit = new Map<string, T>()
  for (const [k, rij] of nuOp) {
    const jij = nieuwOp.get(k)
    if (gezienOp.has(k) && !jij) continue // jij haalde ze weg
    uit.set(k, jij && !gelijk(gezienOp.get(k), jij) ? jij : rij)
  }
  // Wat jij toevoegde. Paste je een rij aan die een collega intussen weghaalde, dan blijft jouw tekst.
  for (const [k, rij] of nieuwOp) if (!uit.has(k) && !gelijk(gezienOp.get(k), rij)) uit.set(k, rij)

  const samen = [...gezienOp.keys()].filter((k) => nieuwOp.has(k))
  const verplaatst = !gelijk(samen, [...nieuwOp.keys()].filter((k) => gezienOp.has(k)))
  const [eerst, dan] = (verplaatst ? [nieuwOp, nuOp] : [nuOp, nieuwOp]).map((m) => [...m.keys()].filter((k) => uit.has(k)))
  const volgorde = [...eerst]
  dan.forEach((k, i) => { if (!volgorde.includes(k)) volgorde.splice(i ? volgorde.indexOf(dan[i - 1]) + 1 : 0, 0, k) })
  return volgorde.map((k) => uit.get(k)!)
}
