/**
 * Kosten die een kleine BV meestal heeft, als voorstel voor de financiële
 * planning (24 dec 2026, op vraag). Bedragen zijn een raming aan de ruime kant,
 * excl. btw; wie toevoegt, ziet ze in het gewone kostenformulier en past ze aan.
 * Niets wordt vanzelf toegevoegd.
 *
 * Bronnen (december 2026):
 * - Boekhouder voor een BV: € 165 tot € 450 per maand, jaarrekening en aangiften
 *   vaak inbegrepen; € 2.000 tot € 4.000 per jaar (Bobex, Billy).
 * - Neerlegging jaarrekening bij de Nationale Bank 2026, micromodel: € 67 in XBRL,
 *   € 137,30 als pdf (Forum for the Future, tarieven 2026).
 * - Vennootschapsbijdrage 2026: € 409,30 (zelfde als Boekhouding & Fiscaal).
 * - Aansprakelijkheid voor bedrijven: gemiddeld € 400 tot € 1.000 per jaar (Bobex, HelloSafe).
 */

export type KostFreq = 'monthly' | 'quarterly' | 'annual'

export type KostSuggestie = {
  key: string
  naam: string
  categorie: string
  /** Raming excl. btw per keer; null = zelf in te vullen (hangt te veel af van jullie). */
  bedrag: number | null
  /** recurring = abonnement (per maand, kwartaal of jaar), one_time = één keer. */
  type: 'recurring' | 'one_time'
  freq: KostFreq
  btw: number
  uitleg: string
  /** Woorden waaraan we herkennen dat de kost er al staat (in de naam). */
  herken: string[]
}

