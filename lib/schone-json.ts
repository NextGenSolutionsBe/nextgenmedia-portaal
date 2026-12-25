/**
 * Tekens die Postgres weigert, uit de JSON die we naar de databank sturen: het nulteken en een halve emoji
 * (een los deel van een surrogaatpaar, bv. als een tekst midden in een emoji afgekapt werd). Eén zo'n teken
 * in één veld laat anders de hele schrijfactie mislukken, ook een pakket van 200 rijen: een mail met een raar
 * onderwerp hield zo een mailbox tegen en een bijschrift alle posts van een klant (review 25 dec 2026).
 *
 * JSON.stringify schrijft een heel surrogaatpaar als het teken zelf en enkel een los deel als \ud83d. We lopen
 * escape per escape, dus een gebruiker die letterlijk \u0000 typt (in JSON: \\u0000) houdt zijn tekst.
 */
const VERDACHT = /\\u(?:0000|d[89a-f])/i
const ESCAPE = /\\(?:u([0-9a-f]{4})|[^u])/gi

export function schoneJson(tekst: string): string {
  if (!VERDACHT.test(tekst)) return tekst
  return tekst.replace(ESCAPE, (alles: string, code?: string) => (code && /^(?:0000|d[89a-f][0-9a-f]{2})$/i.test(code) ? '' : alles))
}
