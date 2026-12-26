import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { zoekAdressen, routeTijd, type AdresVoorstel } from '@/lib/facturen/afstand-server'
import {
  KANTOOR_PUNT, GESCHAT_MIN, NIET_GEVONDEN, adresPast, adresVarianten, registerVarianten, isBuitenland,
  heeftRit, isRijAdres, reisAdresVan, reisMinuten, reisSleutel, opnieuwNaMs,
} from './reistijd'
import type { Item } from './model'

type Admin = ReturnType<typeof createAdminSupabaseClient>

// Reistijd vanaf Corda Campus (6 dec 2026, herwerkt dezelfde dag), onthouden per adres in
// ag_reistijden, zodat de agenda nooit wacht op een kaart: het scherm krijgt wat al gekend is
// en vraagt de rest apart (actie reistijd.bereken), daarna ververst het de week.
// Drie bronnen na elkaar: het adressenregister van Vlaanderen, Photon en Nominatim (beide
// OpenStreetMap). Een fout van een kaart is niet hetzelfde als "bestaat niet": dan proberen we
// het na 10 minuten opnieuw. Naar buiten gaat enkel het adres, nooit wie of waarom.

const UA = 'agenda-reistijd/1.0'
const pauze = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function haalJson(url: string, ms = 7000): Promise<unknown> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'nl' }, signal: ctl.signal, cache: 'no-store' })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.json()
  } finally { clearTimeout(t) }
}

const geldig = (p: AdresVoorstel) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) > 1 && !!p.adres

/** Het adressenregister van Vlaanderen (officieel, gratis, zonder sleutel): huisnummers in Vlaanderen en gemeenten. */
async function viaVlaanderen(q: string): Promise<AdresVoorstel[]> {
  type R = { FormattedAddress?: string; Municipality?: string | null; Location?: { Lat_WGS84?: number; Lon_WGS84?: number } }
  const j = await haalJson(`https://geo.api.vlaanderen.be/geolocation/v4/Location?q=${encodeURIComponent(q)}&c=3`) as { LocationResult?: R[] }
  return (j.LocationResult ?? []).map((r) => ({ adres: r.FormattedAddress ?? '', kort: r.Municipality ?? '', lat: Number(r.Location?.Lat_WGS84), lon: Number(r.Location?.Lon_WGS84) })).filter(geldig)
}

/** Photon: één keer opnieuw bij een fout (de publieke server weigert soms even). */
async function viaPhoton(q: string): Promise<AdresVoorstel[]> {
  try { return await zoekAdressen(q) } catch { await pauze(600); return zoekAdressen(q) }
}

