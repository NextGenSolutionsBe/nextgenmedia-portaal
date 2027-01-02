// Mail vanuit de bellijst (16 dec 2026). Een prospect vraagt aan de telefoon "zet het even op mail":
// in focus mode staat dan een kant-en-klare mail klaar (later terugbellen, een afspraak inplannen
// of het bedrijf voorstellen), in de huisstijl van NextGenMedia of NextGenSolutions, vanaf het
// eigen adres van wie belt. Twee knoppen: Afspraak aanvragen (een persoonlijke link waar de
// prospect zelf een vrij moment kiest, wij bevestigen) en Website bekijken.
// Enkel regels (geen netwerk), zodat de tests ze kunnen nakijken.

import { dag, uur, zoneNaarIso, datumLang, isEmail, STANDAARD_TIJDZONE } from '@/lib/meetings/model'
import type { BelBedrijf } from './model'
import { isFeestdag } from '@/lib/feestdagen'

export type BelMailSoort = 'terugbellen' | 'afspraak' | 'voorstellen'
export const BEL_MAIL_SOORTEN: BelMailSoort[] = ['terugbellen', 'afspraak', 'voorstellen']

export const BEL_MAIL_WEBSITE: Record<BelBedrijf, string> = {
  nextgenmedia: 'https://www.nextgenmedia.be',
  nextgensolutions: 'https://www.nextgensolutions.be',
}
const MERK_NAAM: Record<BelBedrijf, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }

export const KNOP_AFSPRAAK = 'Afspraak aanvragen'
export const KNOP_WEBSITE = 'Website bekijken'

/** Hoeveel mails één persoon per 24 uur uit de bellijst mag sturen: genoeg voor een belsessie, nooit een mailing. */
export const BEL_MAIL_MAX_PER_DAG = 60
/** Kreeg deze lead de voorbije dagen al een mail? Dan een waarschuwing (geen verbod). */
export const BEL_MAIL_EERDER_DAGEN = 14

const titels = /^(dhr\.?|mevr\.?|mr\.?|mw\.?|mevrouw|meneer|de heer|ir\.?|dr\.?|ing\.?)\s+/i

/** De voornaam uit "Wim Peeters", "Dhr. Wim Peeters" of "Wim & An". Leeg = geen naam. */
export function voornaamVan(contact: string | null | undefined): string {
  let t = String(contact ?? '').trim().replace(/\s+/g, ' ')
  while (titels.test(t)) t = t.replace(titels, '')
  const eerste = t.split(/[\s,/&+]+/)[0] ?? ''
  if (eerste.length < 2 || /\d|@/.test(eerste)) return ''
  return eerste.charAt(0).toUpperCase() + eerste.slice(1)
}

/** "Beste Wim," of, zonder naam, "Beste,". */
export const aanhef = (voornaam: string): string => (voornaam ? `Beste ${voornaam},` : 'Beste,')

export type Afzender = { naam: string; telefoon?: string | null }

/** Groetjes met de naam van wie belde, het bedrijf en (als het gekend is) het nummer. */
export function handtekening(a: Afzender, merk: BelBedrijf): string {
  return ['Groetjes,', a.naam.trim(), MERK_NAAM[merk], a.telefoon?.trim() || null].filter(Boolean).join('\n')
}

export type BelMailVoorstel = { id: string; merk: BelBedrijf; soort: BelMailSoort; naam: string; onderwerp: string; tekst: string }

const SOORT_NAAM: Record<BelMailSoort, string> = {
  terugbellen: 'Op mail, ik bel later terug',
  afspraak: 'Afspraak inplannen',
  voorstellen: 'Ons bedrijf voorstellen',
}

/**
 * De voorstellen: voor elk bedrijf drie mails. Altijd aan te passen voor het versturen;
 * de knoppen (Afspraak aanvragen, Website bekijken) komen er vanzelf onder.
 */
