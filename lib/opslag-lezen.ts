/** De zin voor wie een document opent en de opslag even niet antwoordt. */
export const BESTAND_HAPERT = 'Het document kon even niet geladen worden. Probeer het zo opnieuw.'

type Antwoord = { data: Blob | null; error: unknown }

/** Zegt de opslag dat het bestand er niet is (404 en andere 4xx), of antwoordde ze gewoon niet? Geen verbinding, te druk of 5xx = niet weg. */
export function isEchtWeg(fout: unknown): boolean {
  if (!fout) return true
  const { status, statusCode, message } = fout as { status?: unknown; statusCode?: unknown; message?: unknown }
  if (/not found|does not exist/i.test(String(message ?? ''))) return true
  // De opslag antwoordt HTTP 400 en zet de echte code in statusCode.
  const code = Number(statusCode) || Number(status) || 0
  return code >= 400 && code < 500 && code !== 408 && code !== 429
}

/**
 * Een bestand uit de opslag, of null als het er echt niet is. Hapert de opslag, dan een fout: anders leest een
 * klant "niet gevonden" bij een contract dat er gewoon staat, of krijgt hij stil een oudere versie.
 */
export async function haalBestand(download: PromiseLike<Antwoord>): Promise<Blob | null> {
  const { data, error } = await download
  if (data && !error) return data
  if (isEchtWeg(error)) return null
  console.error('[opslag] hapert:', (error as { message?: unknown } | null)?.message ?? error)
  throw new Error(BESTAND_HAPERT)
}