/** Nominatim: hoogstens één vraag per seconde, zoals de gebruiksregels vragen. */
let laatsteNominatim = 0
async function viaNominatim(q: string): Promise<AdresVoorstel[]> {
  const wacht = laatsteNominatim + 1100 - Date.now()
  if (wacht > 0) await pauze(wacht)
  laatsteNominatim = Date.now()
  type R = { display_name?: string; name?: string; lat?: string; lon?: string }
  const j = await haalJson(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=5&countrycodes=be,nl,lu,fr,de`) as R[]
  return (Array.isArray(j) ? j : []).map((r) => ({ adres: r.display_name ?? '', kort: r.name ?? '', lat: Number(r.lat), lon: Number(r.lon) })).filter(geldig)
}

/**
 * Het punt op de kaart voor een adres. `zeker` = een algemene kaart (Photon of Nominatim)
 * antwoordde echt, dus "niet gevonden" is geen storing.
 */
export async function zoekPunt(adres: string): Promise<{ punt: AdresVoorstel | null; zeker: boolean }> {
  const varianten = adresVarianten(adres)
  let zeker = false
  const probeer = async (bron: (q: string) => Promise<AdresVoorstel[]>, v: string, algemeen: boolean) => {
    try {
      const l = await bron(v)
      if (algemeen) zeker = true
      return l.find((x) => adresPast(v, x.adres)) ?? null
    } catch { return null }
  }
  if (!isBuitenland(adres)) {
    for (const v of [...varianten, ...registerVarianten(adres)]) { const p = await probeer(viaVlaanderen, v, false); if (p) return { punt: p, zeker: true } }
  }
  for (const v of varianten) { const p = await probeer(viaPhoton, v, true); if (p) return { punt: p, zeker: true } }
  for (const v of varianten) { const p = await probeer(viaNominatim, v, true); if (p) return { punt: p, zeker: true } }
  return { punt: null, zeker }
}

const bezig = new Map<string, Promise<void>>()

/** Eén adres uitrekenen en bewaren, ook als het niet lukt (met waarom), zodat we niet blijven vragen. */
function reken(admin: Admin, sleutel: string, adres: string): Promise<void> {
  const al = bezig.get(sleutel)
  if (al) return al
  const p = (async () => {
    let rij: Record<string, unknown>
    try {
      const { punt, zeker } = await zoekPunt(adres)
      if (!punt) rij = { minuten: null, km: null, gevonden: null, fout: zeker ? NIET_GEVONDEN : 'De kaart antwoordt niet' }
      else {
        const r = await routeTijd(KANTOOR_PUNT, punt)
        rij = { minuten: reisMinuten(r.sec), km: r.km, gevonden: punt.adres.slice(0, 300), fout: null }
      }
    } catch (e) {
      rij = { minuten: null, km: null, gevonden: null, fout: `Routeplanner: ${(e instanceof Error ? e.message : 'antwoordt niet').slice(0, 150)}` }
    }
    await admin.from('ag_reistijden').upsert({ sleutel, adres: adres.slice(0, 300), ...rij, berekend_op: new Date().toISOString() }, { onConflict: 'sleutel' })
  })().finally(() => bezig.delete(sleutel))
  bezig.set(sleutel, p)
  return p
}

type Rij = { sleutel: string; minuten: number | null; fout: string | null; berekend_op: string }

async function leesRijen(admin: Admin, sleutels: string[]): Promise<Map<string, Rij> | null> {
  if (!sleutels.length) return new Map()
  const { data, error } = await admin.from('ag_reistijden').select('sleutel, minuten, fout, berekend_op').in('sleutel', sleutels)
  if (error) return null
  return new Map(((data ?? []) as Rij[]).map((r) => [r.sleutel, r]))
}

const teDoen = (r: Rij | undefined, nu: number) => !r || (r.minuten === null && nu - Date.parse(r.berekend_op) > opnieuwNaMs(r.fout))

/** Het adres van een klant (klantfiche), als reserve wanneer de locatie zelf niet te vinden is ("Kantoor Coverco"). */
async function klantAdressen(admin: Admin, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const { data } = await admin.from('clients').select('id, adres_straat, adres_postcode, adres_gemeente').in('id', ids)
  const uit = new Map<string, string>()
  for (const c of (data ?? []) as { id: string; adres_straat: string | null; adres_postcode: string | null; adres_gemeente: string | null }[]) {
    const a = [c.adres_straat?.trim(), [c.adres_postcode?.trim(), c.adres_gemeente?.trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    if (c.adres_gemeente?.trim() && isRijAdres(a)) uit.set(c.id, a)
  }
  return uit
}

/**
 * Zet op alles met een uur en een adres buiten het kantoor de reistijd in minuten (één richting).
 * Gekend = de echte rijtijd; niet te vinden of de kaart antwoordde niet = een schatting
 * (GESCHAT_MIN, `reisGeschat`), zodat er altijd een zone staat. Nog nooit berekend = nog niets,
 * die adressen staan in `teBerekenen` en het scherm vraagt ze meteen apart.
 * Lukt de tabel niet (vóór de migratie), dan blijft alles zoals het was.
 */
export async function metReistijd(admin: Admin, items: Item[]): Promise<{ items: Item[]; teBerekenen: string[] }> {
  const ritten = items.filter(heeftRit)
  if (!ritten.length) return { items, teBerekenen: [] }
  const adresVan = new Map<string, string>()
  const zet = (a: string | null | undefined) => { if (a && isRijAdres(a)) adresVan.set(reisSleutel(a), a.trim()) }
  for (const i of ritten) { zet(reisAdresVan(i)); zet(i.reisTerugAdres) }
  const rijen = await leesRijen(admin, [...adresVan.keys()])
  if (!rijen) return { items, teBerekenen: [] }

  // Niet te vinden en er hangt een klant aan: dan het adres van de klant.
  const nietGevonden = (a: string | null | undefined) => !!a && rijen.get(reisSleutel(a))?.fout === NIET_GEVONDEN
  const klantIds = [...new Set(ritten.filter((i) => i.client_id && nietGevonden(reisAdresVan(i))).map((i) => i.client_id as string))]
  const klantAdres = await klantAdressen(admin, klantIds).catch(() => new Map<string, string>())
  const extra = [...klantAdres.values()].map((a) => reisSleutel(a)).filter((s) => !rijen.has(s))
  if (extra.length) {
    const meer = await leesRijen(admin, extra)
    for (const [s, r] of meer ?? []) rijen.set(s, r)
    for (const a of klantAdres.values()) adresVan.set(reisSleutel(a), a)
  }

  const nu = Date.now()
  const teBerekenen = [...adresVan.entries()].filter(([s]) => teDoen(rijen.get(s), nu)).map(([, a]) => a)
  /** Minuten voor een adres: gekend, of een schatting als het niet lukte; undefined = nog nooit berekend. */
  const minVoor = (a: string | null | undefined, klant: string | null): { min: number; geschat: boolean } | undefined => {
    if (!a || !isRijAdres(a)) return undefined
    const r = rijen.get(reisSleutel(a))
    if (!r) return undefined
    if (typeof r.minuten === 'number') return { min: r.minuten, geschat: false }
    const k = klant ? klantAdres.get(klant) : undefined
    const rk = k ? rijen.get(reisSleutel(k)) : undefined
    if (rk && typeof rk.minuten === 'number') return { min: rk.minuten, geschat: false }
    return { min: GESCHAT_MIN, geschat: true }
  }
  const uit = items.map((i) => {
    if (!heeftRit(i)) return i
    const heen = minVoor(reisAdresVan(i), i.client_id)
    const terug = i.reisTerugAdres ? minVoor(i.reisTerugAdres, null) : undefined
    if (!heen && !terug) return i
    const r: Item = { ...i }
    if (heen && heen.min > 0) r.reistijd = heen.min
    if (terug && terug.min > 0 && terug.min !== heen?.min) r.reistijdTerug = terug.min
    if (heen?.geschat || terug?.geschat) r.reisGeschat = true
    return r
  })
  return { items: uit, teBerekenen: teBerekenen.slice(0, 20) }
}

/**
 * De adressen uitrekenen die het scherm vraagt (na elkaar, binnen een tijdsbudget).
 * Enkel wat nog niet gekend is of opnieuw mag; geeft terug hoeveel er nu klaar zijn.
 */
export async function berekenReistijden(admin: Admin, adressen: string[], budgetMs = 25_000): Promise<{ klaar: number; over: number }> {
  const uniek = new Map<string, string>()
  for (const a of adressen) if (typeof a === 'string' && isRijAdres(a)) uniek.set(reisSleutel(a), a.trim().slice(0, 300))
  const rijen = await leesRijen(admin, [...uniek.keys()])
  if (!rijen) return { klaar: 0, over: 0 }
  const nu = Date.now()
  const lijst = [...uniek.entries()].filter(([s]) => teDoen(rijen.get(s), nu)).slice(0, 12)
  const start = Date.now()
  let klaar = 0
  for (const [s, a] of lijst) {
    if (Date.now() - start > budgetMs) break
    await reken(admin, s, a).catch(() => undefined)
    klaar++
  }
  return { klaar, over: lijst.length - klaar }
}
