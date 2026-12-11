// Bij welke lijst hoort een meeting? (6 dec 2026) Enkel een voorstel om aan te klikken, nooit vanzelf:
// de lijsten in de map van de klant, of in een map waarvan de naam letterlijk in de titel staat
// ("Briefing shoot Metaalwerken Bartels" → de map Metaalwerken Bartels).

type MapKort = { id: string; parent_id: string | null; naam: string; client_id: string | null }
type LijstKort = { id: string; map_id: string | null; naam: string }

const plat = (s: string) => ` ${s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `

/** Een woord dat geen klant is (eigen bedrijven, algemene mappen) telt niet als treffer in de titel. */
const ALGEMEEN = new Set(['nextgenmedia', 'nextgensolutions', 'nextgen agency', 'nextgen', 'privé', 'prive', 'intern', 'klanten', 'algemeen', 'team', 'meetings', 'taken'])

export function lijstVoorstellen(
  boom: { mappen: MapKort[]; lijsten: LijstKort[] },
  ctx: { clientId?: string | null; titel?: string | null },
  max = 3,
): string[] {
  const onder = (mapId: string) => {
    const ids = new Set([mapId])
    for (let n = 0; n < 5; n++) for (const m of boom.mappen) if (m.parent_id && ids.has(m.parent_id)) ids.add(m.id)
    return ids
  }
  const gekozenMappen: string[] = []
  if (ctx.clientId) for (const m of boom.mappen) if (m.client_id === ctx.clientId && !gekozenMappen.includes(m.id)) gekozenMappen.push(m.id)
  const titel = plat(ctx.titel ?? '')
  if (titel.trim()) {
    // Langste naam eerst: "Metaalwerken Bartels" gaat voor "Bartels".
    const kandidaten = boom.mappen
      .filter((m) => { const n = m.naam.trim().toLowerCase(); return n.length >= 4 && !ALGEMEEN.has(n) })
      .sort((a, b) => b.naam.length - a.naam.length)
    for (const m of kandidaten) if (titel.includes(plat(m.naam)) && !gekozenMappen.includes(m.id)) gekozenMappen.push(m.id)
  }
  const uit: string[] = []
  for (const mapId of gekozenMappen) {
    const mappen = onder(mapId)
    // Gewone lijsten eerst, de contentkalender achteraan (daar horen posts, geen meetings).
    const lijsten = boom.lijsten.filter((l) => l.map_id && mappen.has(l.map_id))
      .sort((a, b) => Number(/contentkalender/i.test(a.naam)) - Number(/contentkalender/i.test(b.naam)) || Number(a.map_id !== mapId) - Number(b.map_id !== mapId))
    for (const l of lijsten) { if (!uit.includes(l.id)) uit.push(l.id); if (uit.length >= max) return uit }
  }
  return uit
}
