// Scripts bij een shoot (3 dec 2026) — pure regels, client-safe (tests/shoot-scripts.test.ts).
//
// Het team plakt één of meer scripts. De app splitst ze waar het duidelijk is
// (een kop als "Reel 2: …" of een scheidingslijn), zet de tekst netjes in
// blokken (koppen, labels als "Hook:", opsommingen, regie tussen haakjes) en
// schat de spreektijd. Afvinken als opgenomen staat apart (shoot_script_opnames),
// zodat een vinkje nooit botst met iemand die het plan bewaart.

export type ShootScript = { id: string; titel: string; tekst: string }
export type Opname = { op: string; door: string | null }
export type Opnames = Record<string, Opname>

export const SCRIPT_MAX = { aantal: 60, titel: 160, tekst: 20000 }

const nieuwId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
const geldigId = (v: unknown) => (typeof v === 'string' && /^[\w-]{4,64}$/.test(v) ? v : null)
export const isScriptId = (v: unknown): v is string => geldigId(v) !== null

/** Tekst netjes: Windows-regeleinden weg, hoogstens één lege regel na elkaar, geen lege regels voor of na. */
export function schoneTekst(v: unknown, max = SCRIPT_MAX.tekst): string {
  return String(typeof v === 'string' || typeof v === 'number' ? v : '')
    .replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[  ]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '').slice(0, max)
}

const titelVan = (v: unknown) => String(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, SCRIPT_MAX.titel)

/** Wat binnenkomt (scherm, databank) begrensd en zonder lege scripts. Een id blijft, anders een nieuw. */
export function normaliseerScripts(v: unknown): ShootScript[] {
  const gezien = new Set<string>()
  const uit: ShootScript[] = []
  for (const x of Array.isArray(v) ? v : []) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const tekst = schoneTekst(o.tekst)
    const titel = titelVan(o.titel)
    if (!tekst.trim() && !titel) continue
    let id = geldigId(o.id) ?? nieuwId()
    if (gezien.has(id)) id = nieuwId()
    gezien.add(id)
    uit.push({ id, titel, tekst })
    if (uit.length >= SCRIPT_MAX.aantal) break
  }
  return uit
}

/** De naam om te tonen: de titel, anders "Script 3". */
export const scriptTitel = (s: Pick<ShootScript, 'titel'>, i: number) => s.titel.trim() || `Script ${i + 1}`
/** "01", "02" … */
export const scriptNummer = (i: number) => String(i + 1).padStart(2, '0')

// ── Plakken: één of meer scripts uit een blok tekst ─────────────────────────

