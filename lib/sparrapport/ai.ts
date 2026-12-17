import 'server-only'
import { leesAiVoorstel, datumLang, type SparVoorstel } from './model'

/**
 * Een voorstel voor het sparrapport uit de notities van de sessie: de
 * bevindingen en de concrete volgende stappen, elk met wat, wie (de klant of
 * wij) en tegen wanneer. Enkel een voorstel; er wordt niets bewaard. Naar de
 * AI gaan enkel de notities, de klantnaam en de datum van de sessie.
 * Zelfde aanpak als de andere voorstellen in de app (lib/ngs/audit-ai.ts).
 */
const MODEL = () => process.env.BLOG_AI_MODEL || 'claude-sonnet-4-6'

function vraag(o: { notities: string; klant: string | null; sessieDag: string }): string {
  return `Je helpt NextGenMedia, een Belgisch marketingbureau (social media, video, websites, advertenties).
Hieronder staan de notities van een maandelijkse sparsessie${o.klant ? ` met ${o.klant}` : ''} op ${datumLang(o.sessieDag)} (${o.sessieDag}).
Maak er een voorstel voor het sparrapport van.

Regels:
- "bevindingen": wat we samen vaststelden, elk in één of twee zinnen. Enkel wat in de notities staat.
- "stappen": concrete volgende stappen. Per stap: "wat" (kort, begint met een werkwoord), "wie" ("klant" of "wij") en "tegen" (JJJJ-MM-DD).
- Staat er een moment in de notities, gebruik dat. Anders stel je een haalbare datum voor vóór de volgende maandelijkse sessie (binnen 30 dagen na ${o.sessieDag}).
- Verzin geen cijfers, prijzen, namen of afspraken die niet in de notities staan.
- Schrijf in het Nederlands, kort en menselijk. Spreek de klant niet aan; schrijf neutraal.

Geef UITSLUITEND geldige JSON:
{"bevindingen": [{"tekst": ""}], "stappen": [{"wat": "", "wie": "klant", "tegen": "JJJJ-MM-DD"}]}

Notities van de sessie:
${o.notities.slice(0, 30000)}`
}

export async function voorstelSparrapport(o: { notities: string; klant: string | null; sessieDag: string }): Promise<SparVoorstel> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('AI niet geconfigureerd: ANTHROPIC_API_KEY ontbreekt in deze omgeving.')
  if (o.notities.replace(/\s/g, '').length < 40) throw new Error('Schrijf of spreek eerst de notities van de sessie in.')
  let res: Response
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL(), max_tokens: 4000, messages: [{ role: 'user', content: vraag(o) }] }),
    })
  } catch (e) { throw new Error(`Kan de AI-dienst niet bereiken: ${e instanceof Error ? e.message : 'netwerkfout'}`) }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`AI-fout (model ${MODEL()}): ${json?.error?.message || `HTTP ${res.status}`}`)
  if (json?.stop_reason === 'refusal') throw new Error('De AI gaf geen voorstel. Vul het rapport zelf in.')
  const text: string = (json?.content ?? []).map((b: { type?: string; text?: string }) => (b.type === 'text' ? b.text ?? '' : '')).join('')
  const v = leesAiVoorstel(text, o.sessieDag)
  if (!v) throw new Error('De AI gaf geen bruikbaar voorstel terug. Probeer opnieuw of vul het zelf in.')
  return v
}