export function belMailVoorstellen(o: { voornaam: string; afzender: Afzender }): BelMailVoorstel[] {
  const a = aanhef(o.voornaam)
  const ikVoornaam = o.afzender.naam.trim().split(/\s+/)[0] || o.afzender.naam.trim()
  const uit: BelMailVoorstel[] = []
  const zet = (merk: BelBedrijf, soort: BelMailSoort, onderwerp: string, delen: string[]) => uit.push({
    id: `${merk}:${soort}`, merk, soort, naam: SOORT_NAAM[soort], onderwerp,
    tekst: [a, ...delen, handtekening(o.afzender, merk)].join('\n\n'),
  })
  const bedankt = 'Bedankt voor het gesprek daarnet. Zoals beloofd zet ik het even op mail.'
  const link = 'Bedankt voor het gesprek daarnet. Zoals afgesproken stuur ik je een link om zelf een moment te kiezen.'
  const bevestig = 'Kies hieronder een moment dat je past. Ik bevestig het zo snel mogelijk en dan krijg je de uitnodiging met de link.'

  zet('nextgensolutions', 'terugbellen', 'Zoals beloofd: even op mail', [
    bedankt,
    "Bij NextGenSolutions bouwen we software op maat voor kmo's, met AI erin. Denk aan offertes die klaarstaan zodra er een aanvraag binnenkomt, of facturen die zichzelf inboeken. Jullie programma's blijven gewoon, wij halen het overtypen en opzoeken weg.",
    'Ik bel je binnenkort nog eens om te horen of er iets voor jullie bij zit. Liever zelf een moment kiezen? Dat kan via de knop hieronder.',
  ])
  zet('nextgensolutions', 'afspraak', 'Een moment kiezen voor ons gesprek', [
    link,
    'We nemen een halfuur via Google Meet. Jij vertelt waar jullie de meeste tijd aan kwijt zijn, ik zeg eerlijk of we daar iets aan kunnen doen. Je zit nergens aan vast.',
    bevestig,
  ])
  zet('nextgensolutions', 'voorstellen', 'Kort voorgesteld: NextGenSolutions', [
    `Ik ben ${ikVoornaam} van NextGenSolutions uit Hasselt. We bouwen software op maat voor kmo's, met AI die het werk klaarzet. Alles komt op één scherm, gekoppeld aan de programma's die jullie al gebruiken.`,
    'Wat we vaak bouwen: offertes die klaarstaan zodra er een aanvraag binnenkomt, of een planning die het hele team op de gsm ziet.',
    'Op onze website zie je hoe dat eruitziet. Zin om er een halfuur over te praten? Kies hieronder een moment.',
  ])
  zet('nextgenmedia', 'terugbellen', 'Zoals beloofd: even op mail', [
    bedankt,
    "NextGenMedia is een marketingbureau op Corda Campus in Hasselt. We doen social media, websites, advertenties en foto en video voor kmo's, met één plan dat alles samenhoudt.",
    'Ik bel je binnenkort nog eens om te horen wat er bij jullie speelt. Liever zelf een moment kiezen? Dat kan via de knop hieronder.',
  ])
  zet('nextgenmedia', 'afspraak', 'Een moment kiezen voor ons gesprek', [
    link,
    'We nemen een halfuur via Google Meet en bekijken hoe jullie nu klanten binnenhalen en waar het beter kan. Je zit nergens aan vast.',
    bevestig,
  ])
  zet('nextgenmedia', 'voorstellen', 'Kort voorgesteld: NextGenMedia', [
    `Ik ben ${ikVoornaam} van NextGenMedia, een marketingbureau op Corda Campus in Hasselt.`,
    'Veel bedrijven posten, adverteren en hebben een website, maar zonder plan dat alles samenhoudt. Wij beginnen bij één vraag: waarom zou een klant voor jullie kiezen? Van daaruit doen we strategie, branding, websites, social media, ads en foto en video, allemaal in huis.',
    'Op onze website zie je recent werk. Zin om er een halfuur over te praten? Kies hieronder een moment.',
  ])
  return uit
}

// ── Adres: van info@ naar wim@ ──────────────────────────────────────────────

/** Een algemeen adres (info@, contact@ …): dan is een persoonlijk adres vaak beter. */
const ALGEMEEN = new Set(['info', 'contact', 'hallo', 'hello', 'hi', 'office', 'admin', 'administratie', 'sales', 'verkoop', 'mail', 'email', 'welkom', 'receptie', 'onthaal', 'secretariaat', 'boekhouding', 'facturatie', 'facturen', 'support', 'service', 'klantendienst', 'team', 'kantoor', 'post', 'inbox', 'algemeen', 'bestellingen', 'order', 'orders', 'shop', 'webshop', 'reservatie', 'reservaties', 'booking', 'vragen', 'hr', 'jobs', 'marketing'])

export function isAlgemeenAdres(email: string | null | undefined): boolean {
  const lokaal = String(email ?? '').trim().toLowerCase().split('@')[0] ?? ''
  return ALGEMEEN.has(lokaal.replace(/[._-]?\d+$/, ''))
}

const domeinVan = (email: string | null | undefined, website: string | null | undefined): string | null => {
  const m = String(email ?? '').trim().toLowerCase().split('@')[1]
  if (m && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(m)) return m
  const w = String(website ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#:]/)[0]
  return w && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(w) ? w : null
}

const enkelLetters = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z-]/g, '')

/**
 * Voorstellen voor het adres als het adres van de lead algemeen is (of ontbreekt): voornaam@domein
 * en voornaam.achternaam@domein, met de naam van de verantwoordelijke. Een gok, niet nagekeken.
 * Geen eigen domeinen van gratis mailboxen (gmail.com en co): daar is een gok altijd fout.
 */
