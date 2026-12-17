// Activiteit op een kaart in de Pipeline (2 dec 2026): één tijdlijn met alles
// wat op de kaart gebeurde, nieuwste eerst. Bronnen die al bestaan, niets
// nieuws in de databank: de notities van mensen en de systeemregels
// (`opdracht_notities`), de taken van de kaart (`opdracht_taken`: afgevinkt) en
// de mails en meetings uit de mail-opvolging. Pure functies, ook voor de tests.

export type ActiviteitSoort =
  | 'notitie' | 'fase' | 'offerte' | 'contract' | 'mail' | 'mail_in' | 'meeting'
  | 'taak' | 'taak_af' | 'voorstel' | 'factuur' | 'werk' | 'systeem'

export type ActiviteitItem = {
  /** Uniek in de lijst (React-sleutel). */
  sleutel: string
  soort: ActiviteitSoort
  /** ISO-tijdstip. */
  op: string
  tekst: string
  /** Wie het deed (naam of e-mail), als we het weten. */
  wie: string | null
  /** Notitie van een mens (valt op); al de rest is een rustige systeemregel. */
  mens: boolean
  /** Enkel bij notities: om je eigen notitie te verwijderen. */
  notitieId?: string
  auteurUserId?: string | null
  /** Extra regel onder de tekst (bv. een stukje uit een mail). */
  detail?: string | null
}

type NotitieIn = { id: string; tekst: string; soort: 'notitie' | 'systeem'; auteur_user_id: string | null; auteur_email: string | null; auteur_naam: string | null; created_at: string }
type TaakIn = { id: string; omschrijving: string; created_at: string; afgerond_op?: string | null; clickup_assignee_naam?: string | null }
type GebeurtenisIn = { sleutel: string; soort: 'meeting' | 'offerte' | 'contract' | 'uit' | 'in'; op: string; titel: string; wie?: string | null; fragment?: string | null; samenvatting?: string | null }

/** Welk soort systeemregel is dit? Op de tekst, zoals de app ze schrijft. */
export function soortVanRegel(tekst: string): ActiviteitSoort {
  const t = tekst.trim()
  if (/^mail verstuurd/i.test(t)) return 'mail'
  if (/^(de )?taak\b/i.test(t)) return 'taak'
  if (/werkopdracht/i.test(t)) return 'werk'
  if (/^voorstel\b/i.test(t)) return 'voorstel'
  if (/^(automatisch naar|naar |stap:|in gang gezet|geen akkoord|vroegtijdig stopgezet|pipeline nextgensolutions)/i.test(t)) return 'fase'
  if (/offerte/i.test(t)) return 'offerte'
  if (/contract/i.test(t)) return 'contract'
  if (/factu/i.test(t)) return 'factuur'
  if (/staat nu in|kaart (aangemaakt|gemaakt)/i.test(t)) return 'fase'
  return 'systeem'
}

const ms = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0 }
const TIEN_MIN = 10 * 60_000
const klein = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Alles samen, nieuwste eerst. Geen dubbels: een mail die de app zelf stuurde
 * staat al als systeemregel ("Mail verstuurd aan …"), dus die uit de mailbox
 * valt weg; een taak heeft al de regel "Taak in de agenda: …" (enkel oudere
 * taken zonder die regel krijgen er een). Offerte en contract uit de
 * mail-opvolging staan al als systeemregel en tellen hier niet.
 */
