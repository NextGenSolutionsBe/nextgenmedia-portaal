/**
 * Eén databaselezing met een reservepoging (4 dec 2026). Geen imports: draait
 * ook in de middleware (edge).
 *
 * Waarom: de middleware zoekt bij elke vraag de rol en de tweede stap op. Dat
 * duurt normaal 20 à 40 ms, maar als de databank even druk is (of een open
 * verbinding stil dood is) bleef één lezing hangen tot de tijdslimiet van 3 s,
 * en dan kreeg je "De databank reageert even niet". Nu:
 *
 * - Na `reserveNaMs` zonder antwoord vertrekt een tweede, identieke lezing,
 *   naast de eerste. Wie eerst een bruikbaar antwoord geeft, telt.
 * - Een tijdelijke fout (geen verbinding of een 5xx van de databank) start de
 *   tweede meteen. Supabase gooit in dat geval niet maar geeft `{ data: null,
 *   error }`; vroeger lazen we dat als "geen rij" en kreeg een beheerder
 *   "Geen toegang" of de inlogpagina.
 * - Een gewone fout (4xx, bv. twee rijen bij maybeSingle) blijft "geen rij",
 *   zoals altijd: opnieuw vragen geeft hetzelfde antwoord.
 * - Na `maxMs` zonder bruikbaar antwoord: `{ ok: false }` (de middleware zegt
 *   dan eerlijk dat de databank even niet reageert).
 *
 * Getest in tests/lezing-reserve.test.ts.
 */

export type Lezing<T> = { ok: true; data: T | null } | { ok: false }

export type DbAntwoord<T> = { data: T | null; error?: unknown; status?: number }

export const RESERVE_NA_MS = 1500
export const MAX_LEZING_MS = 5000

/** Geen verbinding (status 0) of een serverfout (5xx): opnieuw proberen heeft zin. */
export function isTijdelijkeFout(r: { data?: unknown; error?: unknown; status?: number } | null | undefined): boolean {
  if (!r || !r.error) return false
  const s = typeof r.status === 'number' ? r.status : 0
  return s === 0 || s >= 500
}

export function leesMetReserve<T>(
  maakVraag: () => PromiseLike<DbAntwoord<T>>,
  opties: { reserveNaMs?: number; maxMs?: number } = {},
): Promise<Lezing<T>> {
  const reserveNaMs = opties.reserveNaMs ?? RESERVE_NA_MS
  const maxMs = opties.maxMs ?? MAX_LEZING_MS

  return new Promise<Lezing<T>>((los) => {
    let klaar = false
    let lopend = 0
    let tweedeGestart = false
    const klokken: ReturnType<typeof setTimeout>[] = []

    const eind = (l: Lezing<T>) => {
      if (klaar) return
      klaar = true
      for (const k of klokken) clearTimeout(k)
      los(l)
    }
    const naFout = () => {
      if (klaar) return
      if (!tweedeGestart) tweede()
      else if (lopend === 0) eind({ ok: false })
    }
    const start = () => {
      lopend++
      let vraag: PromiseLike<DbAntwoord<T>>
      try { vraag = maakVraag() } catch { lopend--; naFout(); return }
      Promise.resolve(vraag).then(
        (r) => {
          lopend--
          if (r && !isTijdelijkeFout(r)) eind({ ok: true, data: r.data ?? null })
          else naFout()
        },
        () => { lopend--; naFout() },
      )
    }
    function tweede() {
      if (klaar || tweedeGestart) return
      tweedeGestart = true
      start()
    }

    start()
    klokken.push(setTimeout(tweede, reserveNaMs))
    klokken.push(setTimeout(() => eind({ ok: false }), maxMs))
  })
}
