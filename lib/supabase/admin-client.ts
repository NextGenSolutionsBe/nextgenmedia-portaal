import { createClient as createAdminClient } from '@supabase/supabase-js'
import { redenOnveiligAdres } from '@/lib/veilig-pad'
import { schoneJson } from '@/lib/schone-json'

/**
 * De service-role client, los van lib/supabase/server.ts.
 *
 * WAAROM APART — de middleware draait op de EDGE-runtime en heeft deze client
 * nodig om rollen te lezen. Importeerde ze die uit server.ts, dan trok de
 * bundler ook React's `cache()` mee, en dat bestaat niet in de edge-build van
 * React ("'cache' is not exported from 'react'"). Dit bestand houdt daarom
 * bewust ALLES buiten de deur wat Next of React aangaat: enkel supabase-js en
 * de (pure) controle op het adres.
 *
 * server.ts exporteert deze functie gewoon opnieuw, dus bestaande imports
 * blijven werken.
 */

/**
 * De fetch van de service-role client. Eén plek waar elk verzoek met onze hoogste
 * sleutel langskomt, dus ook één plek die nakijkt of het adres is wat de code
 * bedoelde (zie lib/veilig-pad.ts): een opslagpad uit een verzoek kan zo nooit naar
 * een andere bucket of een ander deel van Supabase springen, ook niet als een route
 * haar eigen controle vergeet. Geweigerd = een gewone fout van supabase-js.
 * Om dezelfde reden gaan tekens die Postgres weigert er hier uit (lib/schone-json.ts).
 */
export function veiligeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const reden = redenOnveiligAdres(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (reden) {
    console.error(`[supabase] verzoek geweigerd: ${reden}`) // nooit het pad zelf in de logs
    return Promise.reject(new Error('Ongeldig pad'))
  }
  const body = typeof init?.body === 'string' ? schoneJson(init.body) : init?.body
  return fetch(input, { ...init, body, cache: 'no-store' })
}

export function createAdminSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is niet ingesteld')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createAdminClient<any>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    // Deze database wordt gedeeld met een tweede applicatie, die in een eigen
    // schema woont. Wij pinnen ons expliciet op `public` in plaats van op de
    // standaard te vertrouwen: dan kan een wijziging elders nooit stilletjes
    // onze queries naar het verkeerde schema laten wijzen.
    db: { schema: 'public' },
    // Nooit in de datacache van Next: een publieke pagina (tekenlink, offerte)
    // leest de databank vóór cookies of headers, en dan bewaarde Next dat
    // antwoord voor altijd. Gevolg: een getekend contract toonde opnieuw het
    // tekenformulier en "geopend" telde verkeerd (gezien op 4 nov 2026).
    // Niet in de middleware (edge): daar is er geen datacache en hoort de
    // fetch ongewijzigd te blijven.
    ...(process.env.NEXT_RUNTIME === 'edge' ? {} : {
      global: { fetch: veiligeFetch },
    }),
  })
}
