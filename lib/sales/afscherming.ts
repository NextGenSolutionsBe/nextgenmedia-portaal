/**
 * Regels voor de verkoop van wie aan één bedrijf vastzit (geen databank, dus te
 * testen). Zonder vast bedrijf (beheerders en wie bij beide hoort) mag alles.
 */

type Merk = { id: string; key: string }
type LeadRij = { pipeline_id?: string | null; merken?: string[] | null }

/**
 * Hoort deze lead bij het vaste bedrijf? De aangeduide merken gaan voor; zonder
 * merken telt de pipeline waar de lead vandaan komt.
 */
export function leadVanVast(vast: string | null | undefined, lead: LeadRij, pipelines: Merk[]): boolean {
  if (!vast) return true
  const merken = lead.merken ?? []
  if (merken.length) return merken.includes(vast)
  return !!lead.pipeline_id && pipelines.find((p) => p.id === lead.pipeline_id)?.key === vast
}

/** Dezelfde regel als filter voor PostgREST (.or), zodat hij vóór de limiet telt. */
export function leadFilterVast(vast: string, pipelineId: string | null): string {
  const eigen = `merken.cs.{${vast}}`
  return pipelineId ? `${eigen},and(pipeline_id.eq.${pipelineId},merken.is.null),and(pipeline_id.eq.${pipelineId},merken.eq.{})` : eigen
}

type Afspraak = { id: string; starts_at: string; ends_at: string; status: string; calendar_id: string | null; pipeline_id: string | null; deal_value_cents: number | null; commission_pct: number | null }

/**
 * De afspraken zoals de kalender ze naar het scherm stuurt. Een afspraak van het
 * andere bedrijf blijft als bezet blok staan, zonder te zeggen met wie of waarover.
 * Dealwaarde en commissie zien enkel beheerders.
 */
export function afsprakenVoorScherm<T extends Afspraak>(lijst: T[], o: { vast: string | null; pipelineId: string | null; beheerder: boolean }): T[] {
  return lijst.map((a) => {
    if (o.vast && (!o.pipelineId || a.pipeline_id !== o.pipelineId)) {
      const leeg = Object.fromEntries(Object.keys(a).map((k) => [k, null]))
      return { ...leeg, afgeschermd: true, id: a.id, starts_at: a.starts_at, ends_at: a.ends_at, status: a.status, calendar_id: a.calendar_id } as unknown as T
    }
    return o.beheerder ? a : { ...a, deal_value_cents: null, commission_pct: null }
  })
}
