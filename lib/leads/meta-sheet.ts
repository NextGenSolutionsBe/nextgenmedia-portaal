/**
 * Leads uit een Google-blad van Meta (8 dec 2026). Meta zet elke lead uit een
 * leadformulier (Facebook of Instagram) als rij in een Google-blad; de app leest
 * dat blad en zet elke nieuwe lead als kaart in de Pipeline. Hier de pure regels:
 * de rijen lezen, de lead netjes maken en de tekst voor de kaart. Getest in
 * tests/meta-leads.test.ts.
 */

/** Kolommen die Meta zelf meestuurt. Al de rest zijn de vragen van het formulier. */
const VASTE_KOLOMMEN = new Set([
  'id', 'created_time', 'ad_id', 'ad_name', 'adset_id', 'adset_name', 'campaign_id', 'campaign_name',
  'form_id', 'form_name', 'is_organic', 'platform', 'email', 'full_name', 'first_name', 'last_name',
  'phone_number', 'phone', 'inbox_url', 'lead_status', 'company_name', 'job_title', 'city', 'post_code',
  'zip_code', 'street_address', 'country', 'state', 'website', 'vehicle', 'retailer_item_id',
])

export type MetaLead = {
  /** Het id van Meta (zonder voorvoegsel zoals "l:"): uniek per lead, onze sleutel. */
  id: string
  aangemaakt: string | null
  naam: string
  email: string
  telefoon: string
  bedrijf: string
  functie: string
  plaats: string
  campagne: string
  advertentie: string
  advertentieset: string
  formulier: string
  platform: string
  organisch: boolean
  inboxUrl: string
  /** De antwoorden op de eigen vragen van het formulier, met een leesbare vraag. */
  antwoorden: { vraag: string; antwoord: string }[]
  /** Een testlead uit de testtool van Meta ("<test lead: dummy data for …>"). */
  test: boolean
}

const schoon = (v: unknown, max = 300): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Meta zet soms een voorvoegsel voor een id of nummer ("l:123", "p:+32…"). */
export function zonderVoorvoegsel(v: string): string {
  return v.replace(/^[a-z]{1,3}:/i, '').trim()
}

/** Een kolomnaam van Meta als vraag: "waar_wil_je_vooral_aan_werken?" → "Waar wil je vooral aan werken?". */
export function vraagLabel(kolom: string): string {
  const t = kolom.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : kolom
}