export const KOST_SUGGESTIES: KostSuggestie[] = [
  { key: 'boekhouder', naam: 'Boekhouder: boekhouding en btw-aangiften', categorie: 'Boekhouding & Juridisch', bedrag: 300, type: 'recurring', freq: 'monthly', btw: 21,
    uitleg: 'Voor een BV meestal € 165 tot € 450 per maand. Zit de jaarafsluiting in hetzelfde forfait, voeg die hieronder dan niet apart toe.', herken: ['boekhoud', 'accountant', 'carmans'] },
  { key: 'jaarafsluiting', naam: 'Jaarafsluiting, jaarrekening en aangifte vennootschapsbelasting', categorie: 'Boekhouding & Juridisch', bedrag: 2000, type: 'recurring', freq: 'annual', btw: 21,
    uitleg: 'Wat de boekhouder rekent voor het afsluiten van het boekjaar, als het niet in het maandforfait zit. Telt verdeeld over de maanden.', herken: ['jaarafsluit', 'jaarrekening', 'afsluiting'] },
  { key: 'nbb', naam: 'Neerlegging jaarrekening (Nationale Bank)', categorie: 'Boekhouding & Juridisch', bedrag: 137.3, type: 'recurring', freq: 'annual', btw: 0,
    uitleg: '€ 67 als de boekhouder ze in XBRL neerlegt, € 137,30 als pdf (tarief 2026, micromodel).', herken: ['neerlegging', 'nationale bank', 'nbb', 'balanscentrale'] },
  { key: 'vbijdrage', naam: 'Vennootschapsbijdrage (sociaal verzekeringsfonds)', categorie: 'Boekhouding & Juridisch', bedrag: 409.3, type: 'recurring', freq: 'annual', btw: 0,
    uitleg: '€ 409,30 per jaar (2026). Mogelijk vrijgesteld de eerste drie jaar: zie Belastingen.', herken: ['vennootschapsbijdrage'] },
  { key: 'verzekering', naam: 'Verzekering burgerlijke en beroepsaansprakelijkheid', categorie: 'Verzekeringen', bedrag: 1000, type: 'recurring', freq: 'annual', btw: 0,
    uitleg: 'Meestal € 400 tot € 1.000 per jaar. Op een premie staat geen btw maar een taks, die zit in het bedrag.', herken: ['aansprakelijk', 'verzekering'] },
  { key: 'bestuurders', naam: 'Verzekering bestuurdersaansprakelijkheid', categorie: 'Verzekeringen', bedrag: null, type: 'recurring', freq: 'annual', btw: 0,
    uitleg: 'Niet verplicht. De premie hangt af van de dekking: vraag een offerte en vul het bedrag in.', herken: ['bestuurders'] },
  { key: 'bank', naam: 'Bankkosten zakelijke rekening', categorie: 'Bankkosten', bedrag: 25, type: 'recurring', freq: 'monthly', btw: 0,
    uitleg: 'Rekening, kaarten en betalingen. Pas aan naar jullie bank.', herken: ['bank'] },
  { key: 'software', naam: 'Software en licenties', categorie: 'Software & Tools', bedrag: 300, type: 'recurring', freq: 'monthly', btw: 21,
    uitleg: 'Alles samen: Google Workspace, Adobe, Metricool, Supabase, Vercel, Recommand, Clearfacts …', herken: ['software', 'licentie'] },
  { key: 'huur', naam: 'Huur kantoor', categorie: 'Kantoor & Huur', bedrag: 600, type: 'recurring', freq: 'monthly', btw: 21,
    uitleg: 'Kantoor op Corda Campus, met wat erbij hoort.', herken: ['huur', 'kantoor'] },
  { key: 'telecom', naam: 'Telefoon en internet', categorie: 'Software & Tools', bedrag: 100, type: 'recurring', freq: 'monthly', btw: 21,
    uitleg: 'Gsm-abonnementen en internet.', herken: ['telefoon', 'internet', 'gsm', 'proximus', 'telenet'] },
  { key: 'mobiliteit', naam: 'Verplaatsing en wagen', categorie: 'Verplaatsing', bedrag: null, type: 'recurring', freq: 'monthly', btw: 21,
    uitleg: 'Brandstof, laden, parking, leasing of kilometervergoeding: vul jullie eigen raming in.', herken: ['wagen', 'auto', 'brandstof', 'leasing', 'parking', 'verplaatsing'] },
  { key: 'marketing', naam: 'Marketing en advertenties', categorie: 'Marketing & Advertenties', bedrag: null, type: 'recurring', freq: 'monthly', btw: 21,
    uitleg: 'Eigen advertenties, drukwerk, events: vul het budget in dat jullie willen uitgeven.', herken: ['marketing', 'advertent', 'reclame'] },
  { key: 'restaurant', naam: 'Restaurant en receptie', categorie: 'Overig', bedrag: null, type: 'recurring', freq: 'monthly', btw: 0,
    uitleg: 'Etentjes met klanten en recepties (fiscaal maar 69% aftrekbaar, btw niet terug).', herken: ['restaurant', 'receptie'] },
  { key: 'materiaal', naam: 'Materiaal en apparatuur', categorie: 'Materiaal & Apparatuur', bedrag: null, type: 'recurring', freq: 'annual', btw: 21,
    uitleg: 'Laptops, camera\'s, lenzen: wat jullie per jaar denken te kopen.', herken: ['materiaal', 'apparatuur', 'laptop', 'camera'] },
  { key: 'juridisch', naam: 'Juridisch advies en notaris', categorie: 'Boekhouding & Juridisch', bedrag: null, type: 'one_time', freq: 'annual', btw: 21,
    uitleg: 'Enkel als er iets verandert (statuten, aandelen, contracten): een publicatie in het Staatsblad kost rond € 170.', herken: ['notaris', 'jurist', 'advocaat', 'juridisch', 'staatsblad'] },
]

const klein = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

/** Staat deze kost er al (zelfde naam, of een herkenningswoord in de naam en dezelfde categorie)? */
export function alToegevoegd(s: KostSuggestie, kosten: { name?: string | null; category?: string | null }[]): boolean {
  return kosten.some((k) => {
    const naam = klein(String(k.name ?? ''))
    if (!naam) return false
    if (naam === klein(s.naam)) return true
    return String(k.category ?? '') === s.categorie && s.herken.some((w) => naam.includes(klein(w)))
  })
}
