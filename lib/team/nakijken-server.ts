import 'server-only'
import { controleVoor, type ControleAntwoord } from '@/lib/team/medewerkers-server'

/**
 * De eerste keren nakijken (werking versie 3, fase 4), per plek waar iets naar
 * de klant gaat. Elke route vraagt hier of het eerst ter controle moet; null =
 * de medewerker mag het zelf. Eén controle per stuk werk:
 *  - content voor de kalender: per klant en maand (Goedkeuring aanvragen of één post naar de klant);
 *  - oplevering bij Media: per versie (in de route van Opleveringen);
 *  - auditrapport bij Solutions: per deal (afronden);
 *  - oplevering bij Solutions: per workflow (de video naar de klant).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

const maandNl = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('nl-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' })

async function klantNaam(admin: Admin, clientId: string): Promise<string> {
  const { data } = await admin.from('clients').select('company_name').eq('id', clientId).maybeSingle()
  return (data as { company_name?: string } | null)?.company_name ?? 'Klant'
}

/** Content van één klant voor deze maanden: elke maand apart nagekeken. */
export async function contentMaandenControle(admin: Admin, userId: string, clientId: string, maanden: string[]): Promise<ControleAntwoord | null> {
  if (!maanden.length) return null
  const naam = await klantNaam(admin, clientId)
  for (const m of [...new Set(maanden)].sort()) {
    const c = await controleVoor(userId, { soort: 'media_content', ref: `content:${clientId}:${m}`, titel: `Contentkalender ${naam}, ${maandNl(m)}`, href: `/admin/services/social-media?client=${clientId}` })
    if (c) return c
  }
  return null
}

/** Eén post naar de klant: de controle van haar klant en maand. */
export async function contentControle(admin: Admin, userId: string, itemId: string): Promise<ControleAntwoord | null> {
  const { data } = await admin.from('social_content_items').select('client_id, planned_date').eq('id', itemId).maybeSingle()
  const r = data as { client_id: string | null; planned_date: string | null } | null
  if (!r?.client_id || !r.planned_date) return null
  return contentMaandenControle(admin, userId, r.client_id, [String(r.planned_date).slice(0, 7)])
}

/** Het auditrapport afronden (daarna gaat het naar de klant). */
export async function auditControle(admin: Admin, userId: string, dealId: unknown): Promise<ControleAntwoord | null> {
  if (typeof dealId !== 'string' || !/^[0-9a-f-]{36}$/i.test(dealId)) return null
  const { data } = await admin.from('ngs_deals').select('bedrijf').eq('id', dealId).maybeSingle()
  return controleVoor(userId, { soort: 'solutions_audit', ref: `audit:${dealId}`, titel: `Auditrapport ${(data as { bedrijf?: string } | null)?.bedrijf ?? ''}`.trim(), href: '/admin/nextgensolutions/levering?tab=audits' })
}

/** De video van een workflow naar de klant (de oplevering bij Solutions). */
export async function workflowControle(admin: Admin, userId: string, workflowId: unknown): Promise<ControleAntwoord | null> {
  if (typeof workflowId !== 'string' || !/^[0-9a-f-]{36}$/i.test(workflowId)) {
    // Zonder workflow weten we niet wat er vertrekt: wie nog nagekeken wordt, verstuurt dan niet.
    const nodig = await controleVoor(userId, { soort: 'solutions_oplevering', ref: 'workflow:onbekend', titel: 'Oplevering', href: null })
    return nodig ? { status: 409, body: { error: 'Open de video vanuit de workflow om ze te versturen.' } } : null
  }
  const { data } = await admin.from('ngs_workflows').select('naam, project_id').eq('id', workflowId).maybeSingle()
  const w = data as { naam?: string; project_id?: string | null } | null
  return controleVoor(userId, { soort: 'solutions_oplevering', ref: `workflow:${workflowId}`, titel: `Oplevering ${w?.naam ?? 'workflow'}`, href: w?.project_id ? `/admin/nextgensolutions/levering?project=${w.project_id}` : '/admin/nextgensolutions/levering' })
}
