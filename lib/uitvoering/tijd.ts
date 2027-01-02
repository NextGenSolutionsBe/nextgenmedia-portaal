/**
 * Tijd en rendabiliteit per project (4 dec 2026). Wie op een project staat (en de
 * zaakvoerders) houdt zijn uren bij met een timer of met de hand. De kost per uur
 * komt uit het tarief van die persoon in Personeel (met lasten, per versie vanaf
 * haar datum). Per project zie je dan
 * wat het kostte, wat het opbrengt, wat gefactureerd is of nog te factureren, en
 * of het rendabel is. Een uurproject (uurtje-factuurtje) krijgt elke maand een
 * item bij Te factureren met de uren van die maand.
 *
 * Pure regels, getest in tests/projecten-tijd.test.ts.
 */
import { leesDuur } from '@/lib/duur'

export type FacturatieSoort = 'vast' | 'uren'
export const isFacturatieSoort = (v: unknown): v is FacturatieSoort => v === 'vast' || v === 'uren'
export const FACTURATIE_SOORTEN: { key: FacturatieSoort; label: string; uitleg: string }[] = [
  { key: 'vast', label: 'Vaste projectwaarde', uitleg: 'Een vaste prijs; de uren tonen wat het ons kost.' },
  { key: 'uren', label: 'Per uur', uitleg: 'Uurtje-factuurtje: de uren komen elke maand bij Te factureren.' },
]

/** Vanaf hier vraagt het scherm bij het stoppen of de timer echt zo lang liep. */
export const TIMER_NAKIJKEN_MIN = 8 * 60
/** Eén regel uren: hoogstens een etmaal. */
export const MAX_MINUTEN = 24 * 60
/** Wat je deed, bij een regel uren (typen of inspreken bij Dag afsluiten). */
export const NOTITIE_MAX = 2000

const rond2 = (n: number) => Math.round(n * 100) / 100

// ── Tekst ────────────────────────────────────────────────────────────────────

/** 90 → "1u 30", 45 → "45 min", 120 → "2u". */
export function duurTekst(minuten: number): string {
  const m = Math.max(0, Math.round(minuten))
  if (m < 60) return `${m} min`
  const u = Math.floor(m / 60), r = m % 60
  return r ? `${u}u ${String(r).padStart(2, '0')}` : `${u}u`
}

/** Uren met twee cijfers na de komma, zoals op een factuur: 90 min → 1,5. */
export const urenVan = (minuten: number) => rond2(minuten / 60)

