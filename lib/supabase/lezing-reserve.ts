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

/**
 * Drukmeter (7 dec 2026). Onthoudt per instantie welke lezingen traag waren of
 * mislukten. Waarom: de reserve hierboven helpt als één verbinding stil dood
 * is, maar als de databank zelf overbelast is, verdubbelt ze net het werk. Op
 * 7 dec 2026 zat de API van de databank zo vast: elke trage lezing kreeg een
 * tweede, elke 503 werd in de browser nog twee keer verstuurd, en de drukte
 * hield zichzelf in stand. Zijn er in het venster `drempel` slechte lezingen
 * geweest, dan is het druk: één poging, geen reserve, geen herhaling.
 */
export class Drukmeter {
  private slecht: number[] = []
  constructor(private readonly vensterMs = 20_000, private readonly drempel = 3) {}

  /** Na elke lezing: hoe lang ze duurde en of ze lukte. */
  noteer(nu: number, ms: number, ok: boolean, traagMs = RESERVE_NA_MS): void {
    if (ok && ms < traagMs) return
    this.slecht.push(nu)
    if (this.slecht.length > 50) this.slecht.shift()
  }

  druk(nu: number): boolean {
    this.slecht = this.slecht.filter((t) => nu - t < this.vensterMs)
    return this.slecht.length >= this.drempel
  }
}

/**
 * Korte cache per instantie (7 dec 2026), met een vaste bovengrens zodat het
 * geheugen nooit groeit: de oudste sleutel gaat eruit. Sleutels zijn altijd
 * waarden die al nagekeken zijn (gebruikers-id uit een ondertekende token).
 */
export class KorteCache<T> {
  private m = new Map<string, { tot: number; w: T }>()
  constructor(private readonly max = 500) {}

  get(sleutel: string, nu: number): { w: T } | null {
    const e = this.m.get(sleutel)
    if (!e) return null
    if (e.tot <= nu) { this.m.delete(sleutel); return null }
    return { w: e.w }
  }

  zet(sleutel: string, w: T, tot: number): void {
    this.m.delete(sleutel)
    this.m.set(sleutel, { tot, w })
    while (this.m.size > this.max) {
      const oudste = this.m.keys().next().value
      if (oudste === undefined) break
      this.m.delete(oudste)
    }
  }

  vergeet(sleutel: string): void { this.m.delete(sleutel) }
}

/** Geen verbinding (status 0) of een serverfout (5xx): opnieuw proberen heeft zin. */
export function isTijdelijkeFout(r: { data?: unknown; error?: unknown; status?: number } | null | undefined): boolean {
  if (!r || !r.error) return false
  const s = typeof r.status === 'number' ? r.status : 0
  return s === 0 || s >= 500
}

export function leesMetReserve<T>(
  maakVraag: () => PromiseLike<DbAntwoord<T>>,
  opties: { reserveNaMs?: number; maxMs?: number; meter?: Drukmeter } = {},
): Promise<Lezing<T>> {
  const reserveNaMs = opties.reserveNaMs ?? RESERVE_NA_MS
  const maxMs = opties.maxMs ?? MAX_LEZING_MS
  const meter = opties.meter
  const begin = Date.now()
  // Druk: één poging, geen reserve en geen herhaling (zie Drukmeter).
  const druk = meter ? meter.druk(begin) : false

  return new Promise<Lezing<T>>((los) => {
    let klaar = false
    let lopend = 0
    let tweedeGestart = false
    const klokken: ReturnType<typeof setTimeout>[] = []

    const eind = (l: Lezing<T>) => {
      if (klaar) return
      klaar = true
      for (const k of klokken) clearTimeout(k)
      if (meter) meter.noteer(Date.now(), Date.now() - begin, l.ok)
      los(l)
    }
    const naFout = () => {
      if (klaar) return
      if (!tweedeGestart && !druk) tweede()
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
    if (!druk) klokken.push(setTimeout(tweede, reserveNaMs))
    klokken.push(setTimeout(() => eind({ ok: false }), maxMs))
  })
}
