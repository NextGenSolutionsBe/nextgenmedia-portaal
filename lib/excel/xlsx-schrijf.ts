import 'server-only'
import { writeZip } from '@/lib/zip'
import {
  type Werkmap, type Blad, type Cel, type Stijl, type Basiswaarde,
  layoutVan, kopRijen, kolomLetter, veiligeBladnaam,
} from './spec'

/**
 * Schrijft een Werkmap (lib/excel/spec.ts) naar een echt .xlsx-bestand —
 * ZONDER externe bibliotheek, om dezelfde reden als de lezer in lib/xlsx-kern.ts:
 * de gangbare pakketten slepen bekende kwetsbaarheden mee, en een .xlsx is
 * in de kern een ZIP met een handvol XML-bestanden.
 *
 * Wat de opsteller krijgt:
 *  - echte getallen, datums en formules (Excel herrekent bij openen);
 *  - Belgische notatie via celopmaak (€ 1.234,56 · 12,5% · 14/09/2026);
 *  - huisstijl: koppen op het gele accent (#fff848), titels vet, totalen
 *    met een lijn erboven — sober, leesbaar;
 *  - bevroren koprijen, filterknoppen op de eerste tabel, kolombreedtes
 *    op maat van de inhoud.
 */

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// ── XML-hulpjes ──────────────────────────────────────────────────────────────

