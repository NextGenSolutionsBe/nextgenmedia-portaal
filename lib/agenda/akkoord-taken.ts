// Akkoorden en handtekeningen → Agenda (10 dec 2026, op vraag). Puur model
// (testbaar, tests/akkoord-taken.test.ts); de server staat in
// akkoord-taken-server.ts.
//
// Zodra Marco, Bram of Chiara iets moet goedkeuren of tekenen (een uitgave
// van de vennoten, een aankoop, een contract tegentekenen, een contract uit de
// bibliotheek, een vestingkaart, regels, een verlofaanvraag), komt er een taak
// in hun agenda op de dag dat het binnenkwam.
//
// - Eén taak per persoon, per soort en per dag ("3 aankopen goedkeuren"),
//   nooit één per bonnetje. Komt er die dag nog iets bij, dan komt het in
//   dezelfde taak.
// - Wat al in een taak staat, blijft daar (ook als iemand de taak naar een
//   andere dag verzette): de taak onthoudt wat erin zit (`velden.akkoord`).
//   Zo krijgt niets een tweede taak.
// - De taak is privé (enkel die persoon), want uitgaven en vesting zijn enkel
//   voor de vennoten.
// - Alles getekend of goedgekeurd = de app vinkt de taak af. Vinkte iemand ze
//   zelf af en komt er daarna die dag nog iets bij, dan gaat ze terug open.
// - Nooit een taak verwijderd. Haalt iemand een taak weg (prullenbak), dan
//   maakt de app voor wat erin stond geen nieuwe.

export const AKKOORD_SOORTEN = ['uitgaven', 'aankopen', 'tegentekenen', 'bibliotheek', 'vesting', 'regels', 'verlof'] as const
export type AkkoordSoort = (typeof AKKOORD_SOORTEN)[number]
export const isAkkoordSoort = (v: unknown): v is AkkoordSoort => (AKKOORD_SOORTEN as readonly string[]).includes(String(v))

/** Iets dat op één persoon wacht. `sleutel` verandert als het opnieuw moet (andere cijfers, nieuwe versie). */
export type AkkoordItem = { sleutel: string; soort: AkkoordSoort; persoonId: string; label: string; href: string }

/** Wat een taak onthoudt: alles wat er ooit in kwam (k = sleutel, t = label, h = link) en wat nog openstaat. */
export type TaakItem = { k: string; t: string; h: string }
export type TaakStand = { items: TaakItem[]; open: string[]; afdruk: string }

export const BRON_PREFIX = 'akkoord:'
export const taakRef = (soort: AkkoordSoort, datum: string, persoonId: string) => `${BRON_PREFIX}${soort}:${datum}:${persoonId}`
export function leesRef(ref: string): { soort: AkkoordSoort; datum: string; persoonId: string } | null {
  const m = /^akkoord:([a-z]+):(\d{4}-\d{2}-\d{2}):(.+)$/.exec(ref)
  if (!m || !isAkkoordSoort(m[1])) return null
  return { soort: m[1], datum: m[2], persoonId: m[3] }
}

export const DOOR_APP = 'De app'

// ── Hulp ────────────────────────────────────────────────────────────────────

/** Korte, vaste vingerafdruk van een tekst (FNV-1a): een andere tekst = een andere sleutel. */
export function vingerafdruk(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36)
}

