// De pure kern van de .xlsx-lezer: XML → cellen. GEEN 'server-only', geen
// imports — dit is louter tekstverwerking en moet los testbaar zijn.
//
// Die testbaarheid is geen luxe. Deze code had een bug die maandenlang stil
// data verminkte: een lege cel MET opmaak wordt door Excel zelfsluitend
// geschreven (<c r="C2" s="3"/>), en de celregex met een gulzige [^>]* at de
// slash op, waarna het alternatief ">" meteen matchte en de VOLGENDE cel als
// binnenkant werd ingeslikt. Gevolg: bedrijfsnamen vielen weg en er doken kale
// indexcijfers op in telefoon- en e-mailkolommen — bewezen op de echte lijstbestanden.
//
// De fix: kijken naar het EERSTE ">" na de naam. Staat daar "/>", dan is de cel
// leeg en kan ze nooit haar buurman opslokken. Veilig, want attribuutwaarden
// bevatten geen ">": het eerste is altijd het echte einde van de tag.

export type Rij = { cellen: string[]; verborgen: boolean }

const XML_ENTITIES: Record<string, string> = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'",
}

export function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m] ?? m)
}

/** Kolomletters → index. 'A' = 0, 'Z' = 25, 'AA' = 26. */
export function colIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, '')
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/**
 * De stukken tussen een openingstag en de eerstvolgende sluittag. Bewust geen patroon
 * als <x>([\s\S]*?)</x>: ontbreken de sluittags, dan leest dat vanaf elke openingstag
 * opnieuw tot het einde en staat de server minutenlang te rekenen.
 */
export function stukkenTussen(xml: string, open: RegExp, sluit: string): string[] {
  const uit: string[] = []
  const zoek = new RegExp(open.source, 'g')
  for (let m = zoek.exec(xml); m; m = zoek.exec(xml)) {
    const begin = m.index + m[0].length
    const eind = xml.indexOf(sluit, begin)
    if (eind < 0) break
    uit.push(xml.slice(begin, eind))
    zoek.lastIndex = eind + sluit.length
  }
  return uit
}

/**
 * Elementen met hun attributen, ook zelfsluitende (<c r="C2"/>), even zuinig gelezen. Eén voor
 * één, zodat er nooit miljoenen tegelijk in het geheugen staan.
 */
function* elementen(xml: string, naam: 'row' | 'c'): Generator<{ attrs: string; inhoud: string }> {
  const zoek = new RegExp(`<${naam}\\b`, 'g')
  const sluit = `</${naam}>`
  let geenSluittag = false
  for (let m = zoek.exec(xml); m; m = zoek.exec(xml)) {
    const begin = m.index + m[0].length
    const punt = xml.indexOf('>', begin)
    if (punt < 0) break
    if (punt > begin && xml[punt - 1] === '/') {
      yield { attrs: xml.slice(begin, punt - 1), inhoud: '' }
      zoek.lastIndex = punt + 1
      continue
    }
    const eind = geenSluittag ? -1 : xml.indexOf(sluit, punt + 1)
    if (eind < 0) { geenSluittag = true; zoek.lastIndex = punt + 1; continue }
    yield { attrs: xml.slice(begin, punt), inhoud: xml.slice(punt + 1, eind) }
    zoek.lastIndex = eind + sluit.length
  }
}

const TEKST = /<t\b[^<>]*>/
const teksten = (xml: string) => stukkenTussen(xml, TEKST, '</t>').map(decodeXml).join('')
const waardeUit = (xml: string) => stukkenTussen(xml, /<v>/, '</v>')[0] ?? ''

/** Zoveel cellen (lege ertussen meegeteld) lezen we hoogstens: een rij met enkel kolom XFD maakt er al 16.384. */
export const MAX_CELLEN = 5_000_000
/** Meer rijen kent Excel niet. */
const MAX_RIJEN = 1_048_576

/** De gedeelde tekstentabel: cellen met t="s" verwijzen hiernaar met een index. */
export function readSharedStrings(xml: string): string[] {
  // Eén <si> kan meerdere <t>-stukken hebben (bij gemengde opmaak); die horen
  // aan elkaar geplakt te worden tot één waarde.
  return stukkenTussen(xml, /<si\b[^<>]*>/, '</si>').map(teksten)
}

/**
 * Werkblad-XML → rijen met celwaarden, inclusief of de rij in Excel verborgen
 * is. Verborgen rijen ontstaan door een actief filter of handmatig verbergen;
 * de AANROEPER beslist wat daarmee gebeurt — bij een leadimport wil je ze niet
 * stilletjes meenemen, want de gebruiker ziet ze in Excel ook niet.
 */
export function readSheet(xml: string, shared: string[], ruimte = { cellen: MAX_CELLEN }): Rij[] {
  const rows: Rij[] = []
  const tel = (n: number) => {
    ruimte.cellen -= n
    if (ruimte.cellen < 0 || rows.length >= MAX_RIJEN) throw new Error('Dit werkblad is te groot om te lezen.')
  }

  // OOK HIER telt de zelfsluitende vorm. Excel schrijft een rij die wel opmaak
  // maar geen cellen heeft als <row r="2" ht="15"/> — vroeger slokte die de
  // VOLGENDE rij op, waardoor zichtbare rijen als verborgen telden en andersom. Zelfde bugklasse als bij de cellen hieronder.
  for (const { attrs: rijAttrs, inhoud } of elementen(xml, 'row')) {
    const verborgen = /hidden="1"/.test(rijAttrs)
    const cells: string[] = []
    tel(1)
    for (const { attrs, inhoud: inner } of elementen(inhoud, 'c')) {
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1]
      const type = /t="([^"]+)"/.exec(attrs)?.[1] ?? 'n'

      let value = ''
      if (type === 's') {
        const idx = Number(waardeUit(inner))
        value = shared[idx] ?? ''
      } else if (type === 'inlineStr') {
        value = teksten(inner)
      } else {
        value = decodeXml(waardeUit(inner))
        if (type === 'b') value = value === '1' ? 'waar' : value === '0' ? 'onwaar' : value
      }

      // Lege cellen worden in xlsx overgeslagen; met de celverwijzing (r="C2")
      // zetten we de waarde alsnog in de juiste kolom.
      const at = ref ? colIndex(ref) : cells.length
      // Excel gaat tot kolom XFD (16383). Alles daarboven is een vervalst
      // bestand dat ons gigabytes aan lege cellen zou laten alloceren.
      const buiten = at > 16383 || at < 0
      tel(buiten ? 1 : Math.max(1, at + 1 - cells.length))
      if (buiten) continue
      while (cells.length < at) cells.push('')
      cells[at] = value.trim()
    }
    rows.push({ cellen: cells, verborgen })
  }
  return rows
}
