/**
 * Verkoop bij NextGenSolutions, werking versie 3 (fase 5, 28 nov 2026). Pure
 * regels (client én server), getest in tests/werking-v3-fase5.test.ts.
 *
 * - Wie beslist: in Afspraak "Beslist deze persoon alleen?". Bij nee de naam en
 *   functie van de beslisser. Zonder antwoord kan de deal niet naar Voorstel.
 * - De tweede ja wordt getekend: de klant kiest in het auditrapport (persoonlijke
 *   link) welke workflows hij neemt en tekent. Pas dan kan de deal naar Closed
 *   Won, of met "getekend buiten de app" (mail, papier, bestelbon).
 */
import type { KlantWorkflow } from './audit'

export type Beslisser = { beslist_alleen?: boolean | null; beslisser_naam?: string | null; beslisser_functie?: string | null }

const tekst = (v: unknown, max: number) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, max) : null }

/** Het antwoord op "Beslist deze persoon alleen?" nakijken. Bij nee: naam en functie verplicht. */
export function controleerBeslisser(b: { beslist_alleen?: unknown; beslisser_naam?: unknown; beslisser_functie?: unknown }):
  { ok: true; waarde: Required<Beslisser> } | { ok: false; fout: string } {
  if (b.beslist_alleen === true) return { ok: true, waarde: { beslist_alleen: true, beslisser_naam: null, beslisser_functie: null } }
  if (b.beslist_alleen !== false) return { ok: false, fout: 'Beslist deze persoon alleen? Kies ja of nee.' }
  const naam = tekst(b.beslisser_naam, 120), functie = tekst(b.beslisser_functie, 120)
  if (!naam || naam.length < 2) return { ok: false, fout: 'Wie beslist er mee? Vul de naam in.' }
  if (!functie || functie.length < 2) return { ok: false, fout: 'Welke functie heeft de beslisser?' }
  return { ok: true, waarde: { beslist_alleen: false, beslisser_naam: naam, beslisser_functie: functie } }
}

/** Is de vraag "wie beslist" beantwoord? */
export const beslisserBeantwoord = (d: Beslisser) => d.beslist_alleen === true || (d.beslist_alleen === false && !!d.beslisser_naam?.trim() && !!d.beslisser_functie?.trim())

/** Kort, voor de kaart en het dealvenster: "Beslist alleen" of "Beslist mee: An (CFO)". */
export function beslisserTekst(d: Beslisser): string | null {
  if (d.beslist_alleen === true) return 'Beslist alleen'
  if (d.beslist_alleen === false && d.beslisser_naam) return `Beslist mee: ${d.beslisser_naam}${d.beslisser_functie ? ` (${d.beslisser_functie})` : ''}`
  return null
}

export const GETEKEND_VIA = [
  { key: 'app', label: 'In de app' },
  { key: 'mail', label: 'Per mail' },
  { key: 'papier', label: 'Op papier' },
  { key: 'bestelbon', label: 'Via een bestelbon' },
] as const
export type GetekendVia = (typeof GETEKEND_VIA)[number]['key']
export const viaLabel = (v: string | null | undefined) => GETEKEND_VIA.find((x) => x.key === v)?.label ?? null

export type RapportTekening = { rapport_getekend_op?: string | null; rapport_getekend_via?: string | null; rapport_getekend_door?: string | null }

/** Waarom kan een deal (nog) niet naar die fase? Null = het mag. Terug kan altijd; een deal die al won is, blijft won. */
export function waaromNietNaarFase(d: Beslisser & RapportTekening & { fase: string }, naar: string): string | null {
  const vooruitUitAfspraak = d.fase === 'afspraak' && ['voorstel', 'opvolgen', 'audit', 'opvolgen_rapport', 'won'].includes(naar)
  if ((naar === 'voorstel' || vooruitUitAfspraak) && !beslisserBeantwoord(d)) return 'Beslist deze persoon alleen? Vul dat eerst in (bij nee: naam en functie van de beslisser).'
  if (naar === 'won' && d.fase !== 'won' && !d.rapport_getekend_op) return 'Het auditrapport is nog niet getekend. Stuur de klant de persoonlijke link, of duid aan dat het buiten de app getekend werd.'
  return null
}