/** Een label dat veilig in een link van de beschrijving past: één regel, geen haakjes van markdown of HTML. */
export function schoonLabel(s: string | null | undefined, max = 140): string {
  const t = String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[<>[\]`*_|#]/g, '').replace(/\s+/g, ' ').trim()
  return (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t) || 'Zonder titel'
}

/** Enkel een link binnen de app. */
const schoneLink = (h: string) => (/^\/[A-Za-z0-9/_\-?=&%.:]*$/.test(h) ? h : '/admin')

const EURO = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const euro = (x: number | null | undefined) => EURO.format(Number(x) || 0).replace(/ /g, ' ')

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
export const maandNaam = (ym: string) => { const [j, m] = ym.split('-').map(Number); return MAANDEN[(m || 1) - 1] ? `${MAANDEN[m - 1]} ${j}` : ym }

/** "A", "A en B", "A, B en C". */
export function lijstTekst(namen: string[]): string {
  if (namen.length <= 1) return namen[0] ?? ''
  return `${namen.slice(0, -1).join(', ')} en ${namen[namen.length - 1]}`
}

/** Vandaag in Belgische tijd (JJJJ-MM-DD). */
export const vandaagBrussel = (nu: Date = new Date()) => nu.toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

/** Tegen wanneer: 17:00, of 23:59 als het pas na vijf uur binnenkomt (anders staat de taak meteen te laat). */
export function deadlineUur(nu: Date = new Date()): string {
  const uur = Number(nu.toLocaleTimeString('en-GB', { timeZone: 'Europe/Brussels', hour: '2-digit', hour12: false }).slice(0, 2))
  return uur >= 17 ? '23:59' : '17:00'
}

// ── Titel en beschrijving ───────────────────────────────────────────────────

type Tekst = { een: (label: string) => string; meer: (n: number) => string; kop: string; klaar: string }
const TEKST: Record<AkkoordSoort, Tekst> = {
  uitgaven: { een: (l) => `Akkoord geven: ${l}`, meer: (n) => `Akkoord geven op ${n} uitgaven van de vennoten`, kop: 'Wacht op jouw akkoord in Uitgaven vennoten:', klaar: 'Alles is goedgekeurd.' },
  aankopen: { een: (l) => `Aankoop goedkeuren: ${l}`, meer: (n) => `${n} aankopen goedkeuren`, kop: 'Wacht op jouw goedkeuring in Aankopen:', klaar: 'Alles is goedgekeurd of afgekeurd.' },
  tegentekenen: { een: (l) => `Contract tegentekenen: ${l}`, meer: (n) => `${n} contracten tegentekenen`, kop: 'De klant tekende, nu wij nog:', klaar: 'Alles is tegengetekend.' },
  bibliotheek: { een: (l) => `Contract tekenen: ${l}`, meer: (n) => `${n} contracten uit de bibliotheek tekenen`, kop: 'Wacht op jouw handtekening in de Contractbibliotheek:', klaar: 'Alles is getekend.' },
  vesting: { een: (l) => `Vesting tekenen: ${l}`, meer: (n) => `Vesting: ${n} kaarten tekenen`, kop: 'Wacht op jouw handtekening in Vesting:', klaar: 'Alles is getekend.' },
  regels: { een: (l) => l, meer: (n) => `${n} keer regels tekenen`, kop: 'Wacht op jouw handtekening:', klaar: 'Alles is getekend.' },
  verlof: { een: (l) => `Verlof goedkeuren: ${l}`, meer: (n) => `${n} verlofaanvragen goedkeuren`, kop: 'Wacht op jouw beslissing in Personeel:', klaar: 'Alles is beslist.' },
}

export function taakTitel(soort: AkkoordSoort, items: TaakItem[], open: string[]): string {
  const openItems = items.filter((i) => open.includes(i.k))
  const l = openItems.length ? openItems : items
  const titel = l.length === 1 ? TEKST[soort].een(l[0].t) : TEKST[soort].meer(l.length)
  return titel.slice(0, 300)
}

/** De vaste laatste regel: alles daaronder typte iemand zelf (metEigenTekst). */
export const SLOT = 'Deze taak volgt de app: is alles getekend of goedgekeurd, dan vinkt ze zichzelf af.'

export function taakBeschrijving(soort: AkkoordSoort, items: TaakItem[], open: string[]): string {
  const t = TEKST[soort]
  const openItems = items.filter((i) => open.includes(i.k))
  const gedaan = items.filter((i) => !open.includes(i.k))
  const regels: string[] = []
  if (openItems.length) {
    regels.push(t.kop)
    regels.push(...openItems.map((i) => `- [${i.t}](${schoneLink(i.h)})`))
  } else {
    regels.push(t.klaar)
  }
  if (gedaan.length && openItems.length) regels.push('', `Al gedaan: ${lijstTekst(gedaan.map((i) => i.t))}.`)
  regels.push('', SLOT)
  return regels.join('\n')
}

// ── Wat moet er gebeuren? ───────────────────────────────────────────────────

export type BestaandeTaak = {
  id: string
  bron_ref: string
  status: string
  afgerond_door: string | null
  verwijderd: boolean
  velden: { akkoord?: Partial<TaakStand> | null } | null
}

export type Actie =
  | { soort: 'maak' }
  | { soort: 'werk_bij'; sluit?: boolean; heropen?: boolean; reden?: string }
  | { soort: 'niets' }

export type Plan = {
  ref: string
  soort: AkkoordSoort
  datum: string
  persoonId: string
  bestaand: BestaandeTaak | null
  stand: TaakStand
  nieuw: TaakItem[]
  actie: Actie
}

const sleutelVan = (persoonId: string, k: string) => `${persoonId}|${k}`

const geldigeItems = (v: unknown): TaakItem[] =>
  Array.isArray(v) ? v.filter((x): x is TaakItem => !!x && typeof x === 'object' && typeof (x as TaakItem).k === 'string' && typeof (x as TaakItem).t === 'string')
    .map((x) => ({ k: x.k, t: x.t, h: typeof x.h === 'string' ? x.h : '/admin' })) : []

export const afdrukVan = (items: TaakItem[], open: string[]) =>
  `${[...open].sort().join(',')}#${items.map((i) => `${i.k}=${i.t}=${i.h}`).join('|')}`

/**
 * Het plan voor één ronde. `soorten` = de soorten waarvan alles gelezen kon
 * worden: een soort die niet lukte, blijft onaangeroerd (nooit "alles
 * getekend" omdat het lezen mislukte).
 */
export function planAkkoordTaken(items: AkkoordItem[], taken: BestaandeTaak[], vandaag: string, soorten: readonly AkkoordSoort[]): Plan[] {
  const mee = new Set(soorten)
  const eigen = taken.map((t) => ({ t, ref: leesRef(t.bron_ref) })).filter((x): x is { t: BestaandeTaak; ref: NonNullable<ReturnType<typeof leesRef>> } => !!x.ref && mee.has(x.ref.soort))

  // Wat zit al in een taak (ook in een weggehaalde): daar blijft het.
  const toegewezen = new Set<string>()
  for (const { t, ref } of eigen) for (const i of geldigeItems(t.velden?.akkoord?.items)) toegewezen.add(sleutelVan(ref.persoonId, i.k))

  // Wat nu wacht (één keer per persoon en sleutel).
  const wacht = new Map<string, AkkoordItem>()
  for (const i of items) {
    if (!mee.has(i.soort) || !i.persoonId) continue
    const s = sleutelVan(i.persoonId, i.sleutel)
    if (!wacht.has(s)) wacht.set(s, i)
  }

  // Nieuw: in de taak van vandaag voor die persoon en dat soort.
  const nieuwPer = new Map<string, AkkoordItem[]>()
  for (const [s, i] of wacht) {
    if (toegewezen.has(s)) continue
    const ref = taakRef(i.soort, vandaag, i.persoonId)
    nieuwPer.set(ref, [...(nieuwPer.get(ref) ?? []), i])
  }

  const actief = new Map<string, BestaandeTaak>()
  for (const { t } of eigen) if (!t.verwijderd && !actief.has(t.bron_ref)) actief.set(t.bron_ref, t)

  const refs = [...new Set([...actief.keys(), ...nieuwPer.keys()])].sort()
  const plannen: Plan[] = []
  for (const ref of refs) {
    const r = leesRef(ref)!
    const b = actief.get(ref) ?? null
    const oud = geldigeItems(b?.velden?.akkoord?.items)
    const nieuwe = (nieuwPer.get(ref) ?? []).sort((a, z) => a.label.localeCompare(z.label, 'nl') || a.sleutel.localeCompare(z.sleutel))
    const nieuw: TaakItem[] = nieuwe.map((i) => ({ k: i.sleutel, t: schoonLabel(i.label), h: schoneLink(i.href) }))
    // Wat nog wacht, krijgt het label en de link van nu (bv. een contract dat een andere titel kreeg).
    const itemsNu = [...oud, ...nieuw].map((i) => {
      const w = wacht.get(sleutelVan(r.persoonId, i.k))
      return w ? { k: i.k, t: schoonLabel(w.label), h: schoneLink(w.href) } : i
    })
    const open = itemsNu.filter((i) => wacht.has(sleutelVan(r.persoonId, i.k))).map((i) => i.k)
    const stand: TaakStand = { items: itemsNu, open, afdruk: afdrukVan(itemsNu, open) }
    const zelfde = b?.velden?.akkoord?.afdruk === stand.afdruk
    let actie: Actie = { soort: 'niets' }
    if (!b) {
      if (nieuw.length) actie = { soort: 'maak' }
    } else {
      const klaar = b.status === 'klaar'
      if (nieuw.length) {
        actie = klaar ? { soort: 'werk_bij', heropen: true, reden: `Er kwam iets bij: ${lijstTekst(nieuw.map((i) => i.t))}.` } : { soort: 'werk_bij' }
      } else if (!open.length) {
        actie = !klaar ? { soort: 'werk_bij', sluit: true, reden: TEKST[r.soort].klaar } : zelfde ? { soort: 'niets' } : { soort: 'werk_bij' }
      } else if (klaar && (b.afgerond_door ?? '') === DOOR_APP) {
        // De app vinkte ze af, maar er staat weer iets open.
        actie = { soort: 'werk_bij', heropen: true, reden: 'Er staat weer iets open.' }
      } else {
        // Iemand vinkte ze zelf af (zo laten) of ze loopt nog: enkel de tekst bijwerken als er iets veranderde.
        actie = zelfde ? { soort: 'niets' } : { soort: 'werk_bij' }
      }
    }
    plannen.push({ ref, soort: r.soort, datum: r.datum, persoonId: r.persoonId, bestaand: b, stand, nieuw, actie })
  }
  return plannen
}