function x(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // Besturingstekens zijn niet toegestaan in XML 1.0.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}

// ── Stijlen (index in cellXfs van styles.xml) ────────────────────────────────

const S = {
  standaard: 0, tekst: 1, getal: 2, aantal: 3, euro: 4, pct: 5, datum: 6, uren: 7,
  totaal: 8, totaal_euro: 9, totaal_pct: 10, totaal_getal: 11, totaal_aantal: 12, totaal_uren: 13,
  kop: 14, titel: 15, subtitel: 16, label: 17, leeg: 18, kopRechts: 19,
} as const

const NUMERIEK: Set<Stijl> = new Set(['getal', 'aantal', 'euro', 'pct', 'uren', 'totaal_euro', 'totaal_pct', 'totaal_getal', 'totaal_aantal', 'totaal_uren'])
const RECHTS: Set<Stijl> = new Set([...NUMERIEK, 'datum'])

function stijlIndex(stijl: Stijl | undefined): number {
  return stijl ? S[stijl] : S.standaard
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="6">
    <numFmt numFmtId="164" formatCode="&quot;€ &quot;#,##0.00;[Red]&quot;-€ &quot;#,##0.00"/>
    <numFmt numFmtId="165" formatCode="0.0%;[Red]-0.0%"/>
    <numFmt numFmtId="166" formatCode="dd/mm/yyyy"/>
    <numFmt numFmtId="167" formatCode="#,##0.00;[Red]-#,##0.00"/>
    <numFmt numFmtId="168" formatCode="#,##0;[Red]-#,##0"/>
    <numFmt numFmtId="169" formatCode="0.00&quot; u&quot;"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>
    <font><i/><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FF111111"/><name val="Calibri"/><family val="2"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF848"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left/><right/><top/><bottom style="thin"><color rgb="FF111111"/></bottom><diagonal/></border>
    <border><left/><right/><top style="thin"><color rgb="FF111111"/></top><bottom style="double"><color rgb="FF111111"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="20">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="169" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="165" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="167" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="168" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="169" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left"/></xf>
    <xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

// ── Waarden → celinhoud ──────────────────────────────────────────────────────

/** YYYY-MM-DD → Excel-serienummer (dagen sinds 30/12/1899). */
function datumSerie(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (!m) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  if (!Number.isFinite(ms)) return null
  return Math.round((ms - Date.UTC(1899, 11, 30)) / 86_400_000)
}

type Uitgewerkt = { xml: string; breedte: number }

/** Eén cel naar XML. `kolomStijl` geldt als de cel zelf geen stijl heeft. */
function celXml(ref: string, cel: Cel, kolomStijl: Stijl | undefined, rij: { R: number; R1: number; R2: number }, vasteStijl?: number): Uitgewerkt {
  let waarde: Basiswaarde
  let formule: string | null = null
  let stijl: Stijl | undefined = kolomStijl
  if (cel !== null && typeof cel === 'object') {
    if ('f' in cel) { formule = cel.f; waarde = cel.v ?? null } else { waarde = cel.v }
    if (cel.stijl) stijl = cel.stijl
  } else {
    waarde = cel
  }
  const s = vasteStijl ?? stijlIndex(stijl)

  if (formule) {
    const f = formule.replace(/^=/, '')
      .replace(/\{R1\}/g, String(rij.R1)).replace(/\{R2\}/g, String(rij.R2)).replace(/\{R\}/g, String(rij.R))
    // Gecachte waarde meegeven waar we ze kennen: dan toont ook een viewer
    // zonder rekenmotor het juiste cijfer. Excel herrekent bij openen.
    if (typeof waarde === 'number' && Number.isFinite(waarde)) {
      return { xml: `<c r="${ref}" s="${s}"><f>${x(f)}</f><v>${waarde}</v></c>`, breedte: 12 }
    }
    if (typeof waarde === 'string' && waarde) {
      return { xml: `<c r="${ref}" s="${s}" t="str"><f>${x(f)}</f><v>${x(waarde)}</v></c>`, breedte: waarde.length }
    }
    return { xml: `<c r="${ref}" s="${s}"><f>${x(f)}</f></c>`, breedte: 12 }
  }

  if (waarde === null || waarde === undefined || waarde === '') {
    return { xml: `<c r="${ref}" s="${s}"/>`, breedte: 0 }
  }
  if (typeof waarde === 'boolean') {
    return { xml: `<c r="${ref}" s="${s}" t="b"><v>${waarde ? 1 : 0}</v></c>`, breedte: 5 }
  }
  if (typeof waarde === 'number') {
    if (!Number.isFinite(waarde)) return { xml: `<c r="${ref}" s="${s}"/>`, breedte: 0 }
    return { xml: `<c r="${ref}" s="${s}"><v>${waarde}</v></c>`, breedte: Math.max(6, String(Math.round(waarde)).length + 5) }
  }
  const tekst = String(waarde)
  if (stijl === 'datum') {
    const serie = datumSerie(tekst)
    if (serie !== null) return { xml: `<c r="${ref}" s="${s}"><v>${serie}</v></c>`, breedte: 11 }
  }
  // Getal-als-tekst uit de databank ("150.00") in een numerieke kolom: als getal schrijven.
  if (stijl && NUMERIEK.has(stijl) && /^-?\d+(\.\d+)?$/.test(tekst)) {
    return { xml: `<c r="${ref}" s="${s}"><v>${Number(tekst)}</v></c>`, breedte: tekst.length + 4 }
  }
  const langste = tekst.split('\n').reduce((m, r) => Math.max(m, r.length), 0)
  return { xml: `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(tekst)}</t></is></c>`, breedte: langste }
}

// ── Eén blad ─────────────────────────────────────────────────────────────────

function bladXml(werkmap: Werkmap, blad: Blad, aangemaakt: string): string {
  const rijen: string[] = []
  const breedtes: number[] = []
  const noteer = (kol: number, b: number) => { breedtes[kol] = Math.max(breedtes[kol] ?? 0, b) }
  let rijNr = 0
  const rij = (cellen: { cel: Cel; stijl?: Stijl; vast?: number; kol?: number }[], telBreedte = true) => {
    rijNr++
    const R = { R: rijNr, R1: rijNr, R2: rijNr }
    const xmls = cellen.map((c, i) => {
      const kol = c.kol ?? i
      const uit = celXml(`${kolomLetter(kol)}${rijNr}`, c.cel, c.stijl, R, c.vast)
      if (telBreedte) noteer(kol, uit.breedte)
      return uit.xml
    })
    rijen.push(`<row r="${rijNr}">${xmls.join('')}</row>`)
  }

  // Kop van het blad: titel, herkomst, toelichting, filters.
  rij([{ cel: blad.titel, vast: S.titel }], false)
  rij([{ cel: `${werkmap.titel} · ${werkmap.bron ?? 'NextGenMedia portaal'} · aangemaakt op ${aangemaakt}`, vast: S.subtitel }], false)
  for (const t of blad.toelichting ?? []) rij([{ cel: t, vast: S.subtitel }], false)
  for (const f of blad.filters ?? werkmap.filters ?? []) rij([{ cel: `Filter · ${f.label}:`, vast: S.label }, { cel: f.waarde, vast: S.tekst }], false)
  rij([{ cel: null }], false)
  if (rijNr !== kopRijen(werkmap, blad)) throw new Error(`Layoutfout op blad "${blad.naam}": kop is ${rijNr} rijen, verwacht ${kopRijen(werkmap, blad)}.`)

  const layout = layoutVan(werkmap, blad)
  let autoFilter: string | null = null
  let bevriesTot: number | null = null

  blad.blokken.forEach((blok, bi) => {
    const L = layout[bi]
    if (rijNr + 1 !== L.startRij) throw new Error(`Layoutfout op blad "${blad.naam}", blok ${bi + 1}: rij ${rijNr + 1} ≠ ${L.startRij}.`)

    if (blok.soort === 'tabel') {
      if (blok.titel) rij([{ cel: blok.titel, vast: S.label }], false)
      rij(blok.kolommen.map((k, i) => ({ cel: k.kop, vast: k.stijl && RECHTS.has(k.stijl) ? S.kopRechts : S.kop, kol: i })))
      const kopRij = rijNr
      if (bevriesTot === null) bevriesTot = kopRij
      const laatsteKolom = kolomLetter(Math.max(0, blok.kolommen.length - 1))
      const R1 = kopRij + 1
      const R2 = kopRij + Math.max(1, blok.rijen.length)
      if (blok.rijen.length === 0) {
        rij([{ cel: blok.leeg ?? 'Geen gegevens voor deze selectie.', vast: S.leeg }], false)
      } else {
        for (const r of blok.rijen) {
          rijNr++
          const cellen = blok.kolommen.map((k, i) => {
            const uit = celXml(`${kolomLetter(i)}${rijNr}`, r[i] ?? null, k.stijl, { R: rijNr, R1, R2 })
            noteer(i, uit.breedte)
            return uit.xml
          })
          rijen.push(`<row r="${rijNr}">${cellen.join('')}</row>`)
        }
      }
      if (blok.filter !== false && !autoFilter && blok.rijen.length > 0) autoFilter = `A${kopRij}:${laatsteKolom}${R2}`
      if (blok.totaal) {
        rijNr++
        const cellen = blok.kolommen.map((k, i) => {
          const cel = blok.totaal![i] ?? null
          // Totaalrij: altijd de "totaal"-variant van de kolomstijl, tenzij de cel zelf iets zegt.
          const basis: Stijl = k.stijl && NUMERIEK.has(k.stijl) ? (`totaal_${k.stijl.replace(/^totaal_/, '')}` as Stijl) : 'totaal'
          const eigen = cel !== null && typeof cel === 'object' && cel.stijl ? cel.stijl : basis
          const uit = celXml(`${kolomLetter(i)}${rijNr}`, cel, eigen, { R: rijNr, R1, R2 }, stijlIndex(eigen))
          noteer(i, uit.breedte)
          return uit.xml
        })
        rijen.push(`<row r="${rijNr}">${cellen.join('')}</row>`)
      }
      rij([{ cel: null }], false)
      blok.kolommen.forEach((k, i) => noteer(i, k.breedte ?? Math.min(40, k.kop.length + 2)))
    } else if (blok.soort === 'kpis') {
      if (blok.titel) rij([{ cel: blok.titel, vast: S.label }], false)
      if (bevriesTot === null) bevriesTot = kopRijen(werkmap, blad)
      for (const it of blok.items) {
        rijNr++
        const R = { R: rijNr, R1: rijNr, R2: rijNr }
        const a = celXml(`A${rijNr}`, it.label, undefined, R, S.label)
        const b = celXml(`B${rijNr}`, it.waarde, it.stijl, R)
        const c = it.toelichting ? celXml(`C${rijNr}`, it.toelichting, undefined, R, S.subtitel) : null
        noteer(0, a.breedte); noteer(1, b.breedte)
        rijen.push(`<row r="${rijNr}">${a.xml}${b.xml}${c?.xml ?? ''}</row>`)
      }
      rij([{ cel: null }], false)
    } else {
      if (blok.titel) rij([{ cel: blok.titel, vast: S.label }], false)
      for (const t of blok.regels) rij([{ cel: t, vast: S.tekst }], false)
      rij([{ cel: null }], false)
    }
    if (rijNr + 1 !== L.volgendeRij) throw new Error(`Layoutfout op blad "${blad.naam}", blok ${bi + 1}: eindigt op ${rijNr + 1}, verwacht ${L.volgendeRij}.`)
  })

  const cols = breedtes.map((b, i) => {
    const w = Math.min(60, Math.max(9, Math.ceil((b || 8) * 1.1) + 2))
    return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`
  }).join('')
  const bevries = bevriesTot ?? kopRijen(werkmap, blad)
  const sheetView = `<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${bevries}" topLeftCell="A${bevries + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${bevries + 1}" sqref="A${bevries + 1}"/></sheetView></sheetViews>`

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><outlinePr summaryBelow="1"/><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${kolomLetter(Math.max(0, breedtes.length - 1))}${Math.max(1, rijNr)}"/>
${sheetView}
<sheetFormatPr defaultRowHeight="15"/>
${cols ? `<cols>${cols}</cols>` : ''}
<sheetData>${rijen.join('')}</sheetData>
${autoFilter ? `<autoFilter ref="${autoFilter}"/>` : ''}
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`
}

// ── De werkmap ───────────────────────────────────────────────────────────────

export type GeschrevenWerkmap = { buffer: Buffer; bestandsnaam: string; mime: string }

function bestandsnaam(basis: string, nu: Date): string {
  const schoon = basis.replace(/[^\p{L}\p{N}_\- ]/gu, '').trim().replace(/\s+/g, '_') || 'Export'
  const d = `${nu.getFullYear()}-${String(nu.getMonth() + 1).padStart(2, '0')}-${String(nu.getDate()).padStart(2, '0')}`
  return `${schoon}_${d}.xlsx`
}

export function schrijfWerkmap(werkmap: Werkmap, nu: Date = new Date()): GeschrevenWerkmap {
  if (!werkmap.bladen.length) throw new Error('Een export heeft minstens één blad nodig.')
  const aangemaakt = nu.toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })

  // Unieke, veilige bladnamen.
  const namen = new Set<string>()
  const bladen = werkmap.bladen.map((b) => {
    let naam = veiligeBladnaam(b.naam)
    let n = 2
    while (namen.has(naam.toLowerCase())) { const basis = veiligeBladnaam(b.naam).slice(0, 28); naam = `${basis} ${n++}` }
    namen.add(naam.toLowerCase())
    return { ...b, naam }
  })
  const werk = { ...werkmap, bladen }

  const sheets = bladen.map((b, i) => ({ id: i + 1, naam: b.naam, xml: bladXml(werk, b, aangemaakt) }))

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((s) => `<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<workbookPr date1904="0"/>
<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000"/></bookViews>
<sheets>${sheets.map((s) => `<sheet name="${x(s.naam)}" sheetId="${s.id}" r:id="rId${s.id}"/>`).join('')}</sheets>
<calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((s) => `<Relationship Id="rId${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`).join('\n')}
<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`

  const iso = nu.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${x(werkmap.titel)}</dc:title><dc:creator>NextGenMedia portaal</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified>
</cp:coreProperties>`
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>NextGenMedia portaal</Application></Properties>`

  const buffer = writeZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'docProps/core.xml', data: core },
    { name: 'docProps/app.xml', data: app },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((s) => ({ name: `xl/worksheets/sheet${s.id}.xml`, data: s.xml })),
  ], nu)

  return { buffer, bestandsnaam: bestandsnaam(werkmap.bestandsnaam, nu), mime: XLSX_MIME }
}
