import 'server-only'
import { baseUrl, sendEmail } from '@/lib/email'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { INFO_ADRES } from '@/lib/meetings/meeting-mail'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { stopBijLeesfout } from '@/lib/leesfout'
import {
  opleveringStatus, actieveVersie, revisieStand, versieLabel, beschikbaarheid, tijdLabel,
  type Versie, type Feedback, type FeedbackPunt, type OpleveringStatus,
} from '@/lib/opleveringen'

// Opleveringen (server). De bestanden gaan nooit door een Vercel-functie:
// opladen gebeurt rechtstreeks vanuit de browser naar de opslag (met een
// ondertekende link, hervatbaar) en kijken of downloaden met een kortlevende
// ondertekende link die pas aangemaakt wordt als iemand op de knop drukt. Zo
// blijft de app even snel, hoe groot de video ook is.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: { from: (b: string) => any } }

export const BUCKET = 'opleveringen'
const KIJK_SEC = 6 * 3600
const POSTER_SEC = 6 * 3600

export type BestandRij = {
  id: string; oplevering_id: string; versie_id: string; pad: string; poster_pad: string | null; naam: string; mimetype: string | null
  grootte: number; duur: number | null; breedte: number | null; hoogte: number | null; status: 'upload' | 'klaar'; volgorde: number
  downloads: number; laatst_gedownload_op: string | null; created_at: string
}
export type VersieRij = Versie & { oplevering_id: string; gepubliceerd_door: string | null; created_at: string }
export type OpleveringRij = {
  id: string; client_id: string; opdracht_id: string | null; titel: string; omschrijving: string | null; max_revisies: number
  /** video, ontwerp, foto of document (ontbreekt vóór de migratie = video). */
  soort?: string | null
  /** Branding (versie 3, fase 6a): de offerte van het traject en of dit het concept of de eindoplevering is. */
  branding_offerte_id?: string | null; branding_fase?: 'concept' | 'oplevering' | null
  bedrijf?: string | null
  gearchiveerd_op: string | null; aangemaakt_door: string | null; created_at: string; updated_at: string
}
export type FeedbackRij = Feedback & { oplevering_id: string; door_email: string | null; door_user_id: string | null }

export type OpleveringVolledig = OpleveringRij & {
  klant_naam: string | null
  status: OpleveringStatus
  versies: (VersieRij & { label: string; bestanden: (BestandRij & { poster_url: string | null })[] })[]
  feedback: FeedbackRij[]
  revisies: ReturnType<typeof revisieStand>
  actieve_versie_id: string | null
}

const stukken = <T,>(a: T[], n = 100): T[][] => { const uit: T[][] = []; for (let i = 0; i < a.length; i += n) uit.push(a.slice(i, i + n)); return uit }

/**
 * Opleveringen met versies, bestanden en feedback. `klant`: enkel voor die
 * klant, enkel gedeelde versies en volledig opgeladen bestanden (zoals de
 * klant ze ziet). Posters krijgen een ondertekende link (klein, één oproep);
 * de video's zelf niet: die link komt pas bij afspelen of downloaden.
 */
