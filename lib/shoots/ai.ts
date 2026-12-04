import 'server-only'
import { naarVoorstel, type ShootPlan, type ShootVoorstel } from './model'

// Een briefing (tekst, pdf of foto) omzetten naar een shootplan. Enkel een
// voorstel: het scherm vult de velden in, een mens kijkt na en bewaart.

const MODEL = () => process.env.BLOG_AI_MODEL || 'claude-sonnet-4-6'
export const BEELD = ['image/jpeg', 'image/png', 'image/webp']
export const kanLezen = (mime: string | null | undefined) => mime === 'application/pdf' || BEELD.includes(String(mime))

/** Wat al in het plan staat, kort voor de AI: het gekozen uur, de locaties en de lijsten die er al zijn. */
function alInHetPlan(b: Partial<ShootPlan>): string {
  const regels: string[] = []
  const uren = (b.programma ?? []).filter((p) => p.van)
  if (uren.length) regels.push(`- In de planner gekozen tijdsvak: ${uren.map((p) => [p.van, p.tot].filter(Boolean).join(' tot ')).join(', ')}. Gebruik dat als kader, tenzij de briefing andere uren noemt.`)
  if (b.locaties?.length) regels.push(`- Locaties die er al staan: ${b.locaties.map((l) => `${l.naam}${l.adres ? ` (${l.adres})` : ''}`).join('; ')}. Gebruik dezelfde namen.`)
  if (b.paklijst?.length) regels.push(`- Al op de paklijst (neem letterlijk over en vul aan): ${b.paklijst.join('; ')}`)
  if (b.shotlist?.length) regels.push(`- Al op de shotlist (neem letterlijk over en vul aan): ${b.shotlist.join('; ')}`)
  return regels.length ? `\nAl in het plan:\n${regels.join('\n')}\n` : ''
}

