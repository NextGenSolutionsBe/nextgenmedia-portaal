// Verkoopfacturen naar Clearfacts (server-only, 21 dec 2026).
//
// Een factuur die per mail vertrekt en niet via Peppol (bv. een buitenlandse
// klant) gaat als pdf naar het verkoopadres van het Clearfacts-dossier
// (Instellingen → Facturatie → Clearfacts), zodat de boekhouding ze heeft. Een
// factuur via Peppol komt daar al vanzelf: van ons gaat er dan niets (sinds
// 21 dec 2026; vroeger stuurden we ook dan een kopie en stond ze er dubbel).
// Een gefactureerde factuur buiten de app stuur je met de hand (knop in Factuur maken).
//
// - Eén keer per factuurnummer: rij in `factuur_clearfacts` (uniek op nummer),
//   claimen vóór het versturen, vaste sleutel bij Resend.
// - Dezelfde pdf bij elke poging: bewaard in de privébucket `documenten` onder
//   verkoopfacturen/, en die wordt meegestuurd.
// - Stuurt Recommand zelf al een kopie naar dat adres (notificatieadres met
//   "uitgaand"), dan sturen wij niets.
// - Mislukt = de planner probeert het elk uur opnieuw, hoogstens 5 keer.
// Geen enkele factuur in de app wordt hier aangepast.

import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { sendEmail } from '@/lib/email'
import { valideerFacturatie } from '@/lib/instellingen/valideer'
import { STANDAARD_FACTURATIE } from '@/lib/instellingen/model'
import { isZelfdeItem } from '@/lib/facturen/nummer-vertrokken'
import { lijstOfFout, rijOfFout } from '@/lib/leesfout'
import { isGekoppeld, recommandMeldadressen } from '@/lib/facturen/peppol-server'

type Admin = ReturnType<typeof createAdminSupabaseClient>
const BUCKET = 'documenten'
const MAX_POGINGEN = 5

export type ClearfactsVerkoop = {
  id: string; nummer: string; item_id: string | null; kanaal: 'peppol' | 'pdf'; adres: string
  status: 'bezig' | 'verstuurd' | 'mislukt'; pogingen: number; fout: string | null
  verstuurd_door: string | null; verstuurd_op: string | null; created_at: string
}
const VELDEN = 'id, nummer, item_id, kanaal, adres, status, pogingen, fout, verstuurd_door, verstuurd_op, created_at'

/** Het verkoopadres uit de instellingen ('' = niet doorsturen). */
export async function clearfactsVerkoopAdres(admin: Admin): Promise<string> {
  // Niet te lezen is een fout: anders ging er een kopie naar het standaardadres, ook als doorsturen uit staat.
  const v = rijOfFout(await admin.from('app_settings').select('value').eq('key', 'facturatie').maybeSingle())?.value
  if (!v) return STANDAARD_FACTURATIE.clearfacts_verkoop
  const f = valideerFacturatie(v)
  return f.ok ? f.waarde.clearfacts_verkoop : STANDAARD_FACTURATIE.clearfacts_verkoop
}

/** Stuurt Recommand zelf al een kopie van uitgaande facturen naar dit adres? null = niet kunnen nakijken. */
export async function recommandStuurtAl(adres: string): Promise<boolean | null> {
  if (!isGekoppeld()) return false
  const lijst = await recommandMeldadressen()
  if (!lijst) return null
  return lijst.some((m) => m.email === adres.toLowerCase() && m.uitgaand)
}

/** De kopie van dit factuurnummer of item (de laatste). Niet te lezen is een fout, geen "nog niet in Clearfacts". */
export async function clearfactsStand(admin: Admin, o: { nummer?: string | null; itemIds?: string[] }): Promise<ClearfactsVerkoop | null> {
  const nummer = (o.nummer ?? '').trim()
  const ids = (o.itemIds ?? []).filter(Boolean)
  if (nummer) {
    const rij = rijOfFout(await admin.from('factuur_clearfacts').select(VELDEN).eq('nummer', nummer).maybeSingle())
    if (rij) return rij as ClearfactsVerkoop
  }
  if (!ids.length) return null
  const rijen = await lijstOfFout(admin.from('factuur_clearfacts').select(VELDEN).in('item_id', ids).order('created_at', { ascending: false }).limit(1))
  return (rijen[0] as ClearfactsVerkoop | undefined) ?? null
}

const veiligeNaam = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'factuur'

function mail(nummer: string, kanaal: 'peppol' | 'pdf', credit = false) {
  const wat = credit ? 'Creditnota' : 'Verkoopfactuur'
  return {
    onderwerp: `${wat} ${nummer}`,
    tekst: `${wat} ${nummer}, ${kanaal === 'peppol' ? 'verstuurd via Peppol' : 'verstuurd als pdf'}.\n\nDeze mail komt vanuit de app van NextGen Agency, zodat de ${credit ? 'creditnota' : 'factuur'} in Clearfacts staat.`,
  }
}

