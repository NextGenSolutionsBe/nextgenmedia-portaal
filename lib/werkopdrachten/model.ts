/**
 * Werkopdrachten (29 nov 2026): wat wij als werkgever aan een medewerker geven,
 * met briefing, fases, taken (kanban), bestanden, uren en een tijdlijn.
 * Pure regels, getest in tests/werkopdrachten.test.ts. Server in `server.ts`.
 *
 * - De medewerker ziet een werkopdracht pas als ze aangeboden is, en nooit een
 *   bedrag (geen contractwaarde, geen prijs): `voorMedewerker` laat ze weg.
 * - Accepteren of weigeren gebeurt per medewerker; de werkopdracht volgt.
 * - Opleveren door de medewerker zet de projectkaart op Afgerond zodra alle
 *   werkopdrachten van die kaart opgeleverd zijn (instelling, standaard aan).
 */
import { schoonDocJson, markdownVanDoc } from '@/lib/agenda/doc-opmaak'

export type WoStatus = 'concept' | 'aangeboden' | 'bezig' | 'opgeleverd' | 'afgerond' | 'geweigerd' | 'geannuleerd'
export const WO_STATUS: Record<WoStatus, { label: string; kleur: string; medewerkerZiet: boolean; open: boolean }> = {
  concept: { label: 'Concept', kleur: 'bg-gray-100 text-gray-700', medewerkerZiet: false, open: true },
  aangeboden: { label: 'Wacht op akkoord', kleur: 'bg-amber-50 text-amber-800', medewerkerZiet: true, open: true },
  bezig: { label: 'Bezig', kleur: 'bg-blue-50 text-blue-800', medewerkerZiet: true, open: true },
  opgeleverd: { label: 'Opgeleverd', kleur: 'bg-violet-50 text-violet-800', medewerkerZiet: true, open: true },
  afgerond: { label: 'Afgerond', kleur: 'bg-green-50 text-green-800', medewerkerZiet: true, open: false },
  geweigerd: { label: 'Geweigerd', kleur: 'bg-red-50 text-red-700', medewerkerZiet: true, open: true },
  geannuleerd: { label: 'Geannuleerd', kleur: 'bg-gray-100 text-gray-500', medewerkerZiet: false, open: false },
}
export const isWoStatus = (s: unknown): s is WoStatus => typeof s === 'string' && s in WO_STATUS
/** Kolommen van het bord in de admin. */
export const BORD_KOLOMMEN: WoStatus[] = ['concept', 'aangeboden', 'bezig', 'opgeleverd', 'afgerond']

export type PersoonStatus = 'aangeboden' | 'geaccepteerd' | 'geweigerd'
export type Persoon = { personeel_id: string; status: PersoonStatus; reden?: string | null }

/** De status van de werkopdracht volgt de mensen erop (behalve concept, opgeleverd, afgerond, geannuleerd). */
export function statusUitMensen(huidig: WoStatus, mensen: Persoon[]): WoStatus {
  if (huidig === 'concept' || huidig === 'opgeleverd' || huidig === 'afgerond' || huidig === 'geannuleerd') return huidig
  if (!mensen.length) return 'aangeboden'
  if (mensen.some((m) => m.status === 'geaccepteerd')) return 'bezig'
  if (mensen.every((m) => m.status === 'geweigerd')) return 'geweigerd'
  return 'aangeboden'
}

/** Mag de medewerker nog accepteren of weigeren? Enkel zolang de opdracht loopt en hij nog niet besliste. */
export function magBeslissen(wo: { status: WoStatus }, p: Persoon | undefined): string | null {
  if (!p) return 'Deze opdracht is niet voor jou.'
  if (wo.status !== 'aangeboden' && wo.status !== 'bezig' && wo.status !== 'geweigerd') return 'Deze opdracht staat niet meer open.'
  if (p.status !== 'aangeboden') return p.status === 'geaccepteerd' ? 'Je hebt deze opdracht al geaccepteerd.' : 'Je hebt deze opdracht al geweigerd.'
  return null
}

export function controleerWeigering(reden: unknown): { ok: true; reden: string } | { ok: false; fout: string } {
  const r = typeof reden === 'string' ? reden.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
  if (r.length < 5) return { ok: false, fout: 'Zeg kort waarom (minstens vijf tekens), dan kunnen we iemand anders zoeken.' }
  return { ok: true, reden: r }
}