/** "Getekend buiten de app": hoe, bij een bestelbon het nummer, en welke workflows de klant neemt. */
export function controleerBuitenApp(b: { via?: unknown; bestelbon?: unknown; notitie?: unknown; workflows?: unknown }, beschikbaar: string[]):
  { ok: true; waarde: { via: Exclude<GetekendVia, 'app'>; bestelbon: string | null; notitie: string | null; workflows: string[] } } | { ok: false; fout: string } {
  const via = b.via === 'mail' || b.via === 'papier' || b.via === 'bestelbon' ? b.via : null
  if (!via) return { ok: false, fout: 'Hoe tekende de klant? Per mail, op papier of via een bestelbon.' }
  const bestelbon = tekst(b.bestelbon, 60)
  if (via === 'bestelbon' && !bestelbon) return { ok: false, fout: 'Vul het bestelbonnummer in.' }
  const keuze = controleerKeuze(b.workflows, beschikbaar)
  if (!keuze.ok) return keuze
  return { ok: true, waarde: { via, bestelbon: via === 'bestelbon' ? bestelbon : null, notitie: tekst(b.notitie, 500), workflows: keuze.workflows } }
}

/** Welke workflows neemt de klant? Minstens één, enkel uit het rapport. Zonder rapportworkflows (bv. een oude deal) mag de lijst leeg zijn. */
export function controleerKeuze(v: unknown, beschikbaar: string[]): { ok: true; workflows: string[] } | { ok: false; fout: string } {
  const lijst = [...new Set((Array.isArray(v) ? v : []).map(String))].filter((id) => beschikbaar.includes(id))
  if (beschikbaar.length && !lijst.length) return { ok: false, fout: 'Kies minstens één workflow.' }
  return { ok: true, workflows: lijst }
}

/** Het totaal van wat de klant koos (vaste prijzen, excl. btw). */
export const gekozenTotaal = (ws: Pick<KlantWorkflow, 'prijs'>[]) => Math.round(ws.reduce((s, w) => s + (w.prijs ?? 0), 0) * 100) / 100

export type RapportStand = 'niet_afgerond' | 'klaar_om_te_sturen' | 'verstuurd' | 'geopend' | 'getekend'

/** Waar staat het rapport bij de klant? */
export function rapportStand(d: { rapport_afgerond_op?: string | null; rapport_getekend_op?: string | null; rapport_geopend_op?: string | null }, verstuurd: boolean): RapportStand {
  if (d.rapport_getekend_op) return 'getekend'
  if (!d.rapport_afgerond_op) return 'niet_afgerond'
  if (d.rapport_geopend_op) return 'geopend'
  return verstuurd ? 'verstuurd' : 'klaar_om_te_sturen'
}

/** De mail met de persoonlijke link: een voorstel, altijd na te kijken en te versturen in het mailvenster. */
export function rapportMail(i: { contact: string | null; bedrijf: string; workflows: number; afzender: string | null; dagen: number }): { onderwerp: string; tekst: string; knop: string } {
  const voornaam = (i.contact ?? '').trim().split(/\s+/)[0] || ''
  return {
    onderwerp: `Auditrapport ${i.bedrijf}`,
    tekst: [
      `Hallo ${voornaam || '[voornaam]'},`,
      `Bedankt voor de audit. Via de knop vind je het rapport met ${i.workflows === 1 ? 'de workflow' : `de ${i.workflows} workflows`} die we voorstellen, met per workflow de vaste prijs.`,
      `Kies daar welke workflows je wil laten bouwen en teken onderaan. De link werkt ${i.dagen} dagen.`,
      'Vragen? Antwoord gewoon op deze mail.',
      ['Groeten,', i.afzender, 'NextGenSolutions'].filter(Boolean).join('\n'),
    ].join('\n\n'),
    knop: 'Rapport bekijken en tekenen',
  }
}