export async function laadOpleveringen(admin: Admin, o: { klant?: string; id?: string; archief?: boolean } = {}): Promise<OpleveringVolledig[]> {
  let q = admin.from('opleveringen').select('*').order('updated_at', { ascending: false }).limit(500)
  if (o.klant) q = q.eq('client_id', o.klant)
  if (o.id) q = q.eq('id', o.id)
  if (!o.archief && !o.id) q = q.is('gearchiveerd_op', null)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const rijen = (data ?? []) as OpleveringRij[]
  if (!rijen.length) return []
  const ids = rijen.map((r) => r.id)
  // Een fotoreeks telt al snel honderden bestanden: alles lezen, niet enkel de eerste 1000 rijen.
  const [versies, alleBestanden, fb, kl] = await Promise.all([
    rijenBijIds<VersieRij>(ids, (blok, a, b) => admin.from('oplevering_versies').select('*').in('oplevering_id', blok).order('nummer').order('id').range(a, b)),
    rijenBijIds<BestandRij>(ids, (blok, a, b) => admin.from('oplevering_bestanden').select('*').in('oplevering_id', blok).order('volgorde').order('created_at').order('id').range(a, b)),
    rijenBijIds<FeedbackRij>(ids, (blok, a, b) => admin.from('oplevering_feedback').select('*').in('oplevering_id', blok).order('created_at').order('id').range(a, b)),
    admin.from('clients').select('id, company_name').in('id', [...new Set(rijen.map((r) => r.client_id))]),
  ])
  if (!o.klant) stopBijLeesfout(kl) // het team ziet en mailt met de klantnaam; de klant zelf ziet ze niet
  let bestanden = alleBestanden
  const feedback = fb.map((f) => ({ ...f, punten: Array.isArray(f.punten) ? f.punten : [] }))
  if (o.klant) bestanden = bestanden.filter((b) => b.status === 'klaar')
  const naam = new Map(((kl.data ?? []) as { id: string; company_name: string | null }[]).map((k) => [k.id, k.company_name]))

  // Posters van bestanden waarvan de versie nog beschikbaar is (of een concept voor het team).
  const zichtbaar = new Set(versies.filter((v) => !v.verwijderd_op).map((v) => v.id))
  const posterPaden = bestanden.filter((b) => b.poster_pad && zichtbaar.has(b.versie_id)).map((b) => b.poster_pad as string)
  const posterUrl = new Map<string, string>()
  for (const s of stukken(posterPaden)) {
    const { data: urls } = await admin.storage.from(BUCKET).createSignedUrls(s, POSTER_SEC)
    for (const u of (urls ?? []) as { path: string | null; signedUrl: string | null }[]) if (u.path && u.signedUrl) posterUrl.set(u.path, u.signedUrl)
  }

  return rijen.map((r) => {
    const eigenVersies = versies.filter((v) => v.oplevering_id === r.id && (!o.klant || v.gepubliceerd_op))
    const eigenFeedback = feedback.filter((f) => f.oplevering_id === r.id)
    const actief = actieveVersie(eigenVersies, eigenFeedback)
    return {
      ...r,
      klant_naam: naam.get(r.client_id) ?? null,
      status: opleveringStatus(eigenVersies, eigenFeedback),
      versies: eigenVersies.map((v) => ({
        ...v, label: versieLabel(v),
        bestanden: bestanden.filter((b) => b.versie_id === v.id).map((b) => ({ ...b, poster_url: b.poster_pad ? posterUrl.get(b.poster_pad) ?? null : null })),
      })),
      feedback: eigenFeedback,
      revisies: revisieStand(eigenFeedback, r.max_revisies),
      actieve_versie_id: actief?.id ?? null,
    }
  })
}

/** Ondertekende link om te kijken (stream) of te downloaden (met de echte bestandsnaam). */
export async function tekenBestand(admin: Admin, b: Pick<BestandRij, 'pad' | 'naam'>, download: boolean): Promise<string> {
  const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(b.pad, KIJK_SEC, download ? { download: b.naam } : undefined)
  if (error || !data?.signedUrl) throw new Error(error?.message ?? 'Link maken mislukt')
  return data.signedUrl as string
}

/**
 * Opruimen (scheduler): bestanden van versies die langer dan 3 dagen gedeeld
 * zijn uit de opslag halen, en uploads die na een dag nog niet klaar zijn.
 * Versies, namen en feedback blijven bewaard; de miniaturen ook (klein).
 * Per versie: lukt het weghalen niet, dan blijft ze staan en komt ze de volgende
 * ronde opnieuw aan de beurt (de klant kan er dan al niet meer aan).
 */