/** "2026-11" → "november 2026". */
export function maandNaam(maand: string): string {
  const [j, m] = maand.split('-').map(Number)
  if (!j || !m) return maand
  return new Date(Date.UTC(j, m - 1, 15)).toLocaleDateString('nl-BE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** De dag in Belgische tijd (yyyy-mm-dd) van een moment. */
export function dagInBrussel(iso: string | number | Date): string {
  return new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
}

/** De maand na "2026-11": "2026-12"; na december het volgende jaar. */
export function volgendeMaand(maand: string): string {
  const [j, m] = maand.split('-').map(Number)
  return m === 12 ? `${j + 1}-01` : `${j}-${String(m + 1).padStart(2, '0')}`
}

// ── Timer ────────────────────────────────────────────────────────────────────

/** Hoeveel minuten een lopende timer al loopt (minstens 1 zodra hij gestopt wordt). */
export function lopendeMinuten(startOp: string, nu: number = Date.now()): number {
  return Math.max(0, Math.floor((nu - Date.parse(startOp)) / 60_000))
}

/** Minuten om te bewaren bij het stoppen: minstens 1, hoogstens een etmaal. */
export function minutenBijStoppen(startOp: string, nu: number = Date.now()): number {
  return Math.min(MAX_MINUTEN, Math.max(1, Math.round((nu - Date.parse(startOp)) / 60_000)))
}

/** Een lopende timer als "1:05:09" (uren:minuten:seconden). */
export function klokTekst(startOp: string, nu: number = Date.now()): string {
  const s = Math.max(0, Math.floor((nu - Date.parse(startOp)) / 1000))
  const u = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return `${u}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

/** Klok met honderdsten voor de losse timer: 3723456 ms → "1:02:03,45". */
export function klokFijn(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 10))
  const cs = t % 100, s = Math.floor(t / 100)
  const u = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return `${u}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')},${String(cs).padStart(2, '0')}`
}

/**
 * Wat de lopende timer waard is (4 dec 2026, losse timer, enkel zaakvoerders).
 * Een project per uur met een uurtarief = opbrengst aan dat tarief; anders de kost
 * van wie werkt (tarief in Personeel). Geen van beide = geen bedrag.
 */
export type TimerGeld = { soort: 'opbrengst' | 'kost'; per_uur: number; ook_kost: number | null }
export function timerGeld(k: { facturatie_soort: FacturatieSoort; uurtarief: number | null }, kostPerUur: number | null): TimerGeld | null {
  const kost = kostPerUur !== null && Number.isFinite(kostPerUur) && kostPerUur > 0 ? rond2(kostPerUur) : null
  if (k.facturatie_soort === 'uren' && k.uurtarief !== null && Number.isFinite(k.uurtarief) && k.uurtarief > 0) {
    return { soort: 'opbrengst', per_uur: rond2(k.uurtarief), ook_kost: kost }
  }
  return kost !== null ? { soort: 'kost', per_uur: kost, ook_kost: null } : null
}

/** Het bedrag na zoveel milliseconden aan een uurtarief (niet afgerond: de timer toont het live). */
export const bedragNa = (perUur: number, ms: number) => (Math.max(0, ms) * perUur) / 3_600_000

// ── Invoer ───────────────────────────────────────────────────────────────────

/** Uren met de hand: datum (niet in de toekomst), duur zoals mensen typen (1u30, 1,5, 45 min). */
export function controleerHandUren(v: { datum?: unknown; duur?: unknown; notitie?: unknown; factureerbaar?: unknown }, vandaag: string):
  { ok: true; datum: string; minuten: number; notitie: string | null; factureerbaar: boolean } | { ok: false; fout: string } {
  const datum = typeof v.datum === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.datum) && !Number.isNaN(Date.parse(`${v.datum}T12:00:00Z`)) ? v.datum : null
  if (!datum) return { ok: false, fout: 'Kies een datum.' }
  if (datum > vandaag) return { ok: false, fout: 'Uren noteer je voor vandaag of eerder.' }
  const minuten = leesDuur(v.duur)
  if (!minuten) return { ok: false, fout: 'Hoe lang? Typ bv. 1u30, 1,5 of 45 min.' }
  if (minuten > MAX_MINUTEN) return { ok: false, fout: 'Hoogstens 24 uur per regel.' }
  return { ok: true, datum, minuten, notitie: leesNotitie(v.notitie), factureerbaar: v.factureerbaar !== false }
}

/** Wat je deed: getrimd, hoogstens NOTITIE_MAX tekens, leeg = null. */
export function leesNotitie(v: unknown): string | null {
  return typeof v === 'string' ? v.trim().slice(0, NOTITIE_MAX) || null : null
}

/**
 * Je dag in uren (Dag afsluiten, 4 dec 2026): hoeveel minuten, en hoeveel regels al
 * zeggen wat je deed. Een lopende timer telt mee met de minuten tot nu.
 */
export function dagStand(regels: { minuten: number | null; notitie: string | null; start_op: string | null; lopend: boolean }[], nu: number = Date.now()):
  { minuten: number; regels: number; beschreven: number } {
  let minuten = 0, beschreven = 0
  for (const r of regels) {
    minuten += r.lopend && r.start_op ? lopendeMinuten(r.start_op, nu) : (r.minuten ?? 0)
    if (r.notitie?.trim()) beschreven++
  }
  return { minuten, regels: regels.length, beschreven }
}

/** Een bedrag in euro uit wat het scherm stuurt; leeg = null, ongeldig = undefined. */
export function leesBedrag(v: unknown, max = 1_000_000): number | null | undefined {
  if (v === null || v === undefined || v === '') return null
  const s = String(v).replace(/\s|€/g, '')
  // Een punt voor drie cijfers scheidt duizendtallen, behalve na een 0 ("0.125").
  const n = typeof v === 'number' ? v : Number((/^-?0+\./.test(s) ? s : s.replace(/\.(?=\d{3}(\D|$))/g, '')).replace(',', '.'))
  if (!Number.isFinite(n) || n < 0 || n > max) return undefined
  return rond2(n)
}

/** Staat iemand op het project? Op volledige naam of op voornaam ("Marco" = "Marco Castermans"). */
export function staatOpProject(wie: string[] | null | undefined, naam: string | null | undefined): boolean {
  const n = (naam ?? '').trim().toLowerCase()
  if (!n) return false
  const voornaam = n.split(/\s+/)[0]
  const enkelVoornaam = n.split(/\s+/).length === 1
  return (wie ?? []).some((w) => {
    const x = w.trim().toLowerCase()
    // Volledig gelijk, of één van beide is enkel de voornaam en die klopt.
    return x === n || x === voornaam || (enkelVoornaam && x.split(/\s+/)[0] === voornaam)
  })
}

// ── Kost per uur ─────────────────────────────────────────────────────────────

export type Uurkost = { personeel_id: string; kost_per_uur: number; vanaf: string | null; created_at?: string }

/**
 * De kost per uur van een persoon op een dag: de laatste die vóór of op die dag
 * begon. Ligt de dag vóór de eerste ingestelde kost, dan geldt de eerste (zo telt
 * werk van vóór het instellen ook). Zonder kost: null.
 */
export function kostOp(kosten: Uurkost[], datum: string): number | null {
  if (!kosten.length) return null
  const sleutel = (k: Uurkost) => `${k.vanaf ?? '0000-00-00'}|${k.created_at ?? ''}`
  const gesorteerd = [...kosten].sort((a, b) => sleutel(a).localeCompare(sleutel(b)))
  let gekozen: Uurkost | null = null
  for (const k of gesorteerd) if ((k.vanaf ?? '0000-00-00') <= datum) gekozen = k
  return Number((gekozen ?? gesorteerd[0]).kost_per_uur)
}

// ── Rendabiliteit ────────────────────────────────────────────────────────────

export type UrenRij = { personeel_id: string | null; wie_naam: string; datum: string; minuten: number | null; factureerbaar: boolean }
export type FactuurStand = 'te_factureren' | 'gefactureerd'
export type ProjectFactuur = { bedrag: number; stand: FactuurStand }

/** Hoe een factuurstatus telt: te_versturen = Te factureren; verstuurd (en oude statussen) = Gefactureerd. Geannuleerd telt niet. */
export function factuurStand(status: string | null | undefined): FactuurStand | null {
  if (status === 'te_versturen') return 'te_factureren'
  if (status === 'verstuurd' || status === 'gefactureerd' || status === 'betaald') return 'gefactureerd'
  return null
}

export type Rendabiliteit = {
  soort: FacturatieSoort
  minuten: number
  factureerbareMinuten: number
  /** Loonkost van de uren met een gekende kost per uur. */
  kostUren: number
  /** Minuten van mensen zonder kost per uur (dan is de kost onvolledig). */
  minutenZonderKost: number
  zonderKost: string[]
  extraKosten: number
  kosten: number
  /** Wat het project ons opbrengt: de projectwaarde, of de factureerbare uren × uurtarief. Null = niet te bepalen. */
  opbrengst: number | null
  gefactureerd: number
  teFactureren: number
  /** Vaste waarde: wat nog op geen factuur staat. */
  nogNietGepland: number | null
  winst: number | null
  margePct: number | null
  /** Opbrengst per gewerkt uur. */
  effectiefUurtarief: number | null
  /** Gemiddelde kost per gewerkt uur (enkel met een gekende kost). */
  kostPerUur: number | null
  /** Vaste waarde: hoeveel uur er nog bij kan voor het project niets meer opbrengt (bij de gemiddelde kost). */
  urenTotBreakEven: number | null
  oordeel: 'rendabel' | 'niet_rendabel' | 'onbekend'
  /** Waarom het oordeel niet zeker is (projectwaarde of kost ontbreekt). */
  waarom: string | null
  perPersoon: { naam: string; minuten: number; kost: number | null }[]
}

export function rendabiliteit(i: {
  soort: FacturatieSoort
  projectwaarde: number | null
  uurtarief: number | null
  uren: UrenRij[]
  kosten: Map<string, Uurkost[]>
  extraKosten?: number
  facturen: ProjectFactuur[]
}): Rendabiliteit {
  const klaar = i.uren.filter((u) => (u.minuten ?? 0) > 0)
  let minuten = 0, factureerbareMinuten = 0, kostUren = 0, minutenZonderKost = 0, minutenMetKost = 0
  const zonderKost = new Set<string>()
  const per = new Map<string, { naam: string; minuten: number; kost: number | null }>()
  for (const u of klaar) {
    const m = u.minuten ?? 0
    minuten += m
    if (u.factureerbaar) factureerbareMinuten += m
    const kpu = u.personeel_id ? kostOp(i.kosten.get(u.personeel_id) ?? [], u.datum) : null
    const sleutel = u.personeel_id ?? `naam:${u.wie_naam}`
    const p = per.get(sleutel) ?? { naam: u.wie_naam, minuten: 0, kost: 0 }
    p.minuten += m
    if (kpu === null) { minutenZonderKost += m; zonderKost.add(u.wie_naam); p.kost = null }
    else { const k = (m / 60) * kpu; kostUren += k; minutenMetKost += m; if (p.kost !== null) p.kost += k }
    per.set(sleutel, p)
  }
  const extraKosten = rond2(i.extraKosten ?? 0)
  const kosten = rond2(kostUren + extraKosten)
  const opbrengst = i.soort === 'uren'
    ? (i.uurtarief && i.uurtarief > 0 ? rond2((factureerbareMinuten / 60) * i.uurtarief) : null)
    : (i.projectwaarde && i.projectwaarde > 0 ? rond2(i.projectwaarde) : null)
  const gefactureerd = rond2(i.facturen.filter((f) => f.stand === 'gefactureerd').reduce((s, f) => s + f.bedrag, 0))
  const teFactureren = rond2(i.facturen.filter((f) => f.stand === 'te_factureren').reduce((s, f) => s + f.bedrag, 0))
  const nogNietGepland = i.soort === 'vast' && opbrengst !== null ? rond2(Math.max(0, opbrengst - gefactureerd - teFactureren)) : null
  const winst = opbrengst === null ? null : rond2(opbrengst - kosten)
  const margePct = winst === null || !opbrengst ? null : Math.round((winst / opbrengst) * 1000) / 10
  const effectiefUurtarief = opbrengst !== null && minuten > 0 ? rond2(opbrengst / (minuten / 60)) : null
  const kostPerUur = minutenMetKost > 0 ? rond2(kostUren / (minutenMetKost / 60)) : null
  const urenTotBreakEven = i.soort === 'vast' && winst !== null && kostPerUur && kostPerUur > 0 ? Math.max(0, Math.floor((winst / kostPerUur) * 10) / 10) : null
  const waarom = opbrengst === null
    ? (i.soort === 'uren' ? 'Er is nog geen uurtarief voor dit project.' : 'Er is nog geen projectwaarde.')
    : zonderKost.size ? `De kost per uur van ${[...zonderKost].join(', ')} ontbreekt: zet een tarief in Personeel.` : null
  const oordeel = winst === null ? 'onbekend' : winst > 0 ? (zonderKost.size ? 'onbekend' : 'rendabel') : 'niet_rendabel'
  return {
    soort: i.soort, minuten, factureerbareMinuten, kostUren: rond2(kostUren), minutenZonderKost, zonderKost: [...zonderKost], extraKosten, kosten,
    opbrengst, gefactureerd, teFactureren, nogNietGepland, winst, margePct, effectiefUurtarief, kostPerUur, urenTotBreakEven, oordeel, waarom,
    perPersoon: [...per.values()].map((p) => ({ ...p, kost: p.kost === null ? null : rond2(p.kost) })).sort((a, b) => b.minuten - a.minuten),
  }
}

/** De projectwaarde en waar ze vandaan komt: eigen waarde op de kaart, dan het contract, dan de Pipeline. */
export function projectwaardeVan(k: { projectwaarde?: number | string | null }, contract: number | string | null | undefined, pipeline: number | string | null | undefined): { waarde: number | null; bron: 'kaart' | 'contract' | 'pipeline' | null } {
  const n = (v: unknown) => { const x = Number(v); return v !== null && v !== undefined && v !== '' && Number.isFinite(x) && x > 0 ? rond2(x) : null }
  if (n(k.projectwaarde) !== null) return { waarde: n(k.projectwaarde), bron: 'kaart' }
  if (n(contract) !== null) return { waarde: n(contract), bron: 'contract' }
  if (n(pipeline) !== null) return { waarde: n(pipeline), bron: 'pipeline' }
  return { waarde: null, bron: null }
}

// ── Uren elke maand naar Te factureren ───────────────────────────────────────

/** De sleutel van het maanditem: uren:<kaart>:<yyyy-mm>. Nooit twee items voor dezelfde maand. */
export const urenSleutel = (kaartId: string, maand: string) => `uren:${kaartId}:${maand}`

export type UurFactuur = {
  id: string
  maand: string
  /** Mag de app het item nog bijwerken? Enkel Te factureren, niet geannuleerd, en het bedrag zoals de app het schreef. */
  open: boolean
}
export type UurRegel = { id: string; datum: string; minuten: number; factuur_id: string | null }
export type UurItemPlan = { maand: string; regels: { bronMaand: string; minuten: number; uren: number; bedrag: number }[]; bedrag: number; minuten: number; urenIds: string[] }

/**
 * Welke uren op welk maanditem komen. Uren horen bij de maand waarin ze gewerkt
 * zijn. Staan ze al op een item dat de app niet meer mag aanpassen (verstuurd of
 * met de hand gewijzigd), dan blijven ze daar. Werd het item van hun maand al
 * verstuurd, dan komen ze als "nagekomen uren" op het eerste item dat nog open is,
 * vanaf de huidige maand. Een item zonder uren meer krijgt bedrag 0 (nooit weg).
 */
export function urenPlan(i: { uren: UurRegel[]; facturen: UurFactuur[]; uurtarief: number; huidigeMaand: string }): { items: UurItemPlan[]; zonderItem: string[] } {
  const perMaand = new Map(i.facturen.map((f) => [f.maand, f]))
  const perId = new Map(i.facturen.map((f) => [f.id, f]))
  const doel = new Map<string, string>() // uren-id → maand van het item
  const zonderItem: string[] = []
  for (const u of i.uren) {
    if (u.minuten <= 0) continue
    const vast = u.factuur_id ? perId.get(u.factuur_id) : null
    if (vast && !vast.open) continue // staat op een verstuurd of aangepast item: daar blijft het
    const eigen = u.datum.slice(0, 7)
    const kandidaten = [eigen]
    let m = i.huidigeMaand > eigen ? i.huidigeMaand : volgendeMaand(eigen)
    for (let n = 0; n < 3; n++) { kandidaten.push(m); m = volgendeMaand(m) }
    const maand = kandidaten.find((x) => { const f = perMaand.get(x); return !f || f.open })
    if (maand) doel.set(u.id, maand); else zonderItem.push(u.id)
  }
  const items = new Map<string, UurItemPlan>()
  // Elk open item krijgt een plan, ook als er geen uren meer op staan (dan bedrag 0).
  for (const f of i.facturen) if (f.open) items.set(f.maand, { maand: f.maand, regels: [], bedrag: 0, minuten: 0, urenIds: [] })
  const perBron = new Map<string, Map<string, number>>()
  for (const u of i.uren) {
    const maand = doel.get(u.id)
    if (!maand) continue
    if (!items.has(maand)) items.set(maand, { maand, regels: [], bedrag: 0, minuten: 0, urenIds: [] })
    items.get(maand)!.urenIds.push(u.id)
    const b = perBron.get(maand) ?? new Map<string, number>()
    b.set(u.datum.slice(0, 7), (b.get(u.datum.slice(0, 7)) ?? 0) + u.minuten)
    perBron.set(maand, b)
  }
  for (const [maand, bron] of perBron) {
    const it = items.get(maand)!
    it.regels = [...bron.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([bronMaand, minuten]) => {
      const uren = urenVan(minuten)
      return { bronMaand, minuten, uren, bedrag: rond2(uren * i.uurtarief) }
    })
    it.minuten = it.regels.reduce((s, r) => s + r.minuten, 0)
    it.bedrag = rond2(it.regels.reduce((s, r) => s + r.bedrag, 0))
  }
  return { items: [...items.values()].sort((a, b) => a.maand.localeCompare(b.maand)), zonderItem }
}

/** De regel op het maanditem: "Uren november 2026" of "Nagekomen uren oktober 2026". */
export function urenRegelTekst(project: string, itemMaand: string, bronMaand: string): { artikel: string; omschrijving: string } {
  const nagekomen = bronMaand !== itemMaand
  return {
    artikel: `${nagekomen ? 'Nagekomen uren' : 'Uren'} ${maandNaam(bronMaand)}`,
    omschrijving: `${project}: gewerkte uren in ${maandNaam(bronMaand)}${nagekomen ? ' (na de vorige factuur)' : ''}`,
  }
}

/** Het maanditem wordt gefactureerd op de laatste dag van die maand (21 dec 2026; vroeger de 1ste van de maand erna). */
export function factuurDatumVoor(maand: string): string {
  const [j, m] = maand.split('-').map(Number)
  return new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10)
}

