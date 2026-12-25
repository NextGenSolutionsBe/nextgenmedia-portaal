import 'server-only'
// Kosten per categorie laden (server). Puur rekenwerk in ./model.ts.
// Enkel lezen: deze module wijzigt nooit een kost, aankoop of factuur.

import { directeKostenPerJaar } from '@/lib/facturen/kosten-data'
import { BOEKHOUDING_ADAPTERS } from './clearfacts'
import {
  samenstellen, uitAankopen, uitKostenposten,
  type Aankoopfactuur, type AankoopRij, type KoppelingStatus, type KostPost,
} from './model'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/** Kosten bij facturen (Facturen → Kosten en winst), per jaar van de periode; hoogstens 6 jaar. */
async function factuurKosten(admin: Admin, van: string, tot: string): Promise<Aankoopfactuur[]> {
  const jaren: number[] = []
  for (let y = Number(van.slice(0, 4)); y <= Number(tot.slice(0, 4)) && jaren.length < 6; y++) jaren.push(y)
  const perJaar = await Promise.all(jaren.map((y) => directeKostenPerJaar(admin as never, y).catch(() => null)))
  const uit: Aankoopfactuur[] = []
  for (const dk of perJaar) {
    if (!dk) continue
    for (const f of dk.facturen) {
      if (f.berekend.geannuleerd) continue
      const maand = f.kop.invoice_month ?? ''
      if (!/^\d{4}-\d{2}$/.test(maand)) continue
      // Enkel de maanden van de periode; begint die midden in een maand, dan telt de kost vanaf de eerste dag van de periode.
      if (maand < van.slice(0, 7) || maand > tot.slice(0, 7)) continue
      const datum = `${maand}-01` < van ? van : `${maand}-01`
      if (datum > tot) continue
      f.kosten.forEach((k, i) => {
        if (k.status !== 'actief' || k.kostprijs_excl === null) return
        const bedrag = Number(k.kostprijs_excl) || 0
        if (!bedrag) return
        uit.push({
          id: `factuurkost:${f.kop.ref.invoice_id ?? f.kop.ref.recurring_id ?? 'x'}:${f.kop.ref.maand ?? maand}:${i}`, bron: 'factuurkosten', datum,
          leverancier: k.leverancier ?? null, omschrijving: k.omschrijving || f.kop.omschrijving || null,
          bedrag_excl: Math.round(bedrag * 100) / 100, bedrag_incl: null, categorie: k.categorie ?? null,
        })
      })
    }
  }
  return uit
}

export type KostenOverzicht = {
  regels: Aankoopfactuur[]
  /** Kosten uit de app die niet meetellen omdat de boekhouding gekoppeld is. */
  nietMeegeteld: number
  koppelingen: KoppelingStatus[]
  gekoppeld: boolean
  /** Bronnen die niet geladen konden worden (de rest staat er wel). */
  waarschuwingen: string[]
}

export async function laadKosten(admin: Admin, van: string, tot: string): Promise<KostenOverzicht> {
  const waarschuwingen: string[] = []
  const koppelingen = BOEKHOUDING_ADAPTERS.map((a) => a.status())
  const actief = BOEKHOUDING_ADAPTERS.filter((a) => a.status().gekoppeld)
  const leesAankopen = async (): Promise<AankoopRij[]> => {
    const kol = 'id, title, amount_excl, vat_pct, supplier, category, entry_date, status, cost_entry_id, deleted_at'
    const a = await admin.from('purchases').select(`${kol}, bedrijf`).gte('entry_date', van).lte('entry_date', tot).limit(5000)
    if (!a.error) return (a.data ?? []) as AankoopRij[]
    const b = await admin.from('purchases').select(kol).gte('entry_date', van).lte('entry_date', tot).limit(5000)
    if (b.error) { waarschuwingen.push('Aankopen konden niet geladen worden.'); return [] }
    return (b.data ?? []) as AankoopRij[]
  }
  const leesKosten = async (): Promise<KostPost[]> => {
    const a = await admin.from('cost_entries').select('*').limit(10000)
    if (a.error) { waarschuwingen.push('Kosten konden niet geladen worden.'); return [] }
    return (a.data ?? []) as KostPost[]
  }
  const [posten, aankopen, bijFacturen, boekhouding] = await Promise.all([
    leesKosten(),
    leesAankopen(),
    factuurKosten(admin, van, tot).catch(() => { waarschuwingen.push('Kosten bij facturen konden niet geladen worden.'); return [] as Aankoopfactuur[] }),
    Promise.all(actief.map((a) => a.haalKosten({ van, tot }).catch(() => { waarschuwingen.push(`${a.naam} gaf een fout.`); return [] as Aankoopfactuur[] }))).then((l) => l.flat()),
  ])
  const app = [...uitKostenposten(posten, van, tot), ...uitAankopen(aankopen, van, tot), ...bijFacturen]
  const { regels, nietMeegeteld } = samenstellen({ boekhouding, app, gekoppeld: actief.length > 0 })
  return { regels, nietMeegeteld, koppelingen, gekoppeld: actief.length > 0, waarschuwingen }
}
