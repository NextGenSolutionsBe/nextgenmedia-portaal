import 'server-only'

/**
 * Foutmeldingen die naar de browser gaan, filteren.
 *
 * Het probleem: `err.message` rechtstreeks terugsturen lekt interne details —
 * tabelnamen, kolomnamen, constraint-namen, PostgREST-codes. Dat is gratis
 * informatie voor iemand die de database in kaart wil brengen.
 *
 * De aanpak: BEDOELDE meldingen (die wij zelf schrijven, zoals "Titel is
 * verplicht") blijven gewoon zichtbaar — die helpen de gebruiker. Alles wat
 * eruitziet als een technische/database-fout wordt vervangen door een neutrale
 * tekst. De volledige fout gaat altijd naar de serverlog, zodat wij hem wél zien.
 */

// Signalen dat een melding uit de database of het framework komt.
const INTERNAL_MARKERS = [
  'relation ', 'column ', 'constraint', 'duplicate key', 'violates',
  'syntax error', 'invalid input', 'null value in', 'permission denied',
  'pgrst', 'postgres', 'supabase', 'jwt', 'schema cache', 'does not exist',
  'econnrefused', 'etimedout', 'fetch failed', 'at async', 'at object.',
  // Een databank onder druk of een waarde die niet past.
  'connection pool', 'connection slots', 'retrying the connection', 'canceling statement', 'json object', 'out of range', 'field overflow', 'value too long',
  'deadlock', 'could not serialize', 'upstream',
]

const GENERIC = 'Er ging iets mis. Probeer het opnieuw of neem contact op als het blijft gebeuren.'

/** Ziet deze melding eruit als interne techniek i.p.v. iets voor de gebruiker? */
export function looksInternal(message: string): boolean {
  const m = message.toLowerCase()
  if (message.length > 200) return true          // stacktrace-achtig
  return INTERNAL_MARKERS.some((marker) => m.includes(marker))
}

/** Een fout van JavaScript zelf (verkeerde of lege invoer die we niet verwachtten). Onze eigen meldingen zijn altijd een gewone Error. */
const isCodefout = (err: unknown) => err instanceof TypeError || err instanceof RangeError || err instanceof SyntaxError || err instanceof ReferenceError

/**
 * Veilige melding voor de gebruiker + volledige fout in de serverlog.
 * `context` maakt de logregel terugvindbaar (bv. 'clients.POST').
 */
export function safeMessage(err: unknown, context?: string): string {
  // supabase-js geeft zijn fout als gewoon object: dat is altijd techniek (en als tekst "[object Object]").
  const isObject = !!err && typeof err === 'object' && !(err instanceof Error)
  const raw = err instanceof Error ? err.message : isObject ? '' : String(err ?? '')
  // Altijd volledig loggen — dit is de plek waar wij de details wél zien.
  console.error(`[api${context ? `:${context}` : ''}]`, err)
  if (!raw || isCodefout(err)) return GENERIC
  return looksInternal(raw) ? GENERIC : raw
}
