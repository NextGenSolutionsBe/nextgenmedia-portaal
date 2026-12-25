/** Enkel een tabel of kolom die nog niet bestaat (vóór een migratie) telt als "er is niets". */
const BESTAAT_NIET = /does not exist|could not find/i

/**
 * Een mislukte lezing is geen lege lijst. Voor wie op het antwoord verder bouwt (bv. taken
 * afvinken): dan stoppen we liever, de volgende ronde leest opnieuw.
 */
export function stopBijLeesfout(...antwoorden: { error?: { message: string } | null }[]): void {
  for (const { error } of antwoorden) if (error && !BESTAAT_NIET.test(error.message)) throw new Error(error.message)
}