// ── Regels per werkdag op het maanditem (9 dec 2026) ────────────────────────

/** De naam van het project op de factuur: de titel als de klant er al in staat, anders "Klant (titel)". */
export function projectNaamVoorFactuur(klant: string | null | undefined, titel: string | null | undefined): string {
  const k = (klant ?? '').trim(), t = (titel ?? '').trim()
  if (!k) return t || 'Project'
  if (!t || t === k) return k
  return t.toLowerCase().includes(k.toLowerCase()) ? t : `${k} (${t})`
}

/** "2026-12-08" → "di 8 december 2026". */
export function dagLang(datum: string): string {
  const [j, m, d] = datum.split('-').map(Number)
  if (!j || !m || !d) return datum
  return new Date(Date.UTC(j, m - 1, d, 12)).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace('.', '')
}

export type UurDetail = { id: string; datum: string; minuten: number; wie: string; start_op?: string | null }
export type UurDagRegel = {
  datum: string; wie: string; minuten: number
  /** De losse stukken van die dag (bv. 95 en 33 minuten), in de volgorde van het werk. */
  delen: number[]
  uren: number; bedrag: number; nagekomen: boolean
  artikel: string; omschrijving: string
}

/**
 * De regels op het maanditem: één per werkdag per persoon, in volgorde van de dag.
 * Aantal = de uren van die dag (twee cijfers na de komma), bedrag = aantal × uurtarief,
 * zodat elke regel en het totaal op de factuur kloppen. Uren uit een vorige maand die
 * pas nu op een factuur komen, heten "Nagekomen uren". Wat iemand deed (de notitie)
 * staat nooit op de factuur; dat staat in het urenverslag in de app.
 */