export function adresVoorstellen(o: { email: string | null; website: string | null; contactpersoon: string | null }): { email: string; uitleg: string }[] {
  const huidig = String(o.email ?? '').trim().toLowerCase()
  if (huidig && !isAlgemeenAdres(huidig)) return []
  const domein = domeinVan(huidig, o.website)
  if (!domein || /^(gmail|googlemail|hotmail|outlook|live|icloud|me|yahoo|telenet|skynet|proximus|scarlet)\./.test(domein)) return []
  const uit: { email: string; uitleg: string }[] = []
  const zet = (email: string, uitleg: string) => { if (isEmail(email) && email !== huidig && !uit.some((x) => x.email === email)) uit.push({ email, uitleg }) }
  let t = String(o.contactpersoon ?? '').trim().replace(/\s+/g, ' ')
  while (titels.test(t)) t = t.replace(titels, '')
  const delen = t.split(/[\s,/&+]+/).filter(Boolean)
  const voor = enkelLetters(delen[0] ?? '')
  const achter = enkelLetters(delen.slice(1).join(''))
  if (voor.length >= 2) {
    zet(`${voor}@${domein}`, 'voornaam@')
    if (achter.length >= 2) zet(`${voor}.${achter}@${domein}`, 'voornaam.achternaam@')
  }
  if (!huidig) zet(`info@${domein}`, 'algemeen adres')
  return uit
}

// ── Van wie vertrekt de mail? ───────────────────────────────────────────────

/** Domeinen waar de app vanaf mag mailen (nextgensolutions.be valt terug op nextgenmedia.be zolang het niet geverifieerd is). */
export const EIGEN_DOMEINEN = ['nextgenmedia.be', 'nextgensolutions.be']

/**
 * Altijd in naam van wie belt: vanaf het eigen adres (antwoorden komen in de eigen mailbox).
 * Een adres buiten onze domeinen vertrekt via info@nextgenmedia.be met de naam erbij en het
 * eigen adres als antwoordadres. `terugval` = nextgensolutions.be: probeer, anders via nextgenmedia.be.
 */
