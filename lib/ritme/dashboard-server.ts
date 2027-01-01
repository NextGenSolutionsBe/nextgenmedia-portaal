import 'server-only'
import { cache } from 'react'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { alleRijen } from '@/lib/alle-rijen'
import { laadMomenten } from '@/lib/facturatie/planner'
import { maandOverzicht, tabVan, teltNiet } from '@/lib/facturatie/planner-model'
import { leesDoelen } from '@/lib/financieel/fase7'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { pastBijFilter, type BedrijfFilter } from '@/lib/bedrijven/model'
import { bedrijfVanKaart } from '@/lib/opdrachten-kanban'
import { brusselNaarIso, dagBrussel } from '@/lib/personeel/tijd'
import { perWeek, weken } from './model'

const WEKEN = 26
export type DashTegel = { key: string; label: string; href: string; euro: boolean; nu: number; vorig: number; weken: { label: string; waarde: number }[] }
export type DashCijfers = { maand: { ym: string; gefactureerd: number; open: number; doel: number }; tegels: DashTegel[] }

/**
 * De cijfers bovenaan het Command Center (enkel zaakvoerders): de maand tegenover het doel, met exact dezelfde
 * berekening als de omzetmeter in Facturen (alle bedrijven), en vier tegels per week die de weergave volgen.
 * Enkel lezen. Lukt een lezing niet, dan een fout: nooit een € 0 die niet klopt.
 */
export const dashboardCijfers = cache(async (filter: BedrijfFilter): Promise<DashCijfers> => {
  const admin = createAdminSupabaseClient(), vandaag = dagBrussel(new Date()), ym = vandaag.slice(0, 7), w = weken(vandaag, WEKEN)
  const van = w[0].van, tot = w[w.length - 1].tot, vanTs = brusselNaarIso(van, '00:00')
  const maandEind = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10)
  const [{ momenten }, doelen, kaarten, contracten, meetings] = await Promise.all([
    laadMomenten(admin, van, maandEind > tot ? maandEind : tot, vandaag),
    leesOmTeWijzigen(admin, 'maanddoelen').then(leesDoelen),
    alleRijen<{ created_at: string; merk: string | null; bedrijf: string | null; diensten: string[] | null }>((a, b) => admin.from('opdrachten').select('id, created_at, merk, bedrijf, diensten').gte('created_at', vanTs).order('id').range(a, b)),
    alleRijen<{ signed_at: string; bedrijf: string | null }>((a, b) => admin.from('contracts').select('id, signed_at, bedrijf').gte('signed_at', vanTs).order('id').range(a, b)),
    alleRijen<{ starts_at: string; bedrijf: string | null }>((a, b) => admin.from('klant_meetings').select('id, starts_at, bedrijf').is('geannuleerd_op', null).neq('status', 'geannuleerd').gte('starts_at', vanTs).lte('starts_at', `${tot}T23:59:59Z`).order('id').range(a, b)),
  ])
  const dag = (ts: string) => dagBrussel(new Date(ts))
  const tegel = (key: string, label: string, href: string, rijen: { datum: string | null; waarde?: number }[], euro = false): DashTegel => {
    const per = perWeek(rijen, w), som = (l: number[]) => Math.round(l.reduce((s, n) => s + n, 0))
    return { key, label, href, euro, nu: som(per.slice(-4)), vorig: som(per.slice(-8, -4)), weken: w.map((x, i) => ({ label: x.label, waarde: per[i] })) }
  }
  const o = maandOverzicht(momenten, ym)
  return {
    maand: { ym, gefactureerd: o.gefactureerd, open: o.open, doel: doelen.totaal },
    tegels: [
      tegel('gefactureerd', 'Gefactureerd', '/admin/invoices', momenten.filter((m) => !teltNiet(m.status) && tabVan(m) === 'gefactureerd' && pastBijFilter(filter, m.bedrijf)).map((m) => ({ datum: m.datum, waarde: m.bedrag_excl })), true),
      tegel('contracten', 'Contracten getekend', '/admin/contracts', contracten.filter((c) => pastBijFilter(filter, c.bedrijf)).map((c) => ({ datum: dag(c.signed_at) }))),
      tegel('pipeline', 'Nieuw in de Pipeline', '/admin/opdrachten', kaarten.filter((k) => pastBijFilter(filter, bedrijfVanKaart(k))).map((k) => ({ datum: dag(k.created_at) }))),
      tegel('meetings', 'Meetings', '/admin/meetings', meetings.filter((m) => pastBijFilter(filter, m.bedrijf)).map((m) => ({ datum: dag(m.starts_at) }))),
    ],
  }
})
