import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchMetLimiet } from '@/lib/fetch-met-limiet'
import { isKleur } from '@/lib/agenda/model'

/**
 * Klantkleuren uit ClickUp (30 nov 2026). ClickUp staat uit voor de rest van de
 * app (`CLICKUP_UIT`); dit is enkel een leesronde op vraag (body
 * `{ kleuren: 'proef' | 'toepassen' }` op /api/cron/agenda), nooit vanzelf.
 *
 * Per map (= klant) de kleur zoals ClickUp ze teruggeeft: een eigen kleur van de
 * map als ClickUp die meegeeft, anders de lijstkleur (`status.color` van een
 * lijst in die map). Toepassen zet exact die HEX op de map in de agenda
 * (`ag_mappen.kleur`) en, als de map aan een klant hangt, als klantkleur
 * (`ag_klant_kleuren`). Een map zonder kleur in ClickUp blijft zoals ze is.
 */

const V2 = 'https://api.clickup.com/api/v2'
type Raw = Record<string, unknown>

export type ClickupKleur = { clickup_id: string; naam: string; space: string; kleur: string | null; bron: 'map' | 'lijst' | null; velden: string[] }

function kleurVelden(o: Raw, pad = ''): { pad: string; waarde: string }[] {
  const uit: { pad: string; waarde: string }[] = []
  for (const [k, v] of Object.entries(o)) {
    if (k === 'statuses' || k === 'lists' || k === 'space' || k === 'assignee' || k === 'priority') continue
    if (typeof v === 'string' && /colou?r/i.test(k)) uit.push({ pad: pad + k, waarde: v })
    else if (v && typeof v === 'object' && !Array.isArray(v) && pad.split('.').length < 3) uit.push(...kleurVelden(v as Raw, `${pad}${k}.`))
  }
  return uit
}

const hex = (v: string | null | undefined): string | null => {
  const s = String(v ?? '').trim().toLowerCase()
  const kort = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s)
  const lang = kort ? `#${kort[1]}${kort[1]}${kort[2]}${kort[2]}${kort[3]}${kort[3]}` : s
  return isKleur(lang) && lang !== '#ffffff' ? lang : null
}

async function haal<T>(url: string, token: string): Promise<T> {
  const res = await fetchMetLimiet(url, { headers: { Authorization: token }, cache: 'no-store' }, 20_000)
  const tekst = await res.text()
  if (!res.ok) throw new Error(`ClickUp ${res.status} op ${new URL(url).pathname}`)
  await new Promise((r) => setTimeout(r, 400))
  return (tekst ? JSON.parse(tekst) : {}) as T
}

export async function leesClickupKleuren(admin: SupabaseClient, opties: { toepassen: boolean }): Promise<{ mappen: ClickupKleur[]; toegepast: number; klanten: number }> {
  const token = process.env.CLICKUP_API_KEY
  if (!token) throw new Error('Geen ClickUp-sleutel op de server.')
  const { teams } = await haal<{ teams: { id: string }[] }>(`${V2}/team`, token)
  const mappen: ClickupKleur[] = []
  for (const t of teams ?? []) {
    const { spaces } = await haal<{ spaces: Raw[] }>(`${V2}/team/${t.id}/space?archived=false`, token)
    for (const s of spaces ?? []) {
      const { folders } = await haal<{ folders: Raw[] }>(`${V2}/space/${s.id}/folder?archived=false`, token)
      for (const f of folders ?? []) {
        const velden = kleurVelden(f)
        const eigen = hex(velden.find((v) => /^(color|colour|avatar\.color)$/i.test(v.pad))?.waarde)
        const lijstKleuren = ((f.lists as Raw[] | undefined) ?? []).map((l) => hex((l.status as Raw | undefined)?.color as string | undefined)).filter(Boolean) as string[]
        // Meest voorkomende lijstkleur in de map (bij gelijkspel de eerste lijst).
        const telling = new Map<string, number>()
        for (const k of lijstKleuren) telling.set(k, (telling.get(k) ?? 0) + 1)
        const lijst = [...telling.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
        mappen.push({
          clickup_id: String(f.id), naam: String(f.name ?? ''), space: String(s.name ?? ''),
          kleur: eigen ?? lijst, bron: eigen ? 'map' : lijst ? 'lijst' : null,
          velden: velden.map((v) => `${v.pad}=${v.waarde}`).slice(0, 6),
        })
      }
    }
  }
  let toegepast = 0
  let klanten = 0
  if (opties.toepassen) {
    for (const m of mappen) {
      if (!m.kleur) continue
      const { data } = await admin.from('ag_mappen').update({ kleur: m.kleur }).eq('clickup_id', m.clickup_id).select('id, client_id')
      for (const r of (data ?? []) as { id: string; client_id: string | null }[]) {
        toegepast++
        if (r.client_id) {
          await admin.from('ag_klant_kleuren').upsert({ client_id: r.client_id, kleur: m.kleur }, { onConflict: 'client_id' })
          klanten++
        }
      }
    }
  }
  return { mappen, toegepast, klanten }
}
