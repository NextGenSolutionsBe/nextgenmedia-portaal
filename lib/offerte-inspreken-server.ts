import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { OfferteFout } from './offertes-server'
import { leesWerking } from './werking/instellingen'
import { stopBijLeesfout } from './leesfout'
import { klantenVoor, vastVoor } from './bedrijven/afscherming-server'
import { jsonUitAntwoord, leesOfferteVoorstel, offerteInspraakPrompt, type OfferteInspraakContext, type OfferteVoorstel } from './offerte-inspreken'

/**
 * De ingesproken offerte laten lezen door de AI (2 dec 2026). Naar de AI gaan
 * enkel de tekst, de klantnamen (wie aan één bedrijf vastzit: enkel die van
 * dat bedrijf), de velden van de offerte en onze prijslijst uit Instellingen →
 * Werking. Er wordt niets bewaard en de tekst komt nooit in een log: het
 * formulier toont het voorstel, een mens bewaart.
 */
export async function leesOfferteInspraak(admin: SupabaseClient, tekst: unknown, o: { userId: string; spreker: string | null }): Promise<OfferteVoorstel> {
  const zin = typeof tekst === 'string' ? tekst.trim().slice(0, 20_000) : ''
  if (zin.length < 10) throw new OfferteFout('Spreek of typ eerst wat er in de offerte moet.')
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new OfferteFout('Het lezen van de tekst is niet beschikbaar. Vul de offerte zelf in.', 503)

  const vast = await vastVoor(o.userId)
  const [klantRes, werkingRes, toegestaan] = await Promise.all([
    admin.from('clients').select('id, company_name').is('archived_at', null).order('company_name').limit(1000),
    admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle(),
    vast ? klantenVoor(o.userId, vast) : Promise.resolve(null),
  ])
  stopBijLeesfout(klantRes, werkingRes) // anders een klant die "niet bestaat", of prijzen uit de standaardlijst
  const w = leesWerking(werkingRes.data?.value)
  const ctx: OfferteInspraakContext = {
    vandaag: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' }),
    spreker: o.spreker,
    klanten: ((klantRes.data ?? []) as { id: string; company_name: string | null }[])
      .filter((k) => k.company_name && (!toegestaan || toegestaan.has(k.id)))
      .map((k) => ({ id: k.id, naam: k.company_name! })),
    media: w.media,
    presets: w.presets,
    care: w.care.pakketten.map((p) => ({ naam: p.naam, prijs: p.prijs })),
    migratie_vanaf: w.care.migratie_vanaf,
    audit: { basis: w.verkoop.audit_basis, per_proces: w.verkoop.audit_per_proces, max: w.verkoop.max_processen },
  }

  const model = process.env.BLOG_AI_MODEL || 'claude-opus-5-5'
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 16_000, messages: [{ role: 'user', content: offerteInspraakPrompt(zin, ctx) }] }),
    signal: AbortSignal.timeout(55_000),
  }).catch(() => null)
  if (!res || !res.ok) throw new OfferteFout('De tekst kon nu niet gelezen worden. Probeer opnieuw of vul de offerte zelf in.', 502)
  const json = await res.json().catch(() => null) as { stop_reason?: string; content?: { type?: string; text?: string }[] } | null
  if (json?.stop_reason === 'refusal') throw new OfferteFout('Deze tekst kon niet gelezen worden. Vul de offerte zelf in.', 422)
  const antwoord = (json?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('')
  const voorstel = leesOfferteVoorstel(jsonUitAntwoord(antwoord), ctx, zin)
  if (!voorstel) throw new OfferteFout('Ik kon er geen offerte uit halen. Zeg minstens wat je aanbiedt, voor wie of tegen welke prijs.', 422)
  return voorstel
}