function vraag(o: { tekst: string; klant: string | null; basis: Partial<ShootPlan>; vandaag: string; team: string[] }): string {
  return `Je bent productieleider bij NextGenMedia, een Belgisch marketingbureau dat foto- en videoshoots doet voor klanten. Je maakt van een briefing een volledig, bruikbaar draaiboek.
Hieronder staat de briefing van een shoot${o.klant ? ` voor de klant ${o.klant}` : ''}. Vandaag is het ${o.vandaag}.${o.basis.datum ? ` De shoot staat al ingepland op ${o.basis.datum}; neem een andere datum enkel als de briefing er duidelijk een noemt.` : ''}${o.team.length ? `\nOns team: ${o.team.join(', ')}.` : ''}
${alInHetPlan(o.basis)}
Werkwijze (denk eerst na, schrijf dan het plan):
1. Bepaal wat voor shoot het is: interview of getuigenis, bedrijfsvideo, productshoot, event of reportage, portretten of teamfoto's, sociale media (reels, verticaal), drone, of een mix. Binnen of buiten? Hoeveel locaties? Wie staat er voor de camera?
2. Leid daaruit logisch af wat er nodig is en wat er gefilmd of gefotografeerd moet worden.
3. Vul het plan in.

Regels:
- Feiten (adressen, uren, datums, namen, e-mailadressen, telefoonnummers) neem je enkel over als ze in de briefing staan. Verzin er nooit een. Een uur zonder bron blijft leeg.
- Paklijst en shotlist mag je wel zelf logisch samenstellen uit het soort shoot. Wees concreet en praktisch, zoals een ervaren crew ze zou meenemen. Voorbeelden:
  · interview of getuigenis: dasspeldmicrofoons (2) en reservebatterijen, hengelmicrofoon of richtmicrofoon, koptelefoon, statief, lichtset met softbox, extra geheugenkaarten, verlengkabel en stekkerdoos, vragenlijst op papier;
  · buiten: ND-filters, regenhoes, windkap voor de microfoon, powerbank, reflectiescherm, handdoek;
  · product: lampen of flitsers, achtergrond (papier of doek), tafel, plakband en klemmen, reinigingsdoekjes, producten in reserve;
  · event of reportage: tweede body, snelle lens, extra batterijen en kaarten, gimbal, oordopjes;
  · sociale media: gimbal of telefoonhouder voor verticale beelden, kleine led-lamp, microfoon voor de telefoon;
  · drone: drone met batterijen, check toelating en vliegzone.
  Altijd: camera('s) met geladen batterijen, lenzen, geheugenkaarten (leeg en geformatteerd), opladers. Hoogstens 25 punten, geen dubbels.
- Shotlist: concrete beelden of shots die de doelen van de briefing dekken (sfeerbeelden, details, close-ups, wide shots, interviewvragen als aparte shots als ze in de briefing staan). Hoogstens 25 punten.
- Programma: wat er na elkaar gebeurt. Een hele dag op meerdere plaatsen = meerdere punten, elk met het uur en de locatie (bv. 11:00 op locatie A, 12:30 op locatie B). Opbouw, verplaatsing, pauze en afbreken mogen een eigen punt zijn; zonder uur in de briefing laat je "van" en "tot" leeg.
- "locatie" in een programmapunt is exact de naam van een locatie uit "locaties".
- Betrokkenen: enkel mensen die in de briefing genoemd worden (ook van ons team), met de rol die je afleidt. Geen e-mail of telefoon verzinnen.
- Praktisch: wat de klant of de crew moet weten (dresscode, parkeren, catering, toestemming van mensen in beeld, wat als het regent), kort.
- Uren als HH:MM (24 uur). Datum als JJJJ-MM-DD.
- Schrijf in het Nederlands, kort en concreet, zoals op een draaiboek. Geen gedachtestreepjes.
- Wat ontbreekt om de shoot te laten lopen (geen adres, geen uur, onduidelijk wie of wat): zet het kort in "onduidelijk".

Geef UITSLUITEND geldige JSON in deze vorm:
{
  "soort": "kort: welk soort shoot en waarom",
  "titel": "korte titel, bv. Bedrijfsvideo Bakkerij Peeters",
  "datum": "2026-11-28" of null,
  "doel": "één of twee zinnen: waarover gaat de shoot en wat moet er klaar zijn",
  "locaties": [{"naam": "Winkel Hasselt", "adres": "straat nr, postcode gemeente", "contact": "naam ter plaatse", "telefoon": "", "notitie": "parkeren, toegang, sleutel …"}],
  "programma": [{"van": "11:00", "tot": "12:00", "locatie": "Winkel Hasselt", "wat": "wat er gebeurt", "wie": "wie erbij moet zijn"}],
  "betrokkenen": [{"naam": "", "rol": "fotograaf, klant, model, …", "email": "", "telefoon": ""}],
  "paklijst": ["wat mee moet"],
  "shotlist": ["welke beelden of shots"],
  "praktisch": "dresscode, catering, weer, andere afspraken",
  "onduidelijk": ["wat nog ontbreekt of niet duidelijk is"]
}

Briefing:
${o.tekst.slice(0, 30000) || '(zie het document)'}`
}

export async function planUitBriefing(o: {
  tekst: string
  bestand?: { base64: string; mime: string } | null
  klant: string | null
  basis: Partial<ShootPlan>
  vandaag: string
  team: string[]
}): Promise<ShootVoorstel> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('AI niet geconfigureerd: ANTHROPIC_API_KEY ontbreekt in deze omgeving.')
  if (!o.tekst.trim() && !o.bestand) throw new Error('Vul de briefing in of voeg een document toe.')
  const inhoud: unknown[] = []
  if (o.bestand && kanLezen(o.bestand.mime)) {
    inhoud.push(o.bestand.mime === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: o.bestand.base64 } }
      : { type: 'image', source: { type: 'base64', media_type: o.bestand.mime, data: o.bestand.base64 } })
  }
  inhoud.push({ type: 'text', text: vraag({ tekst: o.tekst, klant: o.klant, basis: o.basis, vandaag: o.vandaag, team: o.team }) })
  let res: Response
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL(), max_tokens: 6000, messages: [{ role: 'user', content: inhoud }] }),
    })
  } catch (e) { throw new Error(`Kan de AI-dienst niet bereiken: ${e instanceof Error ? e.message : 'netwerkfout'}`) }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`AI-fout (model ${MODEL()}): ${json?.error?.message || `HTTP ${res.status}`}`)
  const text: string = (json?.content ?? []).map((b: { text?: string }) => b.text ?? '').join('')
  const v = naarVoorstel(text)
  if (!v) throw new Error('De AI gaf geen bruikbaar plan terug. Probeer opnieuw of vul het zelf in.')
  return v
}