/** Mag de medewerker opleveren? Hij moet geaccepteerd hebben en de opdracht moet bezig zijn. */
export function magOpleveren(wo: { status: WoStatus }, p: Persoon | undefined): string | null {
  if (!p || p.status !== 'geaccepteerd') return 'Accepteer de opdracht eerst.'
  if (wo.status === 'opgeleverd') return 'Deze opdracht is al opgeleverd.'
  if (wo.status !== 'bezig') return 'Deze opdracht staat niet open.'
  return null
}

/**
 * Moet de projectkaart op Afgerond? Pas als elke werkopdracht van die kaart
 * opgeleverd of afgerond is (geannuleerde tellen niet) en de instelling aan staat.
 */
export function projectAfronden(werkopdrachtenVanKaart: { status: WoStatus }[], instelling: boolean): boolean {
  if (!instelling) return false
  const tellen = werkopdrachtenVanKaart.filter((w) => w.status !== 'geannuleerd' && w.status !== 'concept')
  return tellen.length > 0 && tellen.every((w) => w.status === 'opgeleverd' || w.status === 'afgerond')
}

// ── Taken (kanban) ───────────────────────────────────────────────────────────

export type TaakStatus = 'te_doen' | 'bezig' | 'ter_controle' | 'klaar'
export const TAAK_KOLOMMEN: { key: TaakStatus; label: string }[] = [
  { key: 'te_doen', label: 'Te doen' },
  { key: 'bezig', label: 'Bezig' },
  { key: 'ter_controle', label: 'Ter controle' },
  { key: 'klaar', label: 'Klaar' },
]
export const isTaakStatus = (s: unknown): s is TaakStatus => s === 'te_doen' || s === 'bezig' || s === 'ter_controle' || s === 'klaar'
/** De volgende kolom (voor de knop op de gsm, waar slepen niet handig is). */
export function volgendeTaakStatus(s: TaakStatus): TaakStatus | null {
  const i = TAAK_KOLOMMEN.findIndex((k) => k.key === s)
  return i >= 0 && i < TAAK_KOLOMMEN.length - 1 ? TAAK_KOLOMMEN[i + 1].key : null
}

export type Taak = { id: string; status: TaakStatus; personeel_id: string | null; deadline: string | null; fase_id: string | null }

/**
 * Mag deze persoon de taak verplaatsen? Het team altijd; een medewerker enkel
 * taken van een opdracht die hij accepteerde, en die aan hem of niemand hangen.
 * Naar Klaar zetten mag de medewerker niet als de taak eerst nagekeken moet worden.
 */
export function magTaakVerplaatsen(t: Taak, naar: TaakStatus, wie: { team: true } | { team: false; personeel_id: string; geaccepteerd: boolean; nakijken: boolean }): string | null {
  if (wie.team) return null
  if (!wie.geaccepteerd) return 'Accepteer de opdracht eerst.'
  if (t.personeel_id && t.personeel_id !== wie.personeel_id) return 'Deze taak hoort bij een collega.'
  if (naar === 'klaar' && wie.nakijken && t.status !== 'klaar') return 'Zet de taak op Ter controle; wij zetten ze op Klaar.'
  return null
}

export function controleerTaak(v: { titel?: unknown; beschrijving?: unknown; deadline?: unknown; geschatte_min?: unknown }): { ok: true; titel: string; beschrijving: string | null; deadline: string | null; geschatte_min: number | null } | { ok: false; fout: string } {
  const titel = typeof v.titel === 'string' ? v.titel.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  if (titel.length < 2) return { ok: false, fout: 'Geef de taak een naam.' }
  const beschrijving = typeof v.beschrijving === 'string' && v.beschrijving.trim() ? v.beschrijving.trim().slice(0, 4000) : null
  const deadline = v.deadline === null || v.deadline === undefined || v.deadline === '' ? null : String(v.deadline)
  if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return { ok: false, fout: 'De deadline klopt niet.' }
  const min = v.geschatte_min === null || v.geschatte_min === undefined || v.geschatte_min === '' ? null : Math.round(Number(v.geschatte_min))
  if (min !== null && (!Number.isFinite(min) || min < 0 || min > 100_000)) return { ok: false, fout: 'De geschatte tijd klopt niet.' }
  return { ok: true, titel, beschrijving, deadline, geschatte_min: min }
}

// ── Werkopdracht invoeren ────────────────────────────────────────────────────

export type WoInvoer = {
  titel: string; client_id: string | null; opdracht_id: string | null; contract_id: string | null; bedrijf: string | null
  briefing: string | null; briefing_json: unknown | null; doel: string | null; deliverables: string | null; werkwijze: string | null
  start_op: string | null; deadline_op: string | null; geschatte_uren: number | null; prioriteit: 'laag' | 'normaal' | 'hoog' | 'dringend'
}

const tekst = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const uuidOfNull = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null)

