// Kosten per categorie — PUUR (client-safe, getest in tests/boekhouding-kosten.test.ts).
//
// Vandaag komen de kosten uit de app zelf: Kosten (cost_entries), goedgekeurde
// Aankopen en de kosten die bij facturen gelogd zijn. Later komt de
// boekhouding erbij (Clearfacts of Kite) via een adapter (BoekhoudingAdapter):
// die levert aankoopfacturen in dezelfde vorm. Is een boekhouding gekoppeld,
// dan telt enkel die (zij heeft elke aankoopfactuur); wat in de app ingevoerd
// is, telt dan niet nog eens mee (dubbel tellen).

export type KostBron = 'boekhouding' | 'kosten' | 'aankopen' | 'factuurkosten'
export const BRON_LABEL: Record<KostBron, string> = {
  boekhouding: 'Boekhouding', kosten: 'Kosten', aankopen: 'Aankopen', factuurkosten: 'Kosten bij facturen',
}

/** Eén aankoopfactuur of kost, zoals elke bron (en elke adapter) ze aanlevert. */
export type Aankoopfactuur = {
  id: string
  bron: KostBron
  /** 'YYYY-MM-DD' */
  datum: string
  leverancier: string | null
  omschrijving: string | null
  /** Euro, excl. btw. */
  bedrag_excl: number
  /** Euro, incl. btw (onbekend = null). */
  bedrag_incl: number | null
  categorie: string | null
  bedrijf?: string | null
  /** Nummer of referentie in de bron. */
  referentie?: string | null
}

export type KoppelingStatus = { sleutel: string; naam: string; gekoppeld: boolean; melding: string }

/** Wat een boekhoudkoppeling moet kunnen. */
export interface BoekhoudingAdapter {
  sleutel: string
  naam: string
  /** Of de koppeling ingesteld is (enkel uit env, nooit een geheim in de code). */
  status(): KoppelingStatus
  /** Aankoopfacturen met datum in [van, tot]. Nog niet gekoppeld = []. */
  haalKosten(p: { van: string; tot: string }): Promise<Aankoopfactuur[]>
}

export const ZONDER_CATEGORIE = 'Zonder categorie'
const r2 = (n: number) => Math.round(n * 100) / 100
const isDag = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s)
const dag = (s: unknown): string | null => (isDag(s) ? s.slice(0, 10) : null)

/** Categorie netjes: "software " en "Software" zijn dezelfde. */
export function categorieVan(c: string | null | undefined): { sleutel: string; label: string } {
  const t = String(c ?? '').trim().replace(/\s+/g, ' ')
  if (!t) return { sleutel: ZONDER_CATEGORIE.toLowerCase(), label: ZONDER_CATEGORIE }
  return { sleutel: t.toLowerCase(), label: t.charAt(0).toUpperCase() + t.slice(1) }
}

// ── Kosten (cost_entries) ───────────────────────────────────────────────────
export type KostPost = {
  id: string; name: string | null; category: string | null; type: string | null
  cost_date: string | null; start_date: string | null; end_date: string | null
  billing_frequency: string | null; amount_excl: number | string | null; vat_pct: number | string | null
  bedrijf?: string | null
}
const FREQ_MAANDEN: Record<string, number> = { monthly: 1, quarterly: 3, 'semi-annual': 6, annual: 12 }
const maandenTussen = (van: string, tot: string): string[] => {
  const uit: string[] = []
  let y = Number(van.slice(0, 4)), m = Number(van.slice(5, 7))
  const ty = Number(tot.slice(0, 4)), tm = Number(tot.slice(5, 7))
  while (y < ty || (y === ty && m <= tm)) { uit.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++ } }
  return uit
}

/**
 * Kosten in de periode. Eenmalig op de kostdatum; een abonnement per maand
 * omgerekend (zoals Financiën → Kosten), in elke maand waarin het loopt.
 */
export function uitKostenposten(posten: KostPost[], van: string, tot: string): Aankoopfactuur[] {
  const uit: Aankoopfactuur[] = []
  for (const k of posten) {
    const bedrag = Number(k.amount_excl) || 0
    const btw = Number(k.vat_pct) || 0
    if (!bedrag) continue
    const basis = { bron: 'kosten' as const, leverancier: null, omschrijving: k.name ?? null, categorie: k.category ?? null, bedrijf: k.bedrijf ?? null }
    if (k.type === 'recurring') {
      const start = dag(k.start_date); if (!start) continue
      const eind = dag(k.end_date)
      const perMaand = bedrag / (FREQ_MAANDEN[k.billing_frequency ?? 'monthly'] ?? 1)
      for (const ym of maandenTussen(van, tot)) {
        if (ym < start.slice(0, 7) || (eind && ym > eind.slice(0, 7))) continue
        const datum = `${ym}-01` < van ? van : `${ym}-01`
        uit.push({ ...basis, id: `kost:${k.id}:${ym}`, datum, bedrag_excl: r2(perMaand), bedrag_incl: r2(perMaand * (1 + btw / 100)) })
      }
    } else {
      const d = dag(k.cost_date)
      if (!d || d < van || d > tot) continue
      uit.push({ ...basis, id: `kost:${k.id}`, datum: d, bedrag_excl: r2(bedrag), bedrag_incl: r2(bedrag * (1 + btw / 100)) })
    }
  }
  return uit
}