const SOORTEN = 'script|reel|reels|video|post|story|stories|tiktok|short|shorts|carrousel|carousel|idee|onderwerp|aflevering|episode|vlog|youtube'
const KOP = new RegExp(`^\\s*(?:#{1,4}\\s*)?(?:\\*\\*|__)?\\s*((?:${SOORTEN})\\s*(?:#|nr\\.?|nummer)?\\s*\\d{1,3})(?!\\d)(?:\\s*(?:\\*\\*|__))?\\s*(?:$|[:.\\-–—)|](?!\\d)\\s*(.*?)\\s*(?:\\*\\*|__)?\\s*$)`, 'i')
const SCHEIDING = /^\s*(?:-{3,}|\*{3,}|_{3,}|={3,}|~{3,}|#{3,})\s*$/
const LABEL = /^(?:\*\*|__)?([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 '’/&+().-]{0,30}?)(?:\*\*|__)?\s*:(?!\/\/)(?!\d)\s*(.*)$/

const zonderOpmaak = (t: string) => t.replace(/\*\*|__/g, '').replace(/^#{1,6}\s*/, '').replace(/[:\s]+$/, '').trim()

/** Is deze regel een titel (kort, geen zin, geen "Label: tekst")? */
function lijktTitel(regel: string): boolean {
  const t = regel.trim()
  if (!t || t.length > 80) return false
  if (/[.!?…]$/.test(t)) return false
  if (/^[-•*·–]\s|^\d{1,2}[.)]\s|^[[(]/.test(t)) return false
  const l = LABEL.exec(t)
  if (l && l[2].replace(/^(?:\*\*|__)/, '').trim()) return false
  return true
}

/**
 * Een geplakt blok tekst in scripts. Er wordt enkel gesplitst waar het
 * duidelijk is: een kop als "Reel 2: Achter de schermen", "Script 3",
 * "## Video 1" of een scheidingslijn (---, ***, ===). Geen kop of lijn = één
 * script. De titel is de kop, anders de eerste korte regel als die op een
 * titel lijkt. Niets van de tekst valt weg.
 */
export function scriptsUitTekst(invoer: string): { titel: string; tekst: string }[] {
  const regels = schoneTekst(invoer, SCRIPT_MAX.tekst * 5).split('\n')
  const stukken: { kop: string | null; regels: string[] }[] = [{ kop: null, regels: [] }]
  for (const r of regels) {
    if (SCHEIDING.test(r)) { stukken.push({ kop: null, regels: [] }); continue }
    const k = KOP.exec(r)
    if (k) {
      const naam = zonderOpmaak(k[1]).replace(/\s+/g, ' ')
      const rest = zonderOpmaak(k[2] ?? '')
      stukken.push({ kop: rest ? `${naam[0].toUpperCase()}${naam.slice(1)}: ${rest}` : `${naam[0].toUpperCase()}${naam.slice(1)}`, regels: [] })
      continue
    }
    stukken[stukken.length - 1].regels.push(r)
  }
  const uit: { titel: string; tekst: string }[] = []
  for (const s of stukken) {
    let tekst = schoneTekst(s.regels.join('\n'))
    let titel = s.kop ?? ''
    if (!titel) {
      const [eerste, ...rest] = tekst.split('\n')
      if (rest.some((x) => x.trim()) && lijktTitel(eerste)) { titel = zonderOpmaak(eerste); tekst = schoneTekst(rest.join('\n')) }
    }
    if (!tekst && !titel) continue
    uit.push({ titel: titel.slice(0, SCRIPT_MAX.titel), tekst })
  }
  return uit.slice(0, SCRIPT_MAX.aantal)
}

// ── Opmaak: de tekst in blokken ─────────────────────────────────────────────

export type ScriptBlok =
  | { soort: 'kop'; tekst: string }
  | { soort: 'label'; label: string; tekst: string }
  | { soort: 'tekst'; tekst: string }
  | { soort: 'punt'; tekst: string }
  | { soort: 'nummer'; nr: string; tekst: string }
  | { soort: 'regie'; tekst: string }
  | { soort: 'wit' }

/** Labels die geen gesproken tekst zijn (tellen niet mee voor de spreektijd). */
const NIET_GESPROKEN = /^(beeld|beelden|shot|shots|b-?roll|camera|cam|setting|setup|set-up|locatie|decor|props?|outfit|kleding|muziek|music|sfx|geluid|tekst op (?:het )?scherm|on-?screen(?: text)?|overlay|ondertitel|caption|hashtags?|regie|noot|notitie|let op|duur|lengte|format|formaat|cta-?(?:knop|link)|link)$/i

/**
 * De tekst van een script in blokken, regel per regel: "# Kop" of een regel in
 * kapitalen = kop, "Hook: …" = label, "- …" = opsomming, "1. …" = genummerd,
 * een regel tussen haakjes = regie, een lege regel = witruimte.
 */
export function scriptBlokken(tekst: string): ScriptBlok[] {
  const uit: ScriptBlok[] = []
  for (const ruw of schoneTekst(tekst).split('\n')) {
    const r = ruw.trim()
    if (!r) { if (uit.length && uit[uit.length - 1].soort !== 'wit') uit.push({ soort: 'wit' }); continue }
    let m: RegExpExecArray | null
    if ((m = /^#{1,6}\s+(.+)$/.exec(r))) { uit.push({ soort: 'kop', tekst: zonderOpmaak(m[1]) }); continue }
    if ((m = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*$/.exec(r)) && !m[1].includes('**')) {
      const binnen = m[1].trim()
      const l = LABEL.exec(binnen)
      if (l && !l[2].trim()) { uit.push({ soort: 'label', label: l[1].trim(), tekst: '' }); continue }
      uit.push({ soort: 'kop', tekst: zonderOpmaak(binnen) }); continue
    }
    if ((m = /^[-•*·–]\s+(.+)$/.exec(r))) { uit.push({ soort: 'punt', tekst: m[1].trim() }); continue }
    if ((m = /^(\d{1,2})[.)]\s+(.+)$/.exec(r))) { uit.push({ soort: 'nummer', nr: m[1], tekst: m[2].trim() }); continue }
    if (/^\(.+\)$|^\[.+\]$/.test(r)) { uit.push({ soort: 'regie', tekst: r.slice(1, -1).trim() }); continue }
    const l = LABEL.exec(r)
    if (l && l[1].trim().split(/\s+/).length <= 4) { uit.push({ soort: 'label', label: l[1].trim(), tekst: l[2].replace(/^(?:\*\*|__)\s*/, '').trim() }); continue }
    const letters = r.replace(/[^A-Za-zÀ-ÿ]/g, '')
    if (letters.length >= 2 && r.length <= 40 && letters === letters.toUpperCase() && !/[.!?]$/.test(r)) { uit.push({ soort: 'kop', tekst: r }); continue }
    uit.push({ soort: 'tekst', tekst: r })
  }
  while (uit.length && uit[uit.length - 1].soort === 'wit') uit.pop()
  return uit
}

/** Vet in een regel (**zo**) voor het scherm: stukjes met of zonder nadruk. */
export function inlineDelen(t: string): { tekst: string; vet: boolean }[] {
  const uit: { tekst: string; vet: boolean }[] = []
  const re = /\*\*(.+?)\*\*|__(.+?)__/g
  let laatst = 0, m: RegExpExecArray | null
  while ((m = re.exec(t))) {
    if (m.index > laatst) uit.push({ tekst: t.slice(laatst, m.index), vet: false })
    uit.push({ tekst: m[1] ?? m[2], vet: true })
    laatst = m.index + m[0].length
  }
  if (laatst < t.length) uit.push({ tekst: t.slice(laatst), vet: false })
  return uit.filter((x) => x.tekst)
}

/** Een regel zonder opmaaktekens (voor de pdf). */
export const zonderSterren = (t: string) => t.replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => a ?? b)

// ── Spreektijd ──────────────────────────────────────────────────────────────

/** Woorden per seconde bij rustig spreken voor de camera (± 150 per minuut). */
const WOORDEN_PER_SEC = 2.5

/** Hoe lang het script ongeveer duurt om uit te spreken, in seconden (per 5 naar boven). Regie en beeldlabels tellen niet. */
export function spreekSeconden(tekst: string): number {
  let woorden = 0
  for (const b of scriptBlokken(tekst)) {
    if (b.soort === 'wit' || b.soort === 'regie' || b.soort === 'kop') continue
    if (b.soort === 'label' && NIET_GESPROKEN.test(b.label)) continue
    const t = zonderSterren(b.tekst).replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    woorden += t.split(/\s+/).filter((w) => /[A-Za-zÀ-ÿ0-9]/.test(w)).length
  }
  if (!woorden) return 0
  return Math.max(5, Math.ceil(woorden / WOORDEN_PER_SEC / 5) * 5)
}

/** "± 35 sec", "± 1 min 20 sec", "± 2 min"; leeg als er niets te zeggen valt. */
export function duurTekst(sec: number): string {
  if (!sec) return ''
  if (sec < 60) return `± ${sec} sec`
  const m = Math.floor(sec / 60), s = sec % 60
  return `± ${m} min${s ? ` ${s} sec` : ''}`
}

// ── Afvinken ────────────────────────────────────────────────────────────────

/** Hoeveel scripts er opgenomen zijn (enkel scripts die er nog staan). */
export function scriptStand(scripts: Pick<ShootScript, 'id'>[], opnames: Opnames | null | undefined): { opgenomen: number; totaal: number } {
  const o = opnames ?? {}
  return { opgenomen: scripts.filter((s) => !!o[s.id]).length, totaal: scripts.length }
}

/** De opnames uit de databank als kaart per script. */
export function opnamesUit(rijen: { script_id: string; opgenomen_op: string; opgenomen_door: string | null }[] | null | undefined): Opnames {
  const uit: Opnames = {}
  for (const r of rijen ?? []) if (isScriptId(r.script_id) && r.opgenomen_op) uit[r.script_id] = { op: r.opgenomen_op, door: r.opgenomen_door ?? null }
  return uit
}

/** Nieuwe scripts uit wat geplakt werd, met een eigen id. */
export const nieuweScripts = (gevonden: { titel: string; tekst: string }[]): ShootScript[] =>
  normaliseerScripts(gevonden.map((g) => ({ id: nieuwId(), titel: g.titel, tekst: g.tekst })))
