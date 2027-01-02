import 'server-only'
import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { listPipelines } from './pipelines'
import { leadVanVast } from './afscherming'

/**
 * Wie aan één bedrijf vastzit, ziet in de verkoop enkel leads en afspraken van
 * dat bedrijf. Voor alle anderen (vast = null) wordt er niets extra gelezen.
 */

export type VasteVerkoop = { vast: string | null; pipelineId: string | null }

/** Het vaste bedrijf van deze gebruiker en de pipeline die daarbij hoort. */
export async function vasteVerkoop(userId: string): Promise<VasteVerkoop> {
  const vast = await vastVoor(userId)
  if (!vast) return { vast: null, pipelineId: null }
  return { vast, pipelineId: (await listPipelines()).find((p) => p.key === vast)?.id ?? null }
}

/** Een afspraak zonder pipeline is van niemand zeker: die ziet hij niet. */
export const magAfspraak = (v: VasteVerkoop, pipelineId: string | null | undefined): boolean =>
  !v.vast || (!!v.pipelineId && pipelineId === v.pipelineId)

/** Mag deze gebruiker deze (al gelezen) lead zien? */
export async function magLeadRij(userId: string, lead: { pipeline_id?: string | null; merken?: string[] | null }): Promise<boolean> {
  const vast = await vastVoor(userId)
  return !vast || leadVanVast(vast, lead, await listPipelines())
}

/** Hetzelfde op id. Een lead die niet bestaat: ja, dat zegt de route zelf. Lukt het lezen niet: nee. */
export async function magLeadZien(userId: string, leadId: string): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast) return true
  const { data, error } = await createAdminSupabaseClient().from('sales_leads').select('pipeline_id, merken').eq('id', leadId).maybeSingle()
  if (error) return false
  return !data || leadVanVast(vast, data as { pipeline_id: string | null; merken: string[] | null }, await listPipelines())
}

/**
 * De oude belpipeline (lijst, import, claimen …) liep altijd over beide merken door
 * elkaar en heeft geen scherm meer: wie aan één bedrijf vastzit, komt er niet in.
 */
export async function oudeVerkoopFout(userId: string): Promise<NextResponse | null> {
  if (!(await vastVoor(userId))) return null
  return NextResponse.json({ error: 'De oude belpipeline is niet beschikbaar voor jouw bedrijf.' }, { status: 403 })
}
