/** Enkel een tabel of kolom die nog niet bestaat (vóór een migratie) telt als "er is niets". */
const BESTAAT_NIET = /does not exist|could not find/i

/**
 * Een mislukte lezing is geen lege lijst. Voor wie op het antwoord verder bouwt (bv. taken
 * afvinken): dan stoppen we liever, de volgende ronde leest opnieuw.
 */
export function stopBijLeesfout(...antwoorden: { error?: { message: string } | null }[]): void {
  for (const { error } of antwoorden) if (error && !BESTAAT_NIET.test(error.message)) throw new Error(error.message)
}

/** Een lijst om mee te rekenen of te tonen: lukt het lezen niet, dan een fout en nooit "er is niets" of 0. */
export async function lijstOfFout<T>(vraag: PromiseLike<{ data: T[] | null; error?: { message: string } | null }>): Promise<T[]> {
  const r = await vraag
  stopBijLeesfout(r)
  return r.data ?? []
}

/**
 * De ene rij waar een pagina of link op draait. Niet gevonden, of een id dat er geen is (22P02): null, en dan mag
 * "bestaat niet". Lukt het lezen niet, dan een fout: anders denkt een klant bij een hapering dat zijn link stuk is.
 */
export function rijOfFout<T>(r: { data: T; error?: { message: string; code?: string } | null }): T {
  if (r.error?.code !== '22P02') stopBijLeesfout(r)
  return r.data
}

/** Geen rij, of een id dat er geen is: dan mag "niet gevonden". */
const GEEN_RIJ = new Set(['22P02', 'PGRST116'])

/**
 * Na een lezing van één rij waarop "niet gevonden" volgt: lukte het lezen niet, dan is dat een fout en geen "niet gevonden".
 * Anders denkt iemand bij een hapering dat zijn klant, factuur of taak weg is.
 */
export function nietTeLezen(error: { message: string; code?: string } | null | undefined): void {
  if (error && !GEEN_RIJ.has(error.code ?? '')) stopBijLeesfout({ error })
}
