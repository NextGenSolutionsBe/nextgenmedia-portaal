import 'server-only'
import type { SyncTaak } from '@/lib/clickup'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { dag, plusDagen, zoneNaarIso } from '@/lib/meetings/model'
import { agendaPersoonVan } from './personeel-koppeling'
import { shootAlsItem, TZ, type ShootRij } from './model'

/**
 * Wat tijd inneemt in de Agenda van de app (versie 3, 28 nov 2026: vroeger las
 * Calendar dit rechtstreeks uit ClickUp). Dezelfde regel als in ClickUp: een
 * item met een begin- én einduur blokkeert; een taak zonder uur niet.
 *
 * De persoon van een Google-agenda: eerst via het ClickUp-id dat aan de
 * koppeling hangt (de brug die al bestaat, `ag_personen.clickup_id`), anders
 * op naam. Niemand gevonden = niets extra bezet (geen fout). Lukt het lezen niet, dan wel een fout:
 * anders lijkt een bezet moment vrij.
 *
 * Het resultaat heeft de vorm van de oude ClickUp-taken, zodat Calendar, de
 * klantboeking en de conflictcontrole hetzelfde blijven rekenen.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

const kort = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[\s—–-]+/)[0] ?? ''

/** Een taak voor Calendar, met wat nodig is om te weten wie de titel mag zien. */
export type BezetTaak = SyncTaak & { ag: { id: string; lijst_id: string | null; clickup_lijst_id: string | null; prive: boolean; eigenaar_id: string | null } }

/** De agendapersoon achter een Google-agendakoppeling. */
export async function persoonVanKoppeling(admin: Admin, k: { clickup_assignee_id?: string | number | null; name?: string | null }): Promise<string | null> {
  if (k.clickup_assignee_id) {
    const { data, error } = await admin.from('ag_personen').select('id').eq('clickup_id', String(k.clickup_assignee_id)).maybeSingle()
    stopBijLeesfout({ error })
    if (data?.id) return data.id as string
  }
  const naam = kort(k.name)
  if (!naam) return null
  const { data, error } = await admin.from('ag_personen').select('id, naam').eq('actief', true)
  stopBijLeesfout({ error })
  const zelfde = ((data ?? []) as { id: string; naam: string }[]).filter((p) => kort(p.naam) === naam)
  return zelfde.length === 1 ? zelfde[0].id : null
}

/** Items van die persoon met een begin- en einduur in [van, tot), als "taken" voor Calendar. */
export async function agendaBezetVoor(admin: Admin, persoonId: string | null, vanMs: number, totMs: number): Promise<BezetTaak[]> {
  if (!persoonId) return []
  // Eén vraag met een join op de toewijzing, eerst op het venster gefilterd. Vroeger eerst alle
  // toegewezen ids (16 dec 2026): de databank geeft er hoogstens 1000 terug, en wie meer taken
  // had (Marco, Bram, Chiara) verloor zo zijn recentste afspraken als bezet.
  const uit: BezetTaak[] = []
  {
    const { data, error } = await admin.from('ag_items')
      .select('*, ag_toegewezen!inner(persoon_id)')
      .eq('ag_toegewezen.persoon_id', persoonId)
      .is('verwijderd_op', null).eq('heel_dag', false).neq('status', 'klaar')
      .not('start_op', 'is', null).not('eind_op', 'is', null)
      .lt('start_op', new Date(totMs).toISOString()).gt('eind_op', new Date(vanMs).toISOString())
      .limit(1000)
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as { id: string; titel: string; start_op: string; eind_op: string; clickup_id?: string | null; bron_ref?: string | null; lijst_id?: string | null; clickup_lijst_id?: string | null; prive?: boolean | null; eigenaar_id?: string | null }[]) {
      // Een verkoopafspraak staat al als afspraak in Calendar: haar kopie in de agenda telt niet nog eens.
      if (r.bron_ref?.startsWith('afspraak:')) continue
      const s = Date.parse(r.start_op), e = Date.parse(r.eind_op)
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue
      // Items uit de oude ClickUp-import houden hun ClickUp-id als sleutel: zo blijven de
      // koppelingen met meetings en Google-afspraken van vroeger (geen dubbels) kloppen.
      uit.push({ id: r.clickup_id || r.id, naam: r.titel, assigneeIds: [], startMs: s, dueMs: e, url: `/admin/agenda?item=${r.id}`, lijstNaam: 'Agenda', startHeeftUur: true, dueHeeftUur: true,
        ag: { id: r.id, lijst_id: r.lijst_id ?? null, clickup_lijst_id: r.clickup_lijst_id ?? null, prive: !!r.prive, eigenaar_id: r.eigenaar_id ?? null } })
    }
  }
  return uit
}

