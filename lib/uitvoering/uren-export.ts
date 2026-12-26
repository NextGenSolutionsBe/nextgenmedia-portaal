/**
 * Uren als Excel (5 dec 2026): de uren op projecten van een dag, week of maand.
 * Enkel regels, geen netwerk: de periode en de werkmap (lib/excel/spec.ts).
 * Het schrijven naar .xlsx gebeurt op de server (lib/excel/xlsx-schrijf.ts).
 */
import type { Werkmap, Cel, Blad } from '@/lib/excel/spec'
import { duurTekst } from './tijd'

export type PeriodeSoort = 'dag' | 'week' | 'maand'
export const PERIODE_SOORTEN: { key: PeriodeSoort; label: string }[] = [
  { key: 'dag', label: 'Dag' }, { key: 'week', label: 'Week' }, { key: 'maand', label: 'Maand' },
]
export const isPeriodeSoort = (v: unknown): v is PeriodeSoort => v === 'dag' || v === 'week' || v === 'maand'

export type Periode = { soort: PeriodeSoort; van: string; tot: string; label: string; sleutel: string }

const isDatum = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T12:00:00Z`))
const utc = (d: string) => new Date(`${d}T12:00:00Z`)
const iso = (d: Date) => d.toISOString().slice(0, 10)
const plus = (d: string, n: number) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return iso(x) }
const lang = (d: string, opts: Intl.DateTimeFormatOptions) => utc(d).toLocaleDateString('nl-BE', { ...opts, timeZone: 'UTC' })

/** ISO-weeknummer (de week van maandag tot zondag waarin de donderdag valt). */
export function weekNummer(d: string): { jaar: number; week: number } {
  const x = utc(d)
  const dag = (x.getUTCDay() + 6) % 7 // ma = 0
  x.setUTCDate(x.getUTCDate() - dag + 3) // donderdag van die week
  const jaar = x.getUTCFullYear()
  const eersteDo = new Date(Date.UTC(jaar, 0, 4, 12))
  eersteDo.setUTCDate(eersteDo.getUTCDate() - ((eersteDo.getUTCDay() + 6) % 7) + 3)
  return { jaar, week: 1 + Math.round((x.getTime() - eersteDo.getTime()) / (7 * 86_400_000)) }
}

/** De periode rond een datum: die dag, de week (ma–zo) of de kalendermaand. Een ongeldige datum = vandaag. */
export function periodeVan(soort: PeriodeSoort, datum: string, vandaag: string): Periode {
  const d = isDatum(datum) ? datum : vandaag
  if (soort === 'dag') return { soort, van: d, tot: d, label: lang(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), sleutel: d }
  if (soort === 'week') {
    const van = plus(d, -((utc(d).getUTCDay() + 6) % 7))
    const tot = plus(van, 6)
    const { jaar, week } = weekNummer(van)
    const zelfdeMaand = van.slice(0, 7) === tot.slice(0, 7)
    const vanTekst = zelfdeMaand ? String(utc(van).getUTCDate()) : lang(van, { day: 'numeric', month: 'long' })
    return { soort, van, tot, label: `Week ${week}: ${vanTekst} tot ${lang(tot, { day: 'numeric', month: 'long', year: 'numeric' })}`, sleutel: `${jaar}-week-${String(week).padStart(2, '0')}` }
  }
  const van = `${d.slice(0, 7)}-01`
  const volgende = utc(van); volgende.setUTCMonth(volgende.getUTCMonth() + 1)
  const tot = plus(iso(volgende), -1)
  const label = lang(van, { month: 'long', year: 'numeric' })
  return { soort, van, tot, label: label.charAt(0).toUpperCase() + label.slice(1), sleutel: d.slice(0, 7) }
}

/** Eén urenregel zoals ze in de Excel komt. `minuten` van een lopende timer = tot nu. */
export type ExportRegel = {
  datum: string; wie: string; klant: string | null; project: string; bedrijf: string
  start_op: string | null; eind_op: string | null; minuten: number
  notitie: string | null; factureerbaar: boolean; bron: 'timer' | 'hand'; lopend: boolean; opFactuur: boolean
  /** Per uur of vaste prijs (projecten van Solutions, 13 dec 2026); leeg = niet van toepassing. */
  facturatie?: 'uren' | 'vast' | null
}

const BEDRIJF: Record<string, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }
const uren = (minuten: number) => Math.round((minuten / 60) * 100) / 100
const klok = (isoTijd: string | null) => !isoTijd ? '' : new Date(isoTijd).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })
const hoe = (r: ExportRegel) => (r.lopend ? 'Timer (loopt nog)' : r.bron === 'timer' ? 'Timer' : 'Met de hand')
const FACTURATIE: Record<string, string> = { uren: 'Per uur', vast: 'Vaste prijs' }
const projectNaam = (r: Pick<ExportRegel, 'klant' | 'project'>) => (r.klant && r.klant !== r.project ? `${r.klant} · ${r.project}` : r.project)

/** Optellen per sleutel, in volgorde van de eerste keer. */
function perSleutel<T extends string>(regels: ExportRegel[], sleutel: (r: ExportRegel) => T): { sleutel: T; minuten: number; regels: number }[] {
  const m = new Map<T, { sleutel: T; minuten: number; regels: number }>()
  for (const r of regels) {
    const k = sleutel(r)
    const g = m.get(k) ?? { sleutel: k, minuten: 0, regels: 0 }
    g.minuten += r.minuten; g.regels++
    m.set(k, g)
  }
  return [...m.values()]
}

/**
 * De werkmap: blad Uren (elke regel, met de som van de uren) en blad Overzicht
 * (totaal, per project, per dag bij een week of maand, per persoon bij iedereen).
 */
export function urenWerkmap(i: { periode: Periode; regels: ExportRegel[]; iedereen: boolean; wie: string }): Werkmap {
  const regels = i.regels.slice().sort((a, b) => a.datum.localeCompare(b.datum) || (a.start_op ?? '').localeCompare(b.start_op ?? '') || a.wie.localeCompare(b.wie, 'nl'))
  const totaal = regels.reduce((s, r) => s + r.minuten, 0)
  const zonderNotitie = regels.filter((r) => !r.notitie?.trim()).length
  const filters = [{ label: 'Periode', waarde: i.periode.label }, { label: 'Uren van', waarde: i.iedereen ? 'Iedereen' : i.wie }]
  const metFacturatie = regels.some((r) => !!r.facturatie)

  const kolommen = [
    { kop: 'Datum', stijl: 'datum' as const },
    ...(i.iedereen ? [{ kop: 'Wie' }] : []),
    { kop: 'Klant' }, { kop: 'Project' }, { kop: 'Bedrijf' },
    ...(metFacturatie ? [{ kop: 'Per uur of vaste prijs' }] : []),
    { kop: 'Van' }, { kop: 'Tot' },
    { kop: 'Uren', stijl: 'uren' as const }, { kop: 'Duur' },
    { kop: 'Wat je deed', breedte: 60 },
    { kop: 'Factureerbaar' }, { kop: 'Hoe' }, { kop: 'Op een factuur' },
  ]
  const urenKolom = String.fromCharCode(65 + kolommen.findIndex((k) => k.kop === 'Uren'))
  const rijen: Cel[][] = regels.map((r) => [
    { v: r.datum, stijl: 'datum' },
    ...(i.iedereen ? [r.wie] : []),
    r.klant ?? '', r.project, BEDRIJF[r.bedrijf] ?? r.bedrijf,
    ...(metFacturatie ? [r.facturatie ? FACTURATIE[r.facturatie] : ''] : []),
    klok(r.start_op), r.lopend ? '' : klok(r.eind_op),
    { v: uren(r.minuten), stijl: 'uren' }, duurTekst(r.minuten),
    r.notitie?.trim() ?? '',
    r.factureerbaar ? 'Ja' : 'Nee', hoe(r), r.opFactuur ? 'Ja' : 'Nee',
  ])
  const totaalRij: Cel[] = kolommen.map((k, n) => (n === 0 ? 'Totaal' : k.kop === 'Uren' ? { f: `SUM(${urenKolom}{R1}:${urenKolom}{R2})`, v: uren(totaal), stijl: 'totaal_uren' } : null))

  const urenBlad: Blad = {
    naam: 'Uren', titel: `Uren · ${i.periode.label}`,
    blokken: [{ soort: 'tabel', kolommen, rijen, totaal: regels.length ? totaalRij : undefined, leeg: 'Geen uren in deze periode.' }],
  }

  const groep = (titel: string, eerste: string, lijst: { sleutel: string; minuten: number; regels: number }[], datumKolom = false) => ({
    soort: 'tabel' as const, titel, filter: false,
    kolommen: [{ kop: eerste, ...(datumKolom ? { stijl: 'datum' as const } : {}) }, { kop: 'Uren', stijl: 'uren' as const }, { kop: 'Duur' }, { kop: 'Regels', stijl: 'aantal' as const }],
    rijen: lijst.map((g) => [datumKolom ? { v: g.sleutel, stijl: 'datum' as const } : g.sleutel, { v: uren(g.minuten), stijl: 'uren' as const }, duurTekst(g.minuten), { v: g.regels, stijl: 'aantal' as const }] as Cel[]),
    totaal: lijst.length > 1 ? ['Totaal', { f: 'SUM(B{R1}:B{R2})', v: uren(totaal), stijl: 'totaal_uren' as const }, duurTekst(totaal), { f: 'SUM(D{R1}:D{R2})', v: regels.length, stijl: 'totaal_aantal' as const }] as Cel[] : undefined,
  })
  const perProject = perSleutel(regels, projectNaam).sort((a, b) => b.minuten - a.minuten)
  const overzicht: Blad = {
    naam: 'Overzicht', titel: `Overzicht · ${i.periode.label}`,
    blokken: [
      {
        soort: 'kpis', titel: 'Samen',
        items: [
          { label: 'Uren', waarde: { v: uren(totaal), stijl: 'uren' }, toelichting: duurTekst(totaal) },
          { label: 'Regels', waarde: { v: regels.length, stijl: 'aantal' } },
          { label: 'Zonder "wat je deed"', waarde: { v: zonderNotitie, stijl: 'aantal' } },
        ],
      },
      groep('Per project', 'Project', perProject),
      ...(metFacturatie ? [groep('Per uur of vaste prijs', 'Facturatie', perSleutel(regels.filter((r) => r.facturatie), (r) => FACTURATIE[r.facturatie!]))] : []),
      ...(i.periode.soort !== 'dag' ? [groep('Per dag', 'Datum', perSleutel(regels, (r) => r.datum), true)] : []),
      ...(i.iedereen ? [groep('Per persoon', 'Wie', perSleutel(regels, (r) => r.wie).sort((a, b) => b.minuten - a.minuten))] : []),
    ],
  }

  const naamDeel = i.periode.soort === 'dag' ? i.periode.sleutel : i.periode.soort === 'week' ? i.periode.sleutel : `maand-${i.periode.sleutel}`
  return {
    bestandsnaam: `Uren_${i.iedereen ? 'team' : (i.wie.split(' ')[0] || 'mijn')}_${naamDeel}`,
    titel: `Uren · ${i.periode.label}`,
    filters,
    bron: 'NextGen Agency · Projecten',
    bladen: [urenBlad, overzicht],
  }
}