// ── Aankopen (purchases) ────────────────────────────────────────────────────
export type AankoopRij = {
  id: string; title: string | null; amount_excl: number | string | null; vat_pct: number | string | null
  supplier: string | null; category: string | null; entry_date: string | null; status: string | null
  cost_entry_id?: string | null; deleted_at?: string | null; bedrijf?: string | null
}
/** Goedgekeurde aankopen die nog geen kost werden (anders tellen ze al bij Kosten). */
export function uitAankopen(rijen: AankoopRij[], van: string, tot: string): Aankoopfactuur[] {
  const uit: Aankoopfactuur[] = []
  for (const a of rijen) {
    if (!['approved', 'approved_under_threshold'].includes(String(a.status ?? ''))) continue
    if (a.deleted_at || a.cost_entry_id) continue
    const d = dag(a.entry_date); if (!d || d < van || d > tot) continue
    const bedrag = Number(a.amount_excl) || 0; if (!bedrag) continue
    uit.push({
      id: `aankoop:${a.id}`, bron: 'aankopen', datum: d, leverancier: a.supplier ?? null, omschrijving: a.title ?? null,
      bedrag_excl: r2(bedrag), bedrag_incl: r2(bedrag * (1 + (Number(a.vat_pct) || 0) / 100)), categorie: a.category ?? null, bedrijf: a.bedrijf ?? null,
    })
  }
  return uit
}

// ── Samenstellen en groeperen ───────────────────────────────────────────────
/** Gekoppelde boekhouding = de bron; anders wat in de app staat. */
export function samenstellen(p: { boekhouding: Aankoopfactuur[]; app: Aankoopfactuur[]; gekoppeld: boolean }): { regels: Aankoopfactuur[]; nietMeegeteld: number } {
  if (!p.gekoppeld) return { regels: p.app, nietMeegeteld: 0 }
  return { regels: p.boekhouding, nietMeegeteld: r2(p.app.reduce((t, x) => t + x.bedrag_excl, 0)) }
}

/** Enkel één bedrijf ('geen' = nog geen bedrijf, leeg = alles). */
export const filterBedrijf = (regels: Aankoopfactuur[], bedrijf: string | null | undefined): Aankoopfactuur[] =>
  !bedrijf ? regels : regels.filter((x) => (bedrijf === 'geen' ? !x.bedrijf : x.bedrijf === bedrijf))

export type KostGroep = { sleutel: string; label: string; bedrag: number; aandeel: number; aantal: number }
function groepeerOp(regels: Aankoopfactuur[], sleutel: (x: Aankoopfactuur) => { sleutel: string; label: string }): KostGroep[] {
  const m = new Map<string, KostGroep>()
  for (const x of regels) {
    const k = sleutel(x)
    const g = m.get(k.sleutel) ?? { sleutel: k.sleutel, label: k.label, bedrag: 0, aandeel: 0, aantal: 0 }
    g.bedrag += x.bedrag_excl; g.aantal++
    m.set(k.sleutel, g)
  }
  const totaal = [...m.values()].reduce((t, g) => t + g.bedrag, 0)
  return [...m.values()].map((g) => ({ ...g, bedrag: r2(g.bedrag), aandeel: totaal ? Math.round((g.bedrag / totaal) * 1000) / 10 : 0 }))
    .sort((a, b) => b.bedrag - a.bedrag || a.label.localeCompare(b.label, 'nl'))
}
export const perCategorie = (regels: Aankoopfactuur[]): KostGroep[] => groepeerOp(regels, (x) => categorieVan(x.categorie))
export const perLeverancier = (regels: Aankoopfactuur[]): KostGroep[] => groepeerOp(regels, (x) => {
  const t = String(x.leverancier ?? '').trim()
  return t ? { sleutel: t.toLowerCase(), label: t } : { sleutel: '—', label: 'Zonder leverancier' }
})
export const perBron = (regels: Aankoopfactuur[]): KostGroep[] => groepeerOp(regels, (x) => ({ sleutel: x.bron, label: BRON_LABEL[x.bron] }))
export const totaalKosten = (regels: Aankoopfactuur[]): number => r2(regels.reduce((t, x) => t + x.bedrag_excl, 0))