/**
 * Wanneer deze persoon weg is: op een shoot (op haar uren, zonder uur de hele dag) of met goedgekeurd verlof of ziekte
 * (de hele dag). Zelfde regel als bij de aanvragen uit de bellijst. Lukt het lezen niet, dan een fout: anders lijkt een bezet
 * moment vrij.
 */
export async function wegVoor(admin: Admin, persoonId: string, email: string | null | undefined, vanMs: number, totMs: number): Promise<{ start: number; end: number }[]> {
  const van = dag(new Date(vanMs).toISOString(), TZ), tot = dag(new Date(totMs).toISOString(), TZ)
  const begin = (d: string) => Date.parse(zoneNaarIso(d, '00:00'))
  const personen = (rijOfFout<{ id: string; user_id: string | null; clickup_id?: number | string | null; email: string | null }[] | null>(await admin.from('ag_personen').select('id, user_id, clickup_id, email').limit(1000))) ?? []
  const p = personen.find((x) => x.id === persoonId)
  const dossier = [p?.user_id ? `auth_user_id.eq.${p.user_id}` : null, p?.clickup_id ? `clickup_user_id.eq.${p.clickup_id}` : null].filter(Boolean).join(',')
  const [shoots, dossiers] = await Promise.all([
    admin.from('shoot_briefings').select('id, client_id, titel, shoot_date, start_time, end_time, location, locaties, programma, status, betrokkenen, created_by, updated_at, wie_gekozen_op')
      .gte('shoot_date', van).lte('shoot_date', tot).neq('status', 'geannuleerd').limit(500),
    dossier ? admin.from('personeel').select('id, auth_user_id, clickup_user_id').or(dossier) : Promise.resolve({ data: [] }),
  ])
  stopBijLeesfout(shoots, dossiers)
  const perEmail = new Map([email, p?.email].filter((e): e is string => !!e?.trim()).map((e) => [e.trim().toLowerCase(), persoonId]))
  const perGebruiker = new Map(p?.user_id ? [[p.user_id, persoonId]] : [])
  const uit: { start: number; end: number }[] = []
  for (const r of (shoots.data ?? []) as ShootRij[]) {
    const s = shootAlsItem(r, '', perEmail, perGebruiker)
    if (!s.toegewezen.includes(persoonId)) continue
    uit.push(s.start_op && s.eind_op ? { start: Date.parse(s.start_op), end: Date.parse(s.eind_op) } : { start: begin(r.shoot_date), end: begin(plusDagen(r.shoot_date, 1)) })
  }
  // Zelfde regel als de teamagenda: staat het ClickUp-nummer van een collega op een dossier met een eigen login, dan telt de login.
  const ids = ((dossiers.data ?? []) as { id: string; auth_user_id: string | null; clickup_user_id: number | string | null }[]).filter((x) => agendaPersoonVan(x, personen)?.id === persoonId).map((x) => x.id)
  if (!ids.length) return uit
  const verlof = await admin.from('personeel_afwezigheid').select('van, tot').in('personeel_id', ids).eq('status', 'goedgekeurd').lte('van', tot).gte('tot', van)
  stopBijLeesfout(verlof)
  for (const v of (verlof.data ?? []) as { van: string; tot: string }[]) uit.push({ start: begin(v.van), end: begin(plusDagen(v.tot, 1)) })
  return uit
}
