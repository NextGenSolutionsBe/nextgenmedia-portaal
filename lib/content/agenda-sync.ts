/**
 * Contentkalender → Agenda (30 nov 2026). Vervangt de oude koppeling met ClickUp.
 *
 * Elk contentitem van een klant (social_content_items, vanaf vandaag) wordt een
 * taak in Agenda → klant → de lijst "… CONTENTKALENDER" van die klant, voor de
 * planningspersoon (Instellingen → Bedrijfsgegevens → Namen in de app, standaard
 * Chiara). Zo staat het vanzelf in haar dagplanning.
 *
 * Regels (pure functies, getest in tests/content-agenda-sync.test.ts):
 * - De lijst moet al bestaan. Geen lijst = een duidelijke fout, de app maakt nooit
 *   zelf een map of lijst aan.
 * - Eén taak per contentitem (bron_ref `content:<id>`). Een taak die de oude
 *   ClickUp-koppeling al maakte (zelfde ClickUp-nummer) wordt overgenomen, niet
 *   dubbel gemaakt.
 * - Enkel bijwerken als het contentitem zelf veranderde (`content_sync` in
 *   velden): wie de taak in de agenda verschuift, wordt niet teruggezet tot de
 *   content opnieuw verandert.
 * - Gepubliceerd = taak afgevinkt. Nooit iets terug openzetten, nooit iets
 *   verwijderen (ook niet als het contentitem weg is).
 */

export const GEEN_CONTENTKALENDER = 'Synchronisatie niet mogelijk: er bestaat nog geen contentkalendermapje voor deze klant binnen de agenda.'

export const isContentkalenderNaam = (naam: string | null | undefined) => /content\s*-?\s*kalender/i.test(String(naam ?? ''))

export const contentRef = (itemId: string) => `content:${itemId}`

export type ContentVoorAgenda = { id: string; titel: string; dag: string; gepubliceerd: boolean; clickup_task_id: string | null }
export type AgendaTaakStand = {
  id: string; bron_ref: string | null; clickup_id: string | null; status: string
  start_op: string | null; eind_op: string | null; velden: Record<string, unknown> | null
}

/** Wat er voor de sync telt; verandert één van deze, dan wordt de taak bijgewerkt. */
export const contentHash = (c: Pick<ContentVoorAgenda, 'titel' | 'dag' | 'gepubliceerd'>) => `${c.titel}|${c.dag}|${c.gepubliceerd ? 1 : 0}`

export type SyncStap =
  | { soort: 'nieuw'; item: ContentVoorAgenda; hash: string }
  | { soort: 'bijwerken'; item: ContentVoorAgenda; taak: AgendaTaakStand; hash: string; overnemen: boolean; afvinken: boolean }
  | { soort: 'ongewijzigd'; item: ContentVoorAgenda; taak: AgendaTaakStand; overnemen: boolean }

/** Per contentitem: een nieuwe taak, bijwerken, of niets. Eén taak hoort nooit bij twee items. */
export function planContentSync(items: ContentVoorAgenda[], taken: AgendaTaakStand[], vandaag: string): SyncStap[] {
  const opRef = new Map(taken.filter((t) => t.bron_ref).map((t) => [t.bron_ref!, t]))
  const opClickup = new Map(taken.filter((t) => t.clickup_id).map((t) => [t.clickup_id!, t]))
  const bezet = new Set<string>()
  const uit: SyncStap[] = []
  for (const item of [...items].sort((a, b) => a.dag.localeCompare(b.dag) || a.id.localeCompare(b.id))) {
    if (item.dag < vandaag) continue
    let taak = opRef.get(contentRef(item.id)) ?? null
    let overnemen = false
    if (!taak && item.clickup_task_id) {
      const t = opClickup.get(item.clickup_task_id)
      // Enkel overnemen als die taak nog bij geen ander contentitem hoort.
      if (t && (!t.bron_ref || t.bron_ref === contentRef(item.id))) { taak = t; overnemen = !t.bron_ref }
    }
    if (taak && bezet.has(taak.id)) taak = null
    const hash = contentHash(item)
    if (!taak) { uit.push({ soort: 'nieuw', item, hash }); continue }
    bezet.add(taak.id)
    const vorige = typeof taak.velden?.content_sync === 'string' ? taak.velden.content_sync : null
    if (vorige === hash) { uit.push({ soort: 'ongewijzigd', item, taak, overnemen }); continue }
    uit.push({ soort: 'bijwerken', item, taak, hash, overnemen, afvinken: item.gepubliceerd && taak.status !== 'klaar' })
  }
  return uit
}

/** De lijst van de klant: in een map van die klant (of een submap) een lijst met "contentkalender" in de naam. */
export function kiesContentLijst(
  mappen: { id: string; parent_id: string | null; naam: string }[],
  lijsten: { id: string; map_id: string | null; naam: string; volgorde?: number | null }[],
): { id: string; naam: string } | null {
  const mapIds = new Set(mappen.map((m) => m.id))
  const inMap = lijsten.filter((l) => l.map_id && mapIds.has(l.map_id)).sort((a, b) => (a.volgorde ?? 0) - (b.volgorde ?? 0))
  const opNaam = inMap.find((l) => isContentkalenderNaam(l.naam))
  if (opNaam) return { id: opNaam.id, naam: opNaam.naam }
  // Een submap "Contentkalender": de eerste lijst daarin.
  const sub = mappen.find((m) => m.parent_id && isContentkalenderNaam(m.naam))
  const inSub = sub ? inMap.find((l) => l.map_id === sub.id) : null
  return inSub ? { id: inSub.id, naam: `${sub!.naam} / ${inSub.naam}` } : null
}