export function dagRegels(uren: UurDetail[], itemMaand: string, uurtarief: number, project: string): UurDagRegel[] {
  const groepen = new Map<string, { datum: string; wie: string; stukken: { minuten: number; start: string }[] }>()
  for (const u of uren) {
    if (!(u.minuten > 0)) continue
    const wie = (u.wie || 'Iemand van het team').trim()
    const sleutel = `${u.datum}|${wie}`
    const g = groepen.get(sleutel) ?? { datum: u.datum, wie, stukken: [] }
    g.stukken.push({ minuten: u.minuten, start: u.start_op ?? '' })
    groepen.set(sleutel, g)
  }
  return [...groepen.values()]
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.wie.localeCompare(b.wie))
    .map((g) => {
      const delen = g.stukken.sort((a, b) => a.start.localeCompare(b.start)).map((s) => Math.round(s.minuten))
      const minuten = delen.reduce((s, x) => s + x, 0)
      const urenDag = urenVan(minuten)
      const nagekomen = g.datum.slice(0, 7) !== itemMaand
      return {
        datum: g.datum, wie: g.wie, minuten, delen, uren: urenDag, bedrag: rond2(urenDag * uurtarief), nagekomen,
        artikel: `${nagekomen ? 'Nagekomen uren' : 'Uren'} ${dagLang(g.datum)} · ${g.wie}`,
        omschrijving: `${project}: ${duurTekst(minuten)} gewerkt${delen.length > 1 ? ` (${delen.map(duurTekst).join(' + ')})` : ''}${nagekomen ? ', na de vorige factuur' : ''}`,
      }
    })
}

