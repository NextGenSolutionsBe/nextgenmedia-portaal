import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { lijstOfFout } from '@/lib/leesfout'
import { kiesbareMedewerkers } from './server'
import { inspraakPrompt, leesInspraakVoorstel, type InspraakContext, type InspraakVoorstel } from './inspreken'

/**
 * De ingesproken werkopdracht laten lezen door de AI. Naar de AI gaan enkel de
 * tekst, de namen en functies van de medewerkers en de klantnamen. Er wordt
 * niets bewaard: het formulier toont het voorstel, een mens bewaart. Met
 * `enkel` kent ze enkel die klanten (wie aan één bedrijf vastzit).
 */
export async function leesInspraak(admin: SupabaseClient, tekst: unknown, spreker: string, enkel: ReadonlySet<string> | null = null): Promise<InspraakVoorstel> {
  const zin = typeof tekst === 'string' ? tekst.trim().slice(0, 20_000) : ''
  if (zin.length < 10) throw new Error('Spreek of typ eerst wat er moet gebeuren.')
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('Het lezen van de tekst is niet beschikbaar. Vul het formulier zelf in.')
  const [medewerkers, klanten] = await Promise.all([
    kiesbareMedewerkers(admin),
    lijstOfFout<{ id: string; company_name: string | null }>(admin.from('clients').select('id, company_name').order('company_name').limit(800)),
  ])
  const ctx: InspraakContext = {
    vandaag: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' }),
    medewerkers: medewerkers.map((m) => ({ id: m.id, naam: `${m.voornaam} ${m.achternaam ?? ''}`.trim(), functie: m.functie })),
    klanten: klanten.filter((k) => k.company_name && (!enkel || enkel.has(k.id))).map((k) => ({ id: k.id, naam: k.company_name! })),
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: process.env.BLOG_AI_MODEL || 'claude-sonnet-4-6', max_tokens: 8000, messages: [{ role: 'user', content: inspraakPrompt(zin, ctx, spreker) }] }),
  }).catch(() => null)
  if (!res || !res.ok) throw new Error('De tekst kon nu niet gelezen worden. Probeer opnieuw of vul het formulier zelf in.')
  const json = await res.json().catch(() => null) as { content?: { text?: string }[] } | null
  const text = (json?.content ?? []).map((x) => x.text ?? '').join('')
  const a = text.indexOf('{'), e = text.lastIndexOf('}')
  let ruw: unknown = null
  try { ruw = a >= 0 && e > a ? JSON.parse(text.slice(a, e + 1)) : null } catch { ruw = null }
  const voorstel = leesInspraakVoorstel(ruw, ctx, zin)
  if (!voorstel) throw new Error('Ik kon er geen opdracht uit halen. Zeg minstens wat er moet gebeuren.')
  return voorstel
}