/** Mislukt met `rij: null` = er staat niets klaar, dus ook de planner probeert het niet opnieuw. */
export type ClearfactsUitkomst = { ok: true; rij: ClearfactsVerkoop | null; overgeslagen?: string } | { ok: false; fout: string; rij?: ClearfactsVerkoop | null }

/**
 * Een kopie van de verkoopfactuur naar Clearfacts. `pdf` is de factuur zoals ze
 * vertrok (bij een nieuwe poging volstaat het bewaarde pad).
 */
export async function naarClearfacts(admin: Admin, o: {
  nummer: string; itemId: string; invoiceId: string | null; recurringId?: string | null; maand?: string | null
  kanaal: 'peppol' | 'pdf'; peppolId?: string | null; pdf?: Uint8Array | null; door: string
}): Promise<ClearfactsUitkomst> {
  const nummer = o.nummer.trim()
  if (!nummer) return { ok: false, fout: 'De factuur heeft geen nummer.' }
  const adres = await clearfactsVerkoopAdres(admin).catch(() => null)
  if (adres === null) return { ok: false, fout: 'De kopie naar Clearfacts is niet vertrokken: de instellingen konden niet gelezen worden. Probeer het opnieuw.', rij: null }
  if (!adres) return { ok: true, rij: null, overgeslagen: 'Geen verkoopadres van Clearfacts ingesteld.' }
  if (o.kanaal === 'peppol') {
    const al = await recommandStuurtAl(adres)
    if (al === true) return { ok: true, rij: null, overgeslagen: 'Recommand stuurt zelf al een kopie naar Clearfacts.' }
  }

  // Factuur of creditnota: gelezen vóór het claimen, zodat een nieuwe poging exact dezelfde mail stuurt.
  let credit = false
  if (o.invoiceId) {
    const { data, error } = await admin.from('invoices').select('credit_van').eq('id', o.invoiceId).maybeSingle()
    if (error) return { ok: false, fout: 'De kopie naar Clearfacts is niet vertrokken: de factuur kon niet gelezen worden. Probeer het opnieuw.', rij: null }
    credit = !!(data as { credit_van: string | null } | null)?.credit_van
  }

  const pad = `verkoopfacturen/${veiligeNaam(nummer)}.pdf`
  const nu = new Date().toISOString()

  // Claimen: één rij per factuurnummer.
  // peppol_id = de rij in factuur_peppol (uuid), nooit het documentnummer van Recommand.
  const peppolRij = o.peppolId && /^[0-9a-f-]{36}$/i.test(o.peppolId) ? o.peppolId : null
  const nieuw = { nummer, item_id: o.itemId, invoice_id: o.invoiceId, kanaal: o.kanaal, peppol_id: peppolRij, pdf_pad: pad, adres, status: 'bezig', pogingen: 0, verstuurd_door: o.door, created_at: nu, updated_at: nu }
  let rij: ClearfactsVerkoop | null = null
  const ins = await admin.from('factuur_clearfacts').insert(nieuw).select(VELDEN).maybeSingle()
  if (ins.error) {
    if (ins.error.code !== '23505') {
      console.error('[clearfacts-verkoop] claimen mislukt', ins.error.code, ins.error.message)
      return { ok: false, fout: 'De kopie naar Clearfacts kon niet bewaard worden. Er is niets verstuurd.', rij: null }
    }
    const { data: bestaand } = await admin.from('factuur_clearfacts').select(`${VELDEN}, invoice_id, updated_at`).eq('nummer', nummer).maybeSingle()
    const b = bestaand as (ClearfactsVerkoop & { invoice_id: string | null; updated_at: string }) | null
    if (!b) return { ok: false, fout: 'Deze factuur wordt al naar Clearfacts gestuurd.' }
    // Hetzelfde nummer op een ander item: de (bewaarde) factuur is dan niet deze.
    if (!isZelfdeItem(b, { id: o.itemId, invoice_id: o.invoiceId, recurring_id: o.recurringId ?? null, maand: o.maand ?? null })) return { ok: false, fout: `Factuurnummer ${nummer} hoort in Clearfacts al bij een andere factuur.`, rij: b }
    if (b.status === 'verstuurd') return { ok: true, rij: b, overgeslagen: 'Staat al in Clearfacts.' }
    const vast = b.status === 'bezig' && Date.now() - new Date(b.updated_at).getTime() > 3 * 60_000
    if (b.status === 'bezig' && !vast) return { ok: false, fout: 'Deze factuur wordt al naar Clearfacts gestuurd.', rij: b }
    // Een nieuwe poging: enkel de rij die nog zo stond overnemen (twee tegelijk = één).
    // Een vastgelopen poging telt mee, anders blijft de planner eeuwig proberen.
    const over = await admin.from('factuur_clearfacts').update({ status: 'bezig', ...(vast ? { pogingen: (b.pogingen ?? 0) + 1 } : {}), adres, verstuurd_door: o.door, updated_at: nu })
      .eq('id', b.id).eq('status', b.status).eq('updated_at', b.updated_at).select(VELDEN).maybeSingle()
    rij = (over.data as ClearfactsVerkoop | null) ?? null
    if (!rij) return { ok: false, fout: 'Deze factuur wordt al naar Clearfacts gestuurd.' }
  } else rij = ins.data as ClearfactsVerkoop

  const bewaar = async (patch: Record<string, unknown>) => {
    const { data } = await admin.from('factuur_clearfacts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', rij!.id).select(VELDEN).maybeSingle()
    return (data as ClearfactsVerkoop | null) ?? rij
  }

  // De pdf bewaren (eerste keer) zodat elke poging exact dezelfde stuurt.
  if (o.pdf) {
    const up = await admin.storage.from(BUCKET).upload(pad, o.pdf, { contentType: 'application/pdf', upsert: false })
    if (up.error && !/exist|duplicate/i.test(up.error.message)) {
      const r = await bewaar({ status: 'mislukt', fout: 'De pdf kon niet bewaard worden.', pogingen: (rij.pogingen ?? 0) + 1 })
      return { ok: false, fout: 'De pdf kon niet bewaard worden. Er is niets verstuurd.', rij: r }
    }
  }
  // De pdf zelf als bijlage, geen link: een link is elke keer anders, en dezelfde sleutel met een
  // andere inhoud weigert Resend. Daarom ook een vast onderwerp en een vaste bestandsnaam, zonder klantnaam.
  const { data: bewaardePdf } = await admin.storage.from(BUCKET).download(pad)
  if (!bewaardePdf) {
    const r = await bewaar({ status: 'mislukt', fout: 'De pdf staat niet in de opslag.', pogingen: (rij.pogingen ?? 0) + 1 })
    return { ok: false, fout: 'De pdf staat niet in de opslag.', rij: r }
  }

  const { onderwerp, tekst } = mail(nummer, o.kanaal, credit)
  const res = await sendEmail({
    to: adres, subject: onderwerp, text: tekst,
    attachments: [{ filename: `${credit ? 'Creditnota' : 'Factuur'} ${veiligeNaam(nummer)}.pdf`, content: Buffer.from(await bewaardePdf.arrayBuffer()).toString('base64'), contentType: 'application/pdf' }],
    idempotencyKey: `verkoopfactuur-clearfacts-${veiligeNaam(nummer)}`,
  })
  const klaar = new Date().toISOString()
  const na = res.ok
    ? await bewaar({ status: 'verstuurd', fout: null, provider_id: res.id ?? null, verstuurd_op: klaar })
    : await bewaar({ status: 'mislukt', fout: (res.error ?? 'Versturen mislukt').slice(0, 300), pogingen: (rij.pogingen ?? 0) + 1 })
  try {
    await admin.from('email_messages').insert({
      to_email: adres, subject: onderwerp, body: tekst, kind: 'verkoopfactuur_clearfacts', audience: 'admin', trigger_type: o.door === 'de app' ? 'event' : 'manual',
      item_count: 1, related_id: o.invoiceId, status: res.ok ? 'sent' : 'error', error: res.ok ? null : (res.error ?? null), provider_id: res.ok ? res.id ?? null : null,
    })
  } catch { /* logboek is een extra */ }
  return res.ok ? { ok: true, rij: na } : { ok: false, fout: res.error ?? 'Versturen mislukt', rij: na }
}

