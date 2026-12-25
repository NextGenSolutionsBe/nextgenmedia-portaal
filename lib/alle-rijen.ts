/**
 * De databank geeft per vraag nooit meer dan 1000 rijen terug, ook niet met .limit(5000).
 * Wie alles nodig heeft, leest dus per 1000, met een vaste volgorde (sorteer altijd ook op id,
 * anders kan een rij twee keer of nooit voorkomen). Een fout wordt gegooid: een half antwoord
 * is erger dan geen antwoord.
 */
export async function alleRijen<T>(maak: (van: number, tot: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>, max = 20_000): Promise<T[]> {
  const uit: T[] = []
  for (let van = 0; van < max; van += 1000) {
    const { data, error } = await maak(van, van + 999)
    if (error) throw new Error(error.message)
    uit.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) break
  }
  return uit
}

/** Ids in blokken: een lijst ids gaat in de URL, en die mag niet te lang worden (150 uuid's is veilig). */
export function inBlokken<T>(lijst: readonly T[], per = 150): T[][] {
  const uit: T[][] = []
  for (let i = 0; i < lijst.length; i += per) uit.push(lijst.slice(i, i + per))
  return uit
}

/** Rijen bij een lijst ids, per blok gevraagd (tegelijk) en per 1000 gelezen. Dubbele en lege ids vallen weg. */
export async function rijenBijIds<T>(ids: readonly (string | null | undefined)[], maak: (blok: string[], van: number, tot: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>, per = 150): Promise<T[]> {
  const uniek = [...new Set(ids.filter((x): x is string => !!x))]
  const delen = await Promise.all(inBlokken(uniek, per).map((blok) => alleRijen<T>((a, b) => maak(blok, a, b))))
  return delen.flat()
}
