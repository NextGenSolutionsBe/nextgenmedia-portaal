/**
 * Veel rijen in één keer schrijven, zonder dat één rij de rest tegenhoudt.
 *
 * Postgres neemt een pakket helemaal of helemaal niet. Weigert het één rij, dan delen we het pakket telkens
 * in twee tot enkel die rij overblijft: de andere staan er dan gewoon, met een handvol vragen extra.
 */

type Fout = { message: string; code?: string }

/**
 * Weigert de databank deze rij zelf: een waarde die niet kan (SQLSTATE klasse 22) of een regel van de tabel
 * (klasse 23)? Dat is de volgende keer niet anders. Een storing of een timeout heeft nooit zo'n code. Ook
 * 23503 telt niet: de rij verwijst naar iets dat net verwijderd werd, en de volgende ronde weet dat al.
 */
export const isWeigering = (fout: unknown): boolean =>
  /^(?:22|23(?!503))[0-9A-Z]{3}$/.test(String((fout as { code?: unknown } | null | undefined)?.code ?? ''))

/**
 * Schrijft de rijen en geeft terug wat de databank weigerde (meestal niets). Elke andere fout gooit, zodat de
 * aanroeper niets als gelezen aanduidt. `schrijf` moet twee keer dezelfde rij verdragen (een upsert).
 */
export async function schrijfRijen<T>(rijen: T[], schrijf: (deel: T[]) => PromiseLike<{ error: Fout | null }>): Promise<{ rij: T; fout: Fout }[]> {
  if (!rijen.length) return []
  const { error } = await schrijf(rijen)
  if (!error) return []
  if (!isWeigering(error)) throw new Error(error.message)
  if (rijen.length === 1) return [{ rij: rijen[0], fout: error }]
  const helft = Math.ceil(rijen.length / 2)
  return [...await schrijfRijen(rijen.slice(0, helft), schrijf), ...await schrijfRijen(rijen.slice(helft), schrijf)]
}