export function controleerWerkopdracht(v: Record<string, unknown>): { ok: true; w: WoInvoer } | { ok: false; fout: string } {
  const titel = typeof v.titel === 'string' ? v.titel.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  if (titel.length < 3) return { ok: false, fout: 'Geef de werkopdracht een titel.' }
  const start = v.start_op ? String(v.start_op) : null
  if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) return { ok: false, fout: 'De startdatum klopt niet.' }
  const deadline = v.deadline_op ? String(v.deadline_op) : null
  if (deadline && Number.isNaN(Date.parse(deadline))) return { ok: false, fout: 'De deadline klopt niet.' }
  if (start && deadline && deadline.slice(0, 10) < start) return { ok: false, fout: 'De deadline ligt voor de start.' }
  const uren = v.geschatte_uren === null || v.geschatte_uren === undefined || v.geschatte_uren === '' ? null : Number(String(v.geschatte_uren).replace(',', '.'))
  if (uren !== null && (!Number.isFinite(uren) || uren < 0 || uren > 10_000)) return { ok: false, fout: 'De geschatte uren kloppen niet.' }
  const prioriteit = (['laag', 'normaal', 'hoog', 'dringend'] as const).find((p) => p === v.prioriteit) ?? 'normaal'
  const bedrijf = v.bedrijf === 'nextgenmedia' || v.bedrijf === 'nextgensolutions' || v.bedrijf === 'algemeen' ? String(v.bedrijf) : null
  return {
    ok: true,
    w: {
      titel, client_id: uuidOfNull(v.client_id), opdracht_id: uuidOfNull(v.opdracht_id), contract_id: uuidOfNull(v.contract_id), bedrijf,
      // Opgemaakte briefing (zelfde editor als de agenda): nagekeken op gekende blokken en veilige links; de tekst ernaast volgt eruit.
      ...(() => {
        const json = v.briefing_json && typeof v.briefing_json === 'object' ? schoonDocJson(v.briefing_json) : null
        return { briefing_json: json, briefing: json ? (markdownVanDoc(json).slice(0, 40_000) || null) : tekst(v.briefing, 40_000) }
      })(),
      doel: tekst(v.doel, 4000), deliverables: tekst(v.deliverables, 4000), werkwijze: tekst(v.werkwijze, 8000),
      start_op: start, deadline_op: deadline ? new Date(deadline).toISOString() : null,
      geschatte_uren: uren === null ? null : Math.round(uren * 4) / 4, prioriteit,
    },
  }
}

// ── Uren ─────────────────────────────────────────────────────────────────────

/** Uren zoals mensen ze typen: 2, 1,5, 1u30, 1:30, 90m, 45 min. Geeft minuten of null. */
export function leesDuur(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 60) : null
  const s = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '')
  if (!s) return null
  let m = s.match(/^(\d{1,2})(?:u|h|:)(\d{1,2})?(?:m|min)?$/)
  if (m) return Number(m[1]) * 60 + Number(m[2] ?? 0)
  m = s.match(/^(\d{1,4})(?:m|min)$/)
  if (m) return Number(m[1])
  m = s.match(/^(\d{1,2})(?:[.,](\d{1,2}))?(?:u|h|uur)?$/)
  if (m) return Math.round(Number(`${m[1]}.${m[2] ?? 0}`) * 60)
  return null
}

export function controleerUren(v: { datum?: unknown; duur?: unknown; wat?: unknown }, vandaag: string): { ok: true; datum: string; minuten: number; wat: string } | { ok: false; fout: string } {
  const datum = typeof v.datum === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.datum) ? v.datum : null
  if (!datum) return { ok: false, fout: 'Kies een datum.' }
  if (datum > vandaag) return { ok: false, fout: 'Uren noteer je voor vandaag of eerder.' }
  const minuten = leesDuur(v.duur)
  if (!minuten || minuten < 5) return { ok: false, fout: 'Hoe lang werkte je eraan? Bijvoorbeeld 1u30 of 2.' }
  if (minuten > 16 * 60) return { ok: false, fout: 'Meer dan 16 uur op één dag kan niet.' }
  const wat = typeof v.wat === 'string' ? v.wat.replace(/\s+/g, ' ').trim().slice(0, 1000) : ''
  if (wat.length < 3) return { ok: false, fout: 'Zeg kort wat je deed.' }
  return { ok: true, datum, minuten, wat }
}

export const duur = (min: number) => {
  const u = Math.floor(min / 60), m = min % 60
  return u ? `${u}u${m ? String(m).padStart(2, '0') : ''}` : `${m} min`
}

// ── Voortgang en deadlines ───────────────────────────────────────────────────