/** Een antwoord uit een keuzelijst van Meta ("meer_klanten_via_sociale_media") leesbaar maken. */
export function antwoordLabel(v: string): string {
  const t = schoon(v, 1000)
  if (!/_/.test(t) || /\s/.test(t)) return t
  const s = t.replace(/_+/g, ' ').trim()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** "2026-12-08T13:37:00+0000" en co. als ISO-tijd; onleesbaar = null. */
export function leesTijd(v: string): string | null {
  const t = schoon(v, 60)
  if (!t) return null
  const d = new Date(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

const isTest = (v: string) => /test lead|dummy data/i.test(v)

/**
 * De rijen van het blad (eerste rij = kolomnamen) als leads. Een rij zonder id
 * of zonder enige manier om iemand te bereiken (naam, e-mail, telefoon) valt weg.
 */
export function leesMetaRijen(rijen: unknown[][]): MetaLead[] {
  if (!Array.isArray(rijen) || rijen.length < 2) return []
  const koppen = (rijen[0] ?? []).map((k) => schoon(k, 200).toLowerCase())
  const kol = (naam: string) => koppen.indexOf(naam)
  const uit: MetaLead[] = []
  const gezien = new Set<string>()
  for (const r of rijen.slice(1)) {
    if (!Array.isArray(r)) continue
    const waarde = (naam: string, max = 300) => { const i = kol(naam); return i < 0 ? '' : schoon(r[i], max) }
    const id = zonderVoorvoegsel(waarde('id', 80))
    if (!id || gezien.has(id)) continue
    const voor = waarde('first_name', 80)
    const achter = waarde('last_name', 80)
    const naam = waarde('full_name', 120) || [voor, achter].filter(Boolean).join(' ')
    const emailRuw = waarde('email', 200).toLowerCase()
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRuw) ? emailRuw : ''
    const telefoon = zonderVoorvoegsel(waarde('phone_number', 40) || waarde('phone', 40))
    if (!naam && !email && !telefoon) continue
    gezien.add(id)
    const antwoorden: MetaLead['antwoorden'] = []
    koppen.forEach((k, i) => {
      if (!k || VASTE_KOLOMMEN.has(k)) return
      const a = antwoordLabel(String(r[i] ?? ''))
      if (a) antwoorden.push({ vraag: vraagLabel(k), antwoord: a.slice(0, 1000) })
    })
    const platform = waarde('platform', 20).toLowerCase()
    uit.push({
      id,
      aangemaakt: leesTijd(waarde('created_time', 60)),
      naam, email, telefoon,
      bedrijf: waarde('company_name', 200),
      functie: waarde('job_title', 120),
      plaats: waarde('city', 120),
      campagne: waarde('campaign_name', 200),
      advertentie: waarde('ad_name', 200),
      advertentieset: waarde('adset_name', 200),
      formulier: waarde('form_name', 200),
      platform: platform === 'ig' ? 'Instagram' : platform === 'fb' ? 'Facebook' : platform ? platform.charAt(0).toUpperCase() + platform.slice(1) : '',
      organisch: /^(true|ja|yes|1)$/i.test(waarde('is_organic', 10)),
      inboxUrl: /^https:\/\//i.test(waarde('inbox_url', 500)) ? waarde('inbox_url', 500) : '',
      antwoorden,
      test: isTest(naam) || isTest(emailRuw) || antwoorden.some((a) => isTest(a.antwoord)),
    })
  }
  return uit
}

/** Enkel leads vanaf deze datum (zonder tijd van Meta: altijd mee). */
export function nieuwGenoeg(lead: Pick<MetaLead, 'aangemaakt'>, vanaf: string | null | undefined): boolean {
  if (!vanaf || !lead.aangemaakt) return true
  return lead.aangemaakt >= vanaf
}

/** Laatste 9 cijfers van een telefoonnummer (zonder landcode of 0 vooraan), om te vergelijken. */
export function telSleutel(v: string | null | undefined): string {
  const c = String(v ?? '').replace(/\D/g, '')
  return c.length >= 8 ? c.slice(-9) : ''
}

/** De naam op de kaart: het bedrijf als Meta het vroeg, anders de persoon. */
export function klantNaam(l: Pick<MetaLead, 'bedrijf' | 'naam' | 'email' | 'telefoon'>): string {
  return (l.bedrijf || l.naam || l.email || l.telefoon || 'Lead uit Meta').slice(0, 200)
}

/** Waarover gaat het: het eerste korte antwoord, anders het formulier. */
export function kaartTitel(l: Pick<MetaLead, 'antwoorden' | 'formulier'>): string {
  const kort = l.antwoorden.find((a) => a.antwoord.length <= 80)
  return (kort?.antwoord || l.formulier || 'Lead uit Meta-advertentie').slice(0, 200)
}

/** Wat in "omschrijving" komt: hoe we de persoon bereiken (zoals bij websiteaanvragen). */
export function contactRegels(l: Pick<MetaLead, 'naam' | 'email' | 'telefoon' | 'bedrijf' | 'functie' | 'plaats'>): string[] {
  return [
    l.naam && `Contact: ${l.naam}${l.functie ? ` (${l.functie})` : ''}`,
    l.email && `E-mail: ${l.email}`,
    l.telefoon && `Telefoon: ${l.telefoon}`,
    l.bedrijf && l.naam && `Bedrijf: ${l.bedrijf}`,
    l.plaats && `Plaats: ${l.plaats}`,
  ].filter(Boolean) as string[]
}

const DATUM = new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** De notitie op de kaart: waar de lead vandaan komt en wat hij invulde. */
export function leadNotitie(l: MetaLead, opnieuw = false): string {
  const waar = l.platform ? ` via ${l.platform}` : ''
  return [
    opnieuw ? `Nieuwe aanvraag uit een Meta-advertentie${waar}` : `Lead uit een Meta-advertentie${waar}${l.organisch ? ' (organisch)' : ''}`,
    ...l.antwoorden.map((a) => `${a.vraag.replace(/[?:]\s*$/, '')}: ${a.antwoord}`),
    opnieuw ? contactRegels(l).join('\n') : null,
    l.campagne ? `Campagne: ${l.campagne}` : null,
    l.advertentie ? `Advertentie: ${l.advertentie}` : null,
    l.formulier ? `Formulier: ${l.formulier}` : null,
    l.aangemaakt ? `Binnengekomen: ${DATUM.format(new Date(l.aangemaakt))}` : null,
    l.inboxUrl ? `Openen in Meta: ${l.inboxUrl}` : null,
  ].filter(Boolean).join('\n')
}

/** Brusselse datum van de lead (startdatum van de kaart). */
export function leadDag(l: Pick<MetaLead, 'aangemaakt'>, nu = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(l.aangemaakt ? new Date(l.aangemaakt) : nu)
}

/** De id van een Google-blad uit een link ("…/spreadsheets/d/<id>/edit") of de id zelf. */
export function sheetIdUit(v: string): string | null {
  const s = String(v ?? '').trim()
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/)
  if (m) return m[1]
  return /^[a-zA-Z0-9_-]{20,}$/.test(s) ? s : null
}

/** Het tabblad uit de link ("#gid=0"); zonder = het eerste tabblad (0). */
export function gidUit(v: string): number {
  const m = String(v ?? '').match(/[#&?]gid=(\d{1,12})/)
  return m ? Number(m[1]) : 0
}

/** Wat Google terugzegt, in mensentaal (zonder geheimen). */
export function googleFoutTekst(status: number, bericht: string): string {
  const b = String(bericht ?? '')
  if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(b)) {
    const link = b.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"]+/)?.[0]
    return `De Google Sheets API staat nog niet aan in het Google Cloud-project van de app.${link ? ` Zet ze aan via ${link}` : ''}`
  }
  if (status === 401 || /invalid_grant|expired or revoked/i.test(b)) return 'De koppeling met Google is verlopen. Koppel het blad opnieuw.'
  if (status === 403) return 'Het gekoppelde Google-account mag dit blad niet lezen. Koppel met het account dat eigenaar is van het blad.'
  if (status === 404) return 'Dit Google-blad bestaat niet (meer) of het tabblad is weg.'
  return `Google gaf een fout (${status}).`
}