export function belMailAfzender(o: { naam: string; email: string }, standaard = 'info@nextgenmedia.be'): { from: string; replyTo: string | null; terugval: boolean; adres: string } {
  const naam = o.naam.replace(/["<>\r\n]/g, '').trim() || 'NextGenMedia'
  const email = o.email.trim().toLowerCase()
  const domein = email.split('@')[1] ?? ''
  if (domein === 'nextgenmedia.be') return { from: `${naam} <${email}>`, replyTo: null, terugval: false, adres: email }
  if (domein === 'nextgensolutions.be') return { from: `${naam} <${email}>`, replyTo: email, terugval: true, adres: email }
  return { from: `${naam} <${standaard}>`, replyTo: isEmail(email) ? email : null, terugval: false, adres: standaard }
}

// ── Afspraak aanvragen: vrije momenten ──────────────────────────────────────

export const AANVRAAG_DUUR_MIN = 30
export const AANVRAAG_STAP_MIN = 30
export const AANVRAAG_VENSTER = { van: '09:00', tot: '17:00' } as const
export const AANVRAAG_HORIZON_DAGEN = 21
export const LINK_GELDIG_DAGEN = 30

export type Interval = { start: number; end: number }

const minVan = (u: string) => { const [h, m] = u.split(':').map(Number); return h * 60 + m }
const uurVan = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
const plusDag = (d: string, n: number) => { const [j, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(j, m - 1, dd + n)).toISOString().slice(0, 10) }
/** 1 = maandag … 7 = zondag (zoals ag_beschikbaarheid). */
export const weekdag = (d: string): number => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1

/** Beginuren binnen 9 tot 5, zo dat het gesprek er volledig in past: 09:00 … 16:30. */
export function aanvraagStartUren(duur = AANVRAAG_DUUR_MIN): string[] {
  const uit: string[] = []
  for (let t = minVan(AANVRAAG_VENSTER.van); t + duur <= minVan(AANVRAAG_VENSTER.tot); t += AANVRAAG_STAP_MIN) uit.push(uurVan(t))
  return uit
}

/**
 * Kandidaat-momenten: werkdagen vanaf morgen (Belgische tijd) tot de horizon, tussen 9 en 5.
 * Vandaag niet: wij moeten nog bevestigen. Bezet en beschikbaarheid komen erna.
 */
export function aanvraagKandidaten(nu: Date, horizon = AANVRAAG_HORIZON_DAGEN): string[] {
  const vandaag = dag(nu.toISOString(), STANDAARD_TIJDZONE)
  const uit: string[] = []
  for (let i = 1; i <= horizon; i++) {
    const d = plusDag(vandaag, i)
    if (weekdag(d) > 5 || isFeestdag(d)) continue
    for (const u of aanvraagStartUren()) {
      const iso = zoneNaarIso(d, u, STANDAARD_TIJDZONE)
      if (uur(iso, STANDAARD_TIJDZONE) !== u) continue
      uit.push(iso)
    }
  }
  return uit
}

const overlapt = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end

/**
 * Vrije momenten: nergens bezet en, als de persoon een beschikbaarheid heeft (Agenda →
 * Instellingen → Beschikbaarheid), volledig binnen zijn uren van die weekdag.
 */
export function vrijeAanvraagMomenten(kandidaten: string[], o: { bezet: Interval[]; beschikbaar?: { weekdag: number; van: string; tot: string }[]; duur?: number }): string[] {
  const duur = (o.duur ?? AANVRAAG_DUUR_MIN) * 60000
  const eigen = o.beschikbaar ?? []
  return kandidaten.filter((iso) => {
    const s = { start: Date.parse(iso), end: Date.parse(iso) + duur }
    if (eigen.length) {
      const d = dag(iso, STANDAARD_TIJDZONE)
      const b = eigen.filter((x) => Number(x.weekdag) === weekdag(d))
      const u = minVan(uur(iso, STANDAARD_TIJDZONE))
      if (!b.some((x) => minVan(x.van) <= u && u + (o.duur ?? AANVRAAG_DUUR_MIN) <= minVan(x.tot === '24:00' ? '23:59' : x.tot))) return false
    }
    return !o.bezet.some((b) => overlapt(s, b))
  })
}

/** Een afspraak op locatie: de rit ervoor en erna is ook bezet. */
export function metRit(i: Interval, heenMin: number, terugMin: number): Interval {
  return { start: i.start - Math.max(0, heenMin) * 60000, end: i.end + Math.max(0, terugMin) * 60000 }
}

/** Per dag voor het scherm: [{ dag, label, slots: [{ start, uur }] }]. */
export function momentenPerDag(slots: string[]): { dag: string; label: string; slots: { start: string; uur: string }[] }[] {
  const uit = new Map<string, { dag: string; label: string; slots: { start: string; uur: string }[] }>()
  for (const s of slots) {
    const d = dag(s, STANDAARD_TIJDZONE)
    if (!uit.has(d)) uit.set(d, { dag: d, label: datumLang(s, STANDAARD_TIJDZONE), slots: [] })
    uit.get(d)!.slots.push({ start: s, uur: uur(s, STANDAARD_TIJDZONE) })
  }
  return [...uit.values()]
}

export type AanvraagInvoer = { start?: unknown; naam?: unknown; email?: unknown; telefoon?: unknown; bericht?: unknown; website?: unknown }
export type GeldigeAanvraag = { startsAt: string; endsAt: string; naam: string; email: string; telefoon: string | null; bericht: string | null }

/** Wat de prospect invult nakijken. Het moment zelf moet ook nog vrij zijn (dat doet de server). */
export function valideerAanvraag(b: AanvraagInvoer, nu: Date): { ok: true; waarde: GeldigeAanvraag } | { ok: false; fout: string } {
  if (String(b.website ?? '').trim()) return { ok: false, fout: 'Er ging iets mis. Ververs de pagina en probeer opnieuw.' } // honeypot
  const start = String(b.start ?? '')
  const t = Date.parse(start)
  if (!Number.isFinite(t) || !aanvraagKandidaten(nu).includes(new Date(t).toISOString())) return { ok: false, fout: 'Kies een moment uit de lijst.' }
  const naam = String(b.naam ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
  if (naam.length < 2) return { ok: false, fout: 'Vul je naam in.' }
  const email = String(b.email ?? '').trim().toLowerCase()
  if (!isEmail(email)) return { ok: false, fout: 'Vul een geldig e-mailadres in.' }
  const telefoon = String(b.telefoon ?? '').replace(/[^\d+()./\s-]/g, '').trim().slice(0, 40) || null
  const bericht = String(b.bericht ?? '').trim().slice(0, 1000) || null
  const startsAt = new Date(t).toISOString()
  return { ok: true, waarde: { startsAt, endsAt: new Date(t + AANVRAAG_DUUR_MIN * 60000).toISOString(), naam, email, telefoon, bericht } }
}

/** "do 18 dec om 10:00" voor regels in de app. */
export const momentKort = (iso: string): string =>
  `${new Date(iso).toLocaleDateString('nl-BE', { timeZone: STANDAARD_TIJDZONE, weekday: 'short', day: 'numeric', month: 'short' })} om ${uur(iso, STANDAARD_TIJDZONE)}`
