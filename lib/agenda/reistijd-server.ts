import 'server-only'
import { waitUntil } from '@vercel/functions'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { zoekAdressen, routeTijd } from '@/lib/facturen/afstand-server'
import { KANTOOR_PUNT, adresPast, adresVarianten, heeftRit, reisMinuten, reisSleutel } from './reistijd'
import type { Item } from './model'

type Admin = ReturnType<typeof createAdminSupabaseClient>

// Reistijd vanaf Corda Campus (6 dec 2026), onthouden per adres in ag_reistijden, zodat
// de agenda nooit wacht op de routeplanner: wat nog niet berekend is, rekenen we na het
// antwoord uit (waitUntil) en het scherm vraagt de week een paar seconden later opnieuw.
// Naar buiten gaat enkel het adres (Photon en OSRM, OpenStreetMap), nooit wie of waarom.

const MAX_PER_KEER = 6
const OPNIEUW_NA_FOUT_MS = 24 * 3_600_000
const bezig = new Set<string>()

type Rij = { sleutel: string; minuten: number | null; fout: string | null; berekend_op: string }

/** Eén adres uitrekenen en bewaren (ook als het niet lukt, zodat we niet blijven vragen). */
async function reken(admin: Admin, sleutel: string, adres: string): Promise<void> {
  if (bezig.has(sleutel)) return
  bezig.add(sleutel)
  try {
    let rij: Record<string, unknown>
    try {
      // Enkel een adres dat echt bij de vraag past (geen gok op een ander kantoor of een straat met een gelijkaardige naam).
      let p: Awaited<ReturnType<typeof zoekAdressen>>[number] | null = null
      for (const v of adresVarianten(adres)) {
        p = (await zoekAdressen(v).catch(() => [])).find((x) => adresPast(v, x.adres)) ?? null
        if (p) break
      }
      if (!p) rij = { minuten: null, km: null, gevonden: null, fout: 'Adres niet (zeker) gevonden' }
      else {
        const r = await routeTijd(KANTOOR_PUNT, p)
        rij = { minuten: reisMinuten(r.sec), km: r.km, gevonden: p.adres.slice(0, 300), fout: null }
      }
    } catch (e) {
      rij = { minuten: null, km: null, gevonden: null, fout: (e instanceof Error ? e.message : 'Routeplanner antwoordt niet').slice(0, 200) }
    }
    await admin.from('ag_reistijden').upsert({ sleutel, adres: adres.slice(0, 300), ...rij, berekend_op: new Date().toISOString() }, { onConflict: 'sleutel' })
  } finally { bezig.delete(sleutel) }
}

/**
 * Zet op elke meeting op locatie (buiten het kantoor) de reistijd in minuten, één richting.
 * Wat nog ontbreekt wordt na het antwoord berekend; `volgt` = vraag het straks opnieuw.
 * Lukt de tabel niet (vóór de migratie), dan blijft alles zoals het was.
 */
export async function metReistijd(admin: Admin, items: Item[]): Promise<{ items: Item[]; volgt: boolean }> {
  const ritten = items.filter(heeftRit)
  if (!ritten.length) return { items, volgt: false }
  const adresVan = new Map<string, string>()
  for (const i of ritten) adresVan.set(reisSleutel(i.locatie!), i.locatie!.trim())
  const sleutels = [...adresVan.keys()]
  const { data, error } = await admin.from('ag_reistijden').select('sleutel, minuten, fout, berekend_op').in('sleutel', sleutels)
  if (error) return { items, volgt: false }
  const gekend = new Map(((data ?? []) as Rij[]).map((r) => [r.sleutel, r]))
  const nu = Date.now()
  const teDoen = sleutels.filter((s) => {
    const r = gekend.get(s)
    return !r || (r.minuten === null && nu - Date.parse(r.berekend_op) > OPNIEUW_NA_FOUT_MS)
  }).filter((s) => !bezig.has(s)).slice(0, MAX_PER_KEER)
  if (teDoen.length) {
    waitUntil(Promise.all(teDoen.map((s) => reken(admin, s, adresVan.get(s)!).catch(() => undefined))).then(() => undefined))
  }
  const uit = items.map((i) => {
    if (!heeftRit(i)) return i
    const m = gekend.get(reisSleutel(i.locatie!))?.minuten
    return typeof m === 'number' && m > 0 ? { ...i, reistijd: m } : i
  })
  // Enkel opnieuw vragen voor wat nu nog berekend wordt en er nog nooit was.
  return { items: uit, volgt: teDoen.some((s) => !gekend.has(s)) }
}
