/**
 * Een werkopdracht inspreken (29 nov 2026): wie de opdracht geeft, spreekt alles
 * in ("Dilara, maak tegen vrijdag drie ideeën voor Pepped Up …"), de AI zet het
 * in de velden van Nieuwe werkopdracht. Hier enkel de opdracht aan de AI en het
 * nakijken van wat terugkomt: niets wat niet klopt komt in het formulier, er
 * wordt niets bewaard tot iemand op Bewaren of Aanbieden klikt. Pure module,
 * getest in tests/werkopdrachten-inspreken.test.ts.
 */
import { controleerLinks, linksUitTekst, type Link } from './model'

export type InspraakContext = {
  vandaag: string
  medewerkers: { id: string; naam: string; functie: string | null }[]
  klanten: { id: string; naam: string }[]
}

export type InspraakVoorstel = {
  titel: string
  personeel_ids: string[]
  /** Namen die de AI hoorde maar die geen medewerker met een login zijn. */
  nietGevonden: string[]
  client_id: string | null
  /** De klant zoals gehoord, als we ze niet vonden. */
  klantGehoord: string | null
  start_op: string | null
  deadline_dag: string | null
  deadline_uur: string | null
  geschatte_uren: number | null
  prioriteit: 'laag' | 'normaal' | 'hoog' | 'dringend'
  briefing: string | null
  doel: string | null
  deliverables: string | null
  werkwijze: string | null
  interne_notitie: string | null
  fases: { naam: string; deadline: string | null }[]
  taken: { titel: string; fase: number | null; deadline: string | null }[]
  links: Link[]
  opmerking: string | null
}

const DATUM = /^\d{4}-\d{2}-\d{2}$/
const DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag']

