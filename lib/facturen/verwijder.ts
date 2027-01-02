import 'server-only'
import { revalidatePath } from 'next/cache'
import { logAudit } from '@/lib/audit'
import { normalizeInvoiceStatus } from '@/lib/invoices'
import { alVertrokken } from './nummer-vertrokken'
import { nietTeLezen } from '@/lib/leesfout'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
type Actor = { userId: string; email?: string | null }

/** Het item staat er intussen anders voor dan op het scherm: eerst herladen. */
export class VerwijderFout extends Error { constructor(m: string, public status = 409) { super(m) } }

/**
 * `gezien` = de status die het scherm toonde. Staat het item intussen op gefactureerd, dan gaat het enkel weg vanuit een
 * scherm dat dat ook zei. Een tabblad van voor deze controle stuurt niets mee en laadt dan eerst opnieuw.
 */
export function moetGezien(gezien: unknown, status: string | null | undefined): void {
  if (normalizeInvoiceStatus(status) === 'verstuurd' && normalizeInvoiceStatus(String(gezien)) !== 'verstuurd') throw new VerwijderFout('Dit item staat intussen op gefactureerd. Herlaad de pagina.')
}

/**
 * Eén facturatie-item (invoice) definitief verwijderen uit de INTERNE planner.
 * Klant, contract, opdracht en WAM-termijn blijven bestaan (enkel losgekoppeld);
 * regels, historiek, kosten en bijlagen gaan mee (cascade). Er wordt nooit iets
 * in externe boekhoudsoftware verwijderd. Hing het item aan een maand van een
 * terugkerende reeks, dan wordt die maand als verwijderd gemarkeerd zodat ze
 * niet opnieuw opduikt.
 */
export async function verwijderFactuur(admin: Admin, id: string, actor: Actor, meta: { ip?: string | null; userAgent?: string | null } = {}, gezien?: unknown): Promise<{ losgemaakt: Record<string, number>; maand: { recurring_id: string; month: string } | null }> {
  const { data: inv, error: invFout } = await admin.from('invoices').select('*').eq('id', id).maybeSingle()
  nietTeLezen(invFout)
  if (!inv) throw new Error('Factuur niet gevonden')
  moetGezien(gezien, inv.status)
  // Haar artikelen staan op de factuur waar ze in zit: die zou ze houden, zonder de kosten en zonder weg terug.
  if (inv.gebundeld_in) throw new VerwijderFout('Deze factuur zit in een andere factuur. Zet ze daar eerst terug apart.')
  const gefactureerd = normalizeInvoiceStatus(inv.status) === 'verstuurd'
  // Zonder deze factuur blijven de samengevoegde facturen op geannuleerd staan, zonder spoor waarom.
  const { count: samengevoegd, error: sf } = await admin.from('invoices').select('id', { count: 'exact', head: true }).eq('gebundeld_in', id)
  if (sf) throw new Error('Nakijken of er andere facturen in deze factuur zitten, lukte niet. Er is niets verwijderd, probeer opnieuw.')
  if (samengevoegd) throw new Error('In deze factuur zitten andere facturen. Zet ze eerst terug apart (bij Te factureren).')
  // Een factuur die de klant al kreeg, verdwijnt niet omdat niemand ze markeerde.
  const vertrokken = (await alVertrokken(admin, [id]).catch(() => { throw new Error('Nakijken of deze factuur al vertrok, lukte niet. Er is niets verwijderd, probeer opnieuw.') })).get(id)
  if (vertrokken) throw new Error(`Deze factuur vertrok al als ${vertrokken}. Een factuur die de klant heeft, moet bewaard blijven en kan je niet verwijderen.`)
  let klant: string | null = null
  if (inv.client_id) {
    const { data: c } = await admin.from('clients').select('company_name').eq('id', inv.client_id).maybeSingle()
    klant = (c?.company_name as string | null) ?? null
  }
  const { data: maand, error: mf } = await admin.from('recurring_invoice_months').select('recurring_id, month').eq('invoice_id', id).maybeSingle()
  // Zonder dit antwoord zou de maand van de reeks daarna opnieuw opduiken.
  if (mf) throw new Error('Nakijken of deze factuur bij een maand van een reeks hoort, lukte niet. Er is niets verwijderd, probeer opnieuw.')
  // Eerst de maand van de reeks: lukt dat niet, dan blijft alles staan. Anders kwam ze daarna weer bij Te factureren.
  if (maand) {
    const { error: vf } = await admin.from('recurring_invoice_months').update({ verwijderd_op: new Date().toISOString(), verwijderd_door: actor.email ?? null, status: 'geannuleerd' }).eq('recurring_id', maand.recurring_id).eq('month', maand.month)
    if (vf && !/could not find|does not exist/i.test(vf.message)) throw new Error('De maand van de reeks verwijderen, lukte niet. Er is niets verwijderd, probeer opnieuw.')
  }
  const losgemaakt: Record<string, number> = {}
  const maakLos = async (tabel: string) => {
    try {
      const { data } = await admin.from(tabel).update({ invoice_id: null }).eq('invoice_id', id).select('id')
      if ((data ?? []).length) losgemaakt[tabel] = (data ?? []).length
    } catch { /* tabel of kolom kan ontbreken */ }
  }
  for (const tabel of ['contract_facturatie_opdrachten', 'opdrachten', 'vesting_wam_termijnen']) await maakLos(tabel)
  // Wat nog open stond, gaat enkel weg zolang het open staat: factureert een collega het net nu, dan blijft het.
  const weg = admin.from('invoices').delete().eq('id', id)
  const { data: verwijderd, error } = await (gefactureerd ? weg : weg.not('status', 'in', '(verstuurd,gefactureerd,betaald)')).select('id')
  if (error) throw new Error(error.message)
  if (!(verwijderd ?? []).length) throw new VerwijderFout('Dit item is intussen aangepast. Herlaad de pagina.')
  // Pas nu: bleef de factuur staan, dan weet een nieuwe poging nog bij welke maand ze hoort.
  await maakLos('recurring_invoice_months')
  await logAudit({
    action: 'invoice.deleted', entityType: 'invoice', entityId: id,
    summary: `Facturatie-item verwijderd: ${inv.extern_factuurnummer ? `${inv.extern_factuurnummer} · ` : ''}${klant ?? 'zonder klant'} · € ${Number(inv.amount_excl ?? 0).toFixed(2)} excl. (${String(inv.invoice_date).slice(0, 10)})`,
    actorUserId: actor.userId, actorEmail: actor.email ?? null, actorRole: 'staff',
    metadata: { klant, bedrag_excl: inv.amount_excl, status: inv.status, contract_id: inv.contract_id ?? null, losgemaakt, reeksmaand: maand ?? null },
    ip: meta.ip ?? null, userAgent: meta.userAgent ?? null,
  })
  try {
    revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner')
    if (inv.contract_id) revalidatePath(`/admin/contracts/${inv.contract_id}`)
    if (inv.client_id) revalidatePath(`/admin/clients/${inv.client_id}`)
  } catch { /* */ }
  return { losgemaakt, maand: (maand as { recurring_id: string; month: string } | null) ?? null }
}