/** Samen: het bedrag van het maanditem en de uren, uit de regels zelf (zo klopt het totaal altijd). */
export function dagTotaal(regels: UurDagRegel[]): { bedrag: number; minuten: number; uren: number } {
  return {
    bedrag: rond2(regels.reduce((s, r) => s + r.bedrag, 0)),
    minuten: regels.reduce((s, r) => s + r.minuten, 0),
    uren: rond2(regels.reduce((s, r) => s + r.uren, 0)),
  }
}

/** Een vingerafdruk van de regels: zelfde regels = niets opnieuw schrijven. */
export function regelsVingerafdruk(regels: { artikel: string | null; aantal: number | string | null; prijs_excl?: number | string | null }[]): string {
  return regels.map((r) => `${r.artikel ?? ''}|${Number(r.aantal ?? 0).toFixed(2)}|${Number(r.prijs_excl ?? 0).toFixed(2)}`).sort().join('\n')
}

/**
 * Een systeemregel uit de tijdlijn zonder bedragen (uurtarief, projectwaarde, maanditem), voor
 * wie geen zaakvoerder is: geld op een project zien enkel zij. Uren en datums blijven staan.
 */
export function zonderBedragen(tekst: string): string {
  const bedrag = String.raw`(?:(?:€|\bEUR\b)\s*-?\s*\d+(?:[.\s]\d{3})*(?:,\d+)?|-?\b\d+(?:[.\s]\d{3})*(?:,\d+)?\s*(?:€|euro\b|EUR\b))`
  return tekst
    .replace(new RegExp(String.raw`\b(Uurtarief|Projectwaarde)\s*${bedrag}`, 'gi'), '$1 aangepast')
    .replace(new RegExp(String.raw`,\s*${bedrag}(?=\))`, 'gi'), '')
    .replace(new RegExp(bedrag, 'gi'), '(bedrag)')
}
