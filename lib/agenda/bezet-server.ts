import 'server-only'
import type { SyncTaak } from '@/lib/clickup'
import { stopBijLeesfout } from '@/lib/leesfout'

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
