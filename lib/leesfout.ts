/** Enkel een tabel of kolom die nog niet bestaat (vóór een migratie) telt als "er is niets". */
const BESTAAT_NIET = /does not exist|could not find/i

/**
 * Een mislukte lezing is geen lege lijst. Voor wie op het antwoord verder bouwt (bv. taken
 * afvinken): dan stoppen we liever, de volgende ronde leest opnieuw.
 */
export function stopBijLeesfout(...antwoorden: { error?: { message: string } | null }[]): void {
  for (const { error } of antwoorden) if (error && !BESTAAT_NIET.test(error.message)) throw new Error(error.message)
}

/**
 * De ene rij waar een pagina of link op draait. Niet gevonden, of een id dat er geen is (22P02): null, en dan mag
 * "bestaat niet". Lukt het lezen niet, dan een fout: anders denkt een klant bij een hapering dat zijn link stuk is.
 */
export function rijOfFout<T>(r: { data: T; error?: { message: string; code?: string } | null }): T {
  if (r.error?.code !== '22P02') stopBijLeesfout(r)
  return r.data
}