export type Stand = { taken: number; klaar: number; procent: number; teLaat: boolean; dagenTot: number | null; uren: number; urenGeschat: number | null; urenOver: boolean }

export function standVan(wo: { status: WoStatus; deadline_op: string | null; geschatte_uren: number | null }, taken: { status: TaakStatus }[], minuten: number, nu = new Date()): Stand {
  const klaar = taken.filter((t) => t.status === 'klaar').length
  const procent = taken.length ? Math.round((klaar / taken.length) * 100) : wo.status === 'opgeleverd' || wo.status === 'afgerond' ? 100 : 0
  const dagenTot = wo.deadline_op ? Math.ceil((Date.parse(wo.deadline_op) - nu.getTime()) / 86_400_000) : null
  const teLaat = !!wo.deadline_op && Date.parse(wo.deadline_op) < nu.getTime() && WO_STATUS[wo.status].open && wo.status !== 'opgeleverd' && wo.status !== 'concept'
  const uren = Math.round((minuten / 60) * 10) / 10
  return { taken: taken.length, klaar, procent, teLaat, dagenTot, uren, urenGeschat: wo.geschatte_uren, urenOver: wo.geschatte_uren !== null && uren > wo.geschatte_uren }
}

/** "Nog 3 dagen", "Vandaag", "2 dagen te laat". */
export function deadlineTekst(deadline: string | null, nu = new Date()): string | null {
  if (!deadline) return null
  const dag = (d: Date) => new Date(d.toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' })).getTime()
  const verschil = Math.round((dag(new Date(deadline)) - dag(nu)) / 86_400_000)
  if (verschil === 0) return 'Deadline vandaag'
  if (verschil === 1) return 'Deadline morgen'
  if (verschil > 1) return `Nog ${verschil} dagen`
  return verschil === -1 ? '1 dag te laat' : `${-verschil} dagen te laat`
}

/** Taken die te laat zijn (deadline voorbij, niet klaar). */
export const takenTeLaat = (taken: { status: TaakStatus; deadline: string | null }[], vandaag: string) =>
  taken.filter((t) => t.status !== 'klaar' && !!t.deadline && t.deadline < vandaag).length

// ── Wat de medewerker ziet ───────────────────────────────────────────────────

/** Velden die een medewerker nooit krijgt: alles met geld of interne afspraken. */
export const VERBORGEN_VOOR_MEDEWERKER = ['contract_id', 'opdracht_id', 'intern', 'bedrag', 'waarde', 'contract_waarde', 'interne_notitie'] as const

export function voorMedewerker<T extends Record<string, unknown>>(wo: T): Omit<T, (typeof VERBORGEN_VOOR_MEDEWERKER)[number]> {
  const kopie: Record<string, unknown> = { ...wo }
  for (const k of VERBORGEN_VOOR_MEDEWERKER) delete kopie[k]
  return kopie as Omit<T, (typeof VERBORGEN_VOOR_MEDEWERKER)[number]>
}

// ── Bestanden ────────────────────────────────────────────────────────────────

export const MAX_BESTAND_MB = 200
const VERBODEN = /\.(exe|msi|bat|cmd|com|scr|ps1|sh|js|mjs|vbs|jar|apk|dmg|app|html?|php|svgz)$/i
export function controleerBestand(naam: unknown, grootte: unknown): string | null {
  const n = typeof naam === 'string' ? naam.trim() : ''
  if (!n) return 'Geen bestandsnaam.'
  if (VERBODEN.test(n)) return 'Dit soort bestand kan niet (geen programma\'s of webpagina\'s).'
  const g = Number(grootte)
  if (!Number.isFinite(g) || g <= 0) return 'Leeg bestand.'
  if (g > MAX_BESTAND_MB * 1024 * 1024) return `Het bestand is groter dan ${MAX_BESTAND_MB} MB.`
  return null
}
export const veiligeNaam = (n: string) => n.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-120) || 'bestand'
/** Soort voor het icoon en het voorbeeld. */
export function bestandSoort(naam: string): 'excel' | 'pdf' | 'beeld' | 'word' | 'video' | 'ander' {
  const e = naam.toLowerCase().split('.').pop() ?? ''
  if (['xlsx', 'xls', 'csv', 'numbers', 'ods'].includes(e)) return 'excel'
  if (e === 'pdf') return 'pdf'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg'].includes(e)) return 'beeld'
  if (['doc', 'docx', 'odt', 'pages', 'txt', 'rtf'].includes(e)) return 'word'
  if (['mp4', 'mov', 'm4v', 'webm', 'avi'].includes(e)) return 'video'
  return 'ander'
}