export async function ruimOpleveringenOp(admin: Admin, nu: Date = new Date()): Promise<{ versies: number; bestanden: number; uploads: number }> {
  const { data: vs } = await admin.from('oplevering_versies').select('id').is('verwijderd_op', null).not('verloopt_op', 'is', null).lt('verloopt_op', nu.toISOString()).order('verloopt_op').limit(50)
  const verlopen = ((vs ?? []) as { id: string }[]).map((v) => v.id)
  let bestanden = 0
  const weg: string[] = []
  for (const id of verlopen) {
    try {
      const paden = (await alleRijen<{ pad: string }>((a, b) => admin.from('oplevering_bestanden').select('pad').eq('versie_id', id).order('id').range(a, b))).map((b) => b.pad)
      await haalWeg(admin, paden)
      bestanden += paden.length
      weg.push(id)
    } catch (e) { console.error('[opleveringen:opruimen]', id, e) }
  }
  if (weg.length) await admin.from('oplevering_versies').update({ verwijderd_op: nu.toISOString() }).in('id', weg)
  // Uploads die na 24 uur nog niet afgerond zijn: weg (bestand en rij).
  const { data: oud } = await admin.from('oplevering_bestanden').select('id, pad, poster_pad').eq('status', 'upload').lt('created_at', new Date(nu.getTime() - 86_400_000).toISOString()).limit(200)
  const hangend = (oud ?? []) as { id: string; pad: string; poster_pad: string | null }[]
  let uploads = 0
  if (hangend.length) {
    try {
      await haalWeg(admin, hangend.flatMap((b) => [b.pad, b.poster_pad].filter(Boolean) as string[]))
      await admin.from('oplevering_bestanden').delete().in('id', hangend.map((b) => b.id))
      uploads = hangend.length
    } catch (e) { console.error('[opleveringen:opruimen]', e) }
  }
  return { versies: weg.length, bestanden, uploads }
}

/** Bestanden uit de opslag. De opslag gooit zelf geen fout, ze geeft er een terug: hier wordt het er een. */
async function haalWeg(admin: Admin, paden: string[]): Promise<void> {
  for (const s of stukken(paden)) {
    const { error } = await admin.storage.from(BUCKET).remove(s)
    if (error) throw new Error(error.message)
  }
}

/** Alle bestanden van een oplevering (of één versie) uit de opslag halen. Mislukt dat, dan een fout: zonder de rijen vindt niemand de bestanden nog terug. */
export async function wisBestanden(admin: Admin, filter: { oplevering_id?: string; versie_id?: string; id?: string }): Promise<void> {
  const op = (['id', 'versie_id', 'oplevering_id'] as const).find((k) => !!filter[k])
  if (!op) return
  const rijen = await alleRijen<{ pad: string; poster_pad: string | null }>((a, b) => admin.from('oplevering_bestanden').select('pad, poster_pad').eq(op, filter[op]).order('id').range(a, b))
  await haalWeg(admin, rijen.flatMap((b) => [b.pad, b.poster_pad].filter(Boolean) as string[]))
}

/** Interne melding naar info@ als de klant feedback geeft of goedkeurt. Nooit een mail naar de klant. */
export async function meldFeedbackAanTeam(o: { oplevering: Pick<OpleveringRij, 'id' | 'titel'>; klant: string; versie: Pick<Versie, 'nummer' | 'is_finaal'>; soort: Feedback['soort']; ronde: number | null; tekst: string | null; punten: FeedbackPunt[]; door: string; feedbackId: string }): Promise<void> {
  const titel = o.soort === 'goedkeuring' ? 'Goedgekeurd' : o.soort === 'revisie' ? `Revisieronde ${o.ronde}` : 'Opmerking'
  const regels = [
    `${o.klant} · ${o.oplevering.titel} · ${versieLabel(o.versie)}`,
    `${titel} door ${o.door}.`,
    o.tekst ? `\n${o.tekst}` : '',
    ...o.punten.map((p) => `• ${p.tijd !== null ? `${tijdLabel(p.tijd)} – ` : p.bestand ? `${p.bestand} – ` : ''}${p.tekst}`),
  ].filter(Boolean)
  const link = `${baseUrl()}/admin/opleveringen?oplevering=${o.oplevering.id}`
  const opts = { bodyText: regels.join('\n'), ctaText: 'Oplevering openen', ctaLink: link }
  await sendEmail({
    to: INFO_ADRES, subject: `${titel}: ${o.oplevering.titel} – ${o.klant}`,
    text: buildEmailText(opts), html: buildEmailHtml(opts), idempotencyKey: `oplevering-feedback-${o.feedbackId}`,
  }).catch(() => null)
}

export { beschikbaarheid }