export function bouwActiviteit(p: { notities?: NotitieIn[]; taken?: TaakIn[]; gebeurtenissen?: GebeurtenisIn[] }): ActiviteitItem[] {
  const notities = p.notities ?? []
  const uit: ActiviteitItem[] = []
  const systeem = notities.filter((n) => n.soort === 'systeem').map((n) => ({ t: ms(n.created_at), tekst: klein(n.tekst) }))

  for (const n of notities) {
    const mens = n.soort === 'notitie'
    uit.push({
      sleutel: `n:${n.id}`, soort: mens ? 'notitie' : soortVanRegel(n.tekst), op: n.created_at, tekst: n.tekst,
      wie: n.auteur_naam || n.auteur_email || null, mens, notitieId: n.id, auteurUserId: n.auteur_user_id,
    })
  }

  for (const t of p.taken ?? []) {
    const naam = klein(t.omschrijving)
    const gemaakt = ms(t.created_at)
    const heeftRegel = naam && systeem.some((s) => Math.abs(s.t - gemaakt) <= TIEN_MIN && s.tekst.includes(naam))
    if (!heeftRegel && t.created_at) {
      uit.push({ sleutel: `t:${t.id}`, soort: 'taak', op: t.created_at, tekst: `Taak: ${t.omschrijving}${t.clickup_assignee_naam ? `, voor ${t.clickup_assignee_naam}` : ''}`, wie: null, mens: false })
    }
    if (t.afgerond_op) {
      uit.push({ sleutel: `ta:${t.id}`, soort: 'taak_af', op: t.afgerond_op, tekst: `Taak afgevinkt: ${t.omschrijving}`, wie: t.clickup_assignee_naam ?? null, mens: false })
    }
  }

  for (const g of p.gebeurtenissen ?? []) {
    if (g.soort === 'offerte' || g.soort === 'contract') continue
    const titel = (g.titel ?? '').trim()
    if (g.soort === 'uit') {
      const t = ms(g.op), onderwerp = klein(titel)
      const alGelogd = systeem.some((s) => s.tekst.startsWith('mail verstuurd') && Math.abs(s.t - t) <= TIEN_MIN && (!onderwerp || s.tekst.includes(onderwerp)))
      if (alGelogd) continue
    }
    const tekst = g.soort === 'in' ? `Mail van ${g.wie || 'de klant'}${titel ? `: ${titel}` : ''}`
      : g.soort === 'uit' ? `Mail van ons${g.wie ? ` (${g.wie})` : ''}${titel ? `: ${titel}` : ''}`
      : `Meeting${titel ? `: ${titel}` : ''}`
    uit.push({
      sleutel: `g:${g.sleutel}`, soort: g.soort === 'in' ? 'mail_in' : g.soort === 'uit' ? 'mail' : 'meeting',
      op: g.op, tekst, wie: null, mens: false, detail: g.samenvatting || g.fragment || null,
    })
  }

  return uit.sort((a, b) => ms(b.op) - ms(a.op) || a.sleutel.localeCompare(b.sleutel))
}

const ZONE = 'Europe/Brussels'
const dagSleutel = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: ZONE })

/** "net nu", "5 min geleden", "3 u geleden", "gisteren", "4 dagen geleden", "2 weken geleden", anders de datum. */
export function relatief(iso: string, nu: Date = new Date()): string {
  const t = ms(iso)
  if (!t) return ''
  const verschil = nu.getTime() - t
  if (verschil < 60_000) return 'net nu'
  if (verschil < 3_600_000) return `${Math.floor(verschil / 60_000)} min geleden`
  const d = new Date(t)
  const gisteren = new Date(nu.getTime() - 86_400_000)
  if (dagSleutel(d) === dagSleutel(nu)) return `${Math.floor(verschil / 3_600_000)} u geleden`
  if (dagSleutel(d) === dagSleutel(gisteren)) return 'gisteren'
  const dagen = Math.round((Date.parse(`${dagSleutel(nu)}T12:00:00Z`) - Date.parse(`${dagSleutel(d)}T12:00:00Z`)) / 86_400_000)
  if (dagen < 14) return `${dagen} dagen geleden`
  if (dagen < 60) return `${Math.floor(dagen / 7)} weken geleden`
  const zelfdeJaar = d.toLocaleDateString('en-CA', { timeZone: ZONE, year: 'numeric' }) === nu.toLocaleDateString('en-CA', { timeZone: ZONE, year: 'numeric' })
  return d.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', ...(zelfdeJaar ? {} : { year: 'numeric' }), timeZone: ZONE })
}

/** Volledige datum en uur voor bij hover: "di 2 dec. 2026 om 14:05". */
export function volledig(iso: string): string {
  const t = ms(iso)
  if (!t) return ''
  const d = new Date(t)
  const dag = d.toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: ZONE })
  const uur = d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: ZONE })
  return `${dag} om ${uur}`
}