const plusDagen = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const tekst = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : null)
function datum(v: unknown, vandaag: string): string | null {
  if (typeof v !== 'string' || !DATUM.test(v) || !Number.isFinite(Date.parse(`${v}T12:00:00Z`))) return null
  // Ver in het verleden of meer dan een jaar vooruit is een misverstand.
  if (v < plusDagen(vandaag, -7) || v > plusDagen(vandaag, 400)) return null
  return v
}
function uur(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const m = v.trim().replace(/[u.h]/i, ':').match(/^(\d{1,2}):?(\d{2})?$/)
  if (!m) return null
  const t = `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null
}

/** Naam zonder hoofdletters, accenten of rechtsvorm, voor vergelijken. */
export function sleutel(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b(bv|bvba|nv|vof|cv|comm\.?v|srl|sa|sprl|vzw)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

/** Een medewerker uit een gehoorde naam: volledige naam, anders de voornaam als die maar één keer voorkomt. */
export function zoekMedewerker(naam: string, medewerkers: InspraakContext['medewerkers']): string | null {
  const k = sleutel(naam)
  if (!k) return null
  const volledig = medewerkers.filter((m) => sleutel(m.naam) === k)
  if (volledig.length === 1) return volledig[0].id
  const voornaam = medewerkers.filter((m) => sleutel(m.naam).split(' ')[0] === k.split(' ')[0])
  return voornaam.length === 1 ? voornaam[0].id : null
}

/** Een klant uit een gehoorde naam: gelijk na opkuisen, anders één klant die het bevat ("Pepped Up" = "PeppedUp (BV)"). */
export function zoekKlant(naam: string, klanten: InspraakContext['klanten']): string | null {
  const k = sleutel(naam)
  if (k.length < 2) return null
  const zonderSpatie = (s: string) => s.replace(/ /g, '')
  const gelijk = klanten.filter((c) => zonderSpatie(sleutel(c.naam)) === zonderSpatie(k))
  if (gelijk.length === 1) return gelijk[0].id
  if (k.length < 4) return null
  const bevat = klanten.filter((c) => zonderSpatie(sleutel(c.naam)).includes(zonderSpatie(k)))
  return bevat.length === 1 ? bevat[0].id : null
}

/** Wat de AI moet doen. Enkel de tekst, de namen van de medewerkers en de klantnamen gaan mee. */
export function inspraakPrompt(zin: string, c: InspraakContext, spreker: string): string {
  const dag = DAGEN[new Date(`${c.vandaag}T12:00:00Z`).getUTCDay()]
  return `Je zet een ingesproken werkopdracht om naar de velden van een formulier. ${spreker} gaf de opdracht aan een medewerker van ons bureau (NextGen Agency: NextGenMedia voor content en marketing, NextGenSolutions voor software en AI).

Vandaag is ${dag} ${c.vandaag}. Reken "vrijdag", "volgende week", "over twee weken" uit vanaf vandaag (de eerstvolgende zulke dag).

Medewerkers die een opdracht kunnen krijgen (naam · functie):
${c.medewerkers.map((m) => `- ${m.naam}${m.functie ? ` · ${m.functie}` : ''}`).join('\n') || '- (geen)'}

Klanten (enkel kiezen als de spreker er duidelijk een noemt):
${c.klanten.slice(0, 500).map((k) => `- ${k.naam}`).join('\n')}

Geef UITSLUITEND geldige JSON:
{
  "titel": "korte titel, wat er moet gebeuren (max 80 tekens), bv. Drie AI-video-ideeën voor PeppedUp",
  "medewerkers": ["voornaam of naam zoals gehoord"],
  "klant": "naam zoals in de lijst of zoals gehoord, of null",
  "start": "YYYY-MM-DD of null",
  "deadline_dag": "YYYY-MM-DD of null",
  "deadline_uur": "HH:MM of null (zonder uur gezegd: null)",
  "geschatte_uren": getal of null,
  "prioriteit": "laag | normaal | hoog | dringend",
  "briefing": "de briefing voor de medewerker, in de jij-vorm",
  "doel": "waarom en voor wie, of null",
  "deliverables": "wat ze opleveren (formaten, aantallen), of null",
  "werkwijze": "hoe ze het aanpakken, waarop letten, wie contacteren, of null",
  "interne_notitie": "wat de medewerker niet mag zien (bedragen, prijzen, marges, interne afspraken), of null",
  "fases": [{ "naam": "korte naam", "deadline": "YYYY-MM-DD of null" }],
  "taken": [{ "titel": "concrete taak", "fase": index in fases (0 = eerste) of null, "deadline": "YYYY-MM-DD of null" }],
  "links": [{ "titel": "waarover", "url": "enkel een adres dat letterlijk in de tekst staat" }],
  "opmerking": "wat onduidelijk was of ontbreekt (één zin), of null"
}

Regels:
- Verzin niets. Wat niet gezegd is, blijft null of een lege lijst. Geen data, uren, aantallen of namen die niet gezegd zijn.
- Schrijf zoals de spreker praat: gewone, directe taal, geen marketingtaal, niet opsmukken. Hou zijn woorden en zijn toon. Begroeting en afsluiter ("groetjes", "dank je") horen niet in de briefing.
- Briefing: duidelijke alinea's en waar het helpt een lijstje met "- ". Alles wat de medewerker moet weten om te starten.
- Bedragen, prijzen, budgetten van de klant en marges NOOIT in briefing, doel, deliverables, werkwijze, fases of taken: enkel in interne_notitie.
- Fases enkel als de spreker stappen of tussentijdse momenten noemt. Taken enkel als er concrete deeltaken zijn.
- Een deadline zonder uur: deadline_uur null. "Einde van de dag" = 17:00. "'s middags" = 12:00.
- prioriteit: "dringend" bij dringend, asap, zo snel mogelijk; "hoog" bij belangrijk of voorrang; anders "normaal".

Ingesproken tekst:
"""
${zin}
"""`
}

/** Wat de AI teruggaf nakijken. Geen titel = geen voorstel. */
export function leesInspraakVoorstel(ruw: unknown, c: InspraakContext, zin: string): InspraakVoorstel | null {
  if (!ruw || typeof ruw !== 'object') return null
  const r = ruw as Record<string, unknown>
  const titel = tekst(r.titel, 200)?.replace(/\s+/g, ' ')
  if (!titel || titel.length < 3) return null

  const ids: string[] = []
  const nietGevonden: string[] = []
  for (const n of Array.isArray(r.medewerkers) ? r.medewerkers : []) {
    if (typeof n !== 'string' || !n.trim()) continue
    const id = zoekMedewerker(n, c.medewerkers)
    if (id) { if (!ids.includes(id)) ids.push(id) } else if (!nietGevonden.includes(n.trim())) nietGevonden.push(n.trim().slice(0, 60))
  }
  const klantNaam = tekst(r.klant, 120)
  const clientId = klantNaam ? zoekKlant(klantNaam, c.klanten) : null

  let start = datum(r.start, c.vandaag)
  const deadlineDag = datum(r.deadline_dag, c.vandaag)
  if (start && deadlineDag && start > deadlineDag) start = null
  const urenRuw = typeof r.geschatte_uren === 'number' ? r.geschatte_uren : Number(String(r.geschatte_uren ?? '').replace(',', '.'))
  const uren = Number.isFinite(urenRuw) && urenRuw > 0 && urenRuw <= 2000 ? Math.round(urenRuw * 4) / 4 : null
  const prioriteit = (['laag', 'normaal', 'hoog', 'dringend'] as const).find((p) => p === r.prioriteit) ?? 'normaal'

  const fases = (Array.isArray(r.fases) ? r.fases : []).map((f) => {
    const o = f && typeof f === 'object' ? f as Record<string, unknown> : {}
    const naam = tekst(o.naam, 120)?.replace(/\s+/g, ' ')
    return naam && naam.length >= 2 ? { naam, deadline: datum(o.deadline, c.vandaag) } : null
  }).filter((f): f is { naam: string; deadline: string | null } => !!f).slice(0, 20)

  const taken = (Array.isArray(r.taken) ? r.taken : []).map((t) => {
    const o = t && typeof t === 'object' ? t as Record<string, unknown> : {}
    const naam = tekst(o.titel, 200)?.replace(/\s+/g, ' ')
    if (!naam || naam.length < 2) return null
    const fi = typeof o.fase === 'number' && Number.isInteger(o.fase) && o.fase >= 0 && o.fase < fases.length ? o.fase : null
    return { titel: naam, fase: fi, deadline: datum(o.deadline, c.vandaag) }
  }).filter((t): t is { titel: string; fase: number | null; deadline: string | null } => !!t).slice(0, 40)

  // Links: enkel adressen die letterlijk in de tekst staan (de AI verzint er nooit één).
  const inTekst = linksUitTekst(zin)
  const vanAi = controleerLinks(r.links).filter((l) => inTekst.some((t) => t.url === l.url))
  const links = controleerLinks([...vanAi, ...inTekst])

  return {
    titel, personeel_ids: ids, nietGevonden,
    client_id: clientId, klantGehoord: klantNaam && !clientId ? klantNaam : null,
    start_op: start, deadline_dag: deadlineDag, deadline_uur: deadlineDag ? uur(r.deadline_uur) : null,
    geschatte_uren: uren, prioriteit,
    briefing: tekst(r.briefing, 40_000), doel: tekst(r.doel, 4000), deliverables: tekst(r.deliverables, 4000), werkwijze: tekst(r.werkwijze, 8000),
    interne_notitie: tekst(r.interne_notitie, 4000),
    fases, taken, links,
    opmerking: tekst(r.opmerking, 300),
  }
}