/** Vangnet in de planner: mislukte (of vastgelopen) kopieën opnieuw, hoogstens 5 pogingen, hoogstens 10 per ronde. */
export async function clearfactsVerkoopRonde(admin: Admin): Promise<{ gestuurd: number; mislukt: number }> {
  const grens = new Date(Date.now() - 10 * 60_000).toISOString()
  const { data } = await admin.from('factuur_clearfacts').select('id, nummer, item_id, invoice_id, kanaal, pdf_pad, status, pogingen, updated_at')
    .or(`status.eq.mislukt,and(status.eq.bezig,updated_at.lt."${grens}")`).lt('pogingen', MAX_POGINGEN)
    .eq('kanaal', 'pdf') // via Peppol staat de factuur al in Clearfacts: nooit opnieuw proberen
    .order('created_at', { ascending: true }).limit(10)
  let gestuurd = 0, mislukt = 0
  for (const r of (data ?? []) as { nummer: string; item_id: string | null; invoice_id: string | null; kanaal: 'peppol' | 'pdf'; pdf_pad: string | null }[]) {
    if (!r.pdf_pad) continue
    const u = await naarClearfacts(admin, { nummer: r.nummer, itemId: r.item_id ?? '', invoiceId: r.invoice_id, kanaal: r.kanaal, door: 'de app' })
    if (u.ok) gestuurd++; else mislukt++
  }
  return { gestuurd, mislukt }
}
