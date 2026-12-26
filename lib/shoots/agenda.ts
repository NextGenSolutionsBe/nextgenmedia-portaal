// Shoot in de agenda van wie het plan kreeg (2 dec 2026): het agendabestand
// (.ics) bij de mail en op de persoonlijke pagina, een link voor Google Agenda,
// de stand van de bevestiging per link en klikbare adressen in de mail.
// Puur (client-safe), getest in tests/shoots-agenda.test.ts.

import { brusselNaarIso } from '@/lib/personeel/tijd'
import { vouw } from '@/lib/meetings/uitnodiging'
import { kaartLink } from '@/lib/kaart-link'
import { datumLang, isDatum, locatieVan, plusDagen, shootNaam, sorteerProgramma, tijd, tijdBereik, type ShootPlan } from './model'

/** Wie in de agenda als organisator staat: het algemene adres, daar komen antwoorden terecht. */
export const SHOOT_ORGANISATOR = { naam: 'NextGenMedia', email: 'info@nextgenmedia.be' }
/** Zonder einduur rekenen we een uur. */
const STANDAARD_MIN = 60

export type AgendaShoot = Pick<ShootPlan, 'titel' | 'datum' | 'status' | 'doel' | 'locaties' | 'programma'> & {
  id: string
  klant: string | null
  start: string | null
  einde: string | null
}

export type ShootMoment =
  | { heleDag: true; dag: string; totDag: string }
  | { heleDag: false; start: string; einde: string }

/** Begin en einde in UTC (uit de Belgische tijd van het plan); zonder uur een hele dag. */
export function shootMoment(s: Pick<AgendaShoot, 'datum' | 'start' | 'einde'>): ShootMoment | null {
  if (!isDatum(s.datum)) return null
  const van = tijd(s.start), tot = tijd(s.einde)
  if (!van) return { heleDag: true, dag: s.datum, totDag: plusDagen(s.datum, 1) }
  const start = brusselNaarIso(s.datum, van)
  const einde = tot && tot > van ? brusselNaarIso(s.datum, tot) : new Date(new Date(start).getTime() + STANDAARD_MIN * 60_000).toISOString()
  return { heleDag: false, start, einde }
}

/** De titel in de agenda: "Shoot: Bedrijfsvideo Peeters", of de titel zelf als "shoot" er al in staat. */
export function agendaTitel(s: Pick<AgendaShoot, 'titel' | 'klant'>): string {
  const naam = shootNaam(s)
  return /shoot/i.test(naam) ? naam : `Shoot: ${naam}`
}

const naamEnAdres = (l: { naam: string; adres: string }) => [l.naam, l.adres].filter((x, i, a) => x && a.indexOf(x) === i).join(', ')

/** De plaats in de agenda: de enige locatie, anders die van het eerste programmapunt, anders de eerste. */
export function agendaLocatie(s: Pick<AgendaShoot, 'locaties' | 'programma'>): string {
  if (!s.locaties.length) return ''
  if (s.locaties.length === 1) return naamEnAdres(s.locaties[0])
  const eerste = sorteerProgramma(s.programma).find((p) => p.locatie && locatieVan(s, p.locatie))
  return naamEnAdres(eerste ? locatieVan(s, eerste.locatie)! : s.locaties[0])
}

/** Korte omschrijving voor de agenda: programma op een paar regels en de link naar het plan. */
export function agendaOmschrijving(s: AgendaShoot, link: string | null): string {
  const delen: string[] = [`Shoot met NextGenMedia${s.klant ? ` voor ${s.klant}` : ''}.`]
  if (s.doel.trim()) delen.push(s.doel.trim().slice(0, 400))
  const punten = sorteerProgramma(s.programma).filter((p) => p.van || p.wat).slice(0, 8)
    .map((p) => [tijdBereik(p.van, p.tot), p.wat.split('\n')[0].slice(0, 120), p.locatie ? `(${p.locatie})` : ''].filter(Boolean).join(' '))
  if (punten.length) delen.push(`Programma:\n${punten.join('\n')}`)
  if (s.locaties.length > 1) delen.push(`Locaties:\n${s.locaties.map(naamEnAdres).join('\n')}`)
  if (link) delen.push(`Het volledige shootplan, de adressen en bevestigen:\n${link}`)
  return delen.join('\n\n')
}

const icsTijd = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const icsDag = (dag: string) => dag.replace(/-/g, '')
// Ook een losse \r is voor sommige agenda's een nieuwe regel: die mag geen eigen veld kunnen beginnen.
// eslint-disable-next-line no-control-regex
const icsTekst = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/([,;])/g, '\\$1')
const icsParam = (s: string) => `"${s.replace(/["<>\r\n;:,]/g, ' ').replace(/\s+/g, ' ').trim()}"`

/** Eén vaste id per shoot: opnieuw versturen of downloaden werkt dezelfde afspraak bij, nooit een tweede. */
export const shootUid = (id: string) => `shoot-${id}@nextgenmedia.be`

/**
 * Het agendabestand. `REQUEST` = uitnodiging in de mail (met de ontvanger als
 * genodigde, zonder antwoord te vragen; bevestigen gebeurt op de pagina),
 * `PUBLISH` = gewoon toevoegen (download op de pagina). Een geannuleerde shoot
 * in de mail = annulering: de afspraak verdwijnt uit de agenda.
 */
export function bouwShootIcs(s: AgendaShoot, o: {
  methode: 'REQUEST' | 'PUBLISH'
  link: string | null
  genodigde?: { naam: string | null; email: string } | null
  volgnummer: number
  nu?: Date
}): string | null {
  const m = shootMoment(s)
  if (!m) return null
  const geannuleerd = s.status === 'geannuleerd'
  const methode = geannuleerd && o.methode === 'REQUEST' ? 'CANCEL' : o.methode
  const plaats = agendaLocatie(s)
  const regels = [
    'BEGIN:VCALENDAR', 'PRODID:-//NextGenMedia//Shootplan//NL', 'VERSION:2.0', 'CALSCALE:GREGORIAN', `METHOD:${methode}`,
    'BEGIN:VEVENT',
    `UID:${shootUid(s.id)}`,
    `SEQUENCE:${Math.max(0, Math.floor(o.volgnummer))}`,
    `DTSTAMP:${icsTijd((o.nu ?? new Date()).toISOString())}`,
    ...(m.heleDag ? [`DTSTART;VALUE=DATE:${icsDag(m.dag)}`, `DTEND;VALUE=DATE:${icsDag(m.totDag)}`] : [`DTSTART:${icsTijd(m.start)}`, `DTEND:${icsTijd(m.einde)}`]),
    `SUMMARY:${icsTekst(agendaTitel(s))}`,
    `DESCRIPTION:${icsTekst(agendaOmschrijving(s, o.link))}`,
    ...(plaats ? [`LOCATION:${icsTekst(plaats)}`] : []),
    ...(o.link ? [`URL:${o.link}`] : []),
    `ORGANIZER;CN=${icsParam(SHOOT_ORGANISATOR.naam)}:mailto:${SHOOT_ORGANISATOR.email}`,
    ...(o.methode === 'REQUEST' && o.genodigde?.email
      ? [`ATTENDEE;${o.genodigde.naam ? `CN=${icsParam(o.genodigde.naam)};` : ''}CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${o.genodigde.email.trim().toLowerCase()}`]
      : []),
    `STATUS:${geannuleerd ? 'CANCELLED' : 'CONFIRMED'}`,
    'TRANSP:OPAQUE',
    ...(geannuleerd ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsTekst(agendaTitel(s))}`, 'TRIGGER:-P1D', 'END:VALARM']),
    'END:VEVENT', 'END:VCALENDAR',
  ]
  return regels.map(vouw).join('\r\n') + '\r\n'
}

/** Bestandsnaam van het agendabestand: "Shoot Peeters 5 dec.ics" zonder vreemde tekens. */
export function icsBestandsnaam(s: Pick<AgendaShoot, 'titel' | 'klant' | 'datum'>): string {
  const naam = shootNaam(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w .-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Shoot'
  return `${naam}${isDatum(s.datum) ? ` ${s.datum}` : ''}.ics`
}

/** Toevoegen aan Google Agenda (zonder account bij ons: Google vraagt zelf om te bewaren). */
export function googleAgendaLink(s: AgendaShoot, link: string | null): string | null {
  const m = shootMoment(s)
  if (!m) return null
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: agendaTitel(s),
    dates: m.heleDag ? `${icsDag(m.dag)}/${icsDag(m.totDag)}` : `${icsTijd(m.start)}/${icsTijd(m.einde)}`,
    details: agendaOmschrijving(s, link),
    ctz: 'Europe/Brussels',
  })
  const plaats = agendaLocatie(s)
  if (plaats) q.set('location', plaats)
  return `https://calendar.google.com/calendar/render?${q.toString()}`
}

// ── Bevestigen ──────────────────────────────────────────────────────────────

/** Het moment dat iemand bevestigde: verschuift de datum of het uur, dan weet het team dat. */
export const momentSleutel = (s: Pick<AgendaShoot, 'datum' | 'start' | 'einde'>) => `${s.datum}|${tijd(s.start)}|${tijd(s.einde)}`

export type BevestigStand = 'open' | 'bevestigd' | 'gewijzigd'

export function bevestigStand(l: { bevestigd_op?: string | null; bevestigd_moment?: string | null }, s: Pick<AgendaShoot, 'datum' | 'start' | 'einde'>): BevestigStand {
  if (!l.bevestigd_op) return 'open'
  if (l.bevestigd_moment && l.bevestigd_moment !== momentSleutel(s)) return 'gewijzigd'
  return 'bevestigd'
}

/** Kan de ontvanger (nog) bevestigen? Niet bij een geannuleerde of afgeronde shoot, en niet meer na de dag zelf. */
export function magBevestigen(s: Pick<AgendaShoot, 'datum' | 'status'>, vandaag: string): boolean {
  if (s.status === 'geannuleerd' || s.status === 'afgerond') return false
  return !isDatum(s.datum) || s.datum >= vandaag
}

/** "3 december om 14:05" in Belgische tijd. */
export function opMoment(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const dag = d.toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'long' })
  const uur = d.toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit' })
  return `${dag} om ${uur}`
}

/** "zaterdag 5 december 2026, 09:00 – 12:00" */
export const momentTekst = (s: Pick<AgendaShoot, 'datum' | 'start' | 'einde'>) => [datumLang(s.datum), tijdBereik(tijd(s.start), tijd(s.einde))].filter(Boolean).join(', ')

// ── Mail ────────────────────────────────────────────────────────────────────

const htmlTekst = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Adressen in de HTML van de mail klikbaar maken (opent de kaarten-app). Enkel
 * in de tekst (nooit binnen een tag), langste adres eerst, elk adres één link.
 */
export function adresLinksInHtml(html: string, adressen: string[]): string {
  const uniek = [...new Set(adressen.map((a) => a.trim()).filter((a) => a.length >= 5))].sort((a, b) => b.length - a.length)
  if (!uniek.length) return html
  const patroon = new RegExp(uniek.map((a) => htmlTekst(a).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  // Enkel tekst tussen tags: de html in stukken (tag of tekst) en enkel de tekst bewerken, nooit binnen een link.
  let inLink = false
  return html.split(/(<[^>]*>)/).map((deel) => {
    if (deel.startsWith('<')) {
      if (/^<a[\s>]/i.test(deel)) inLink = true
      else if (/^<\/a\s*>/i.test(deel)) inLink = false
      return deel
    }
    if (inLink) return deel
    return deel.replace(patroon, (gevonden) => {
      const adres = gevonden.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
      const href = kaartLink(adres)
      return href ? `<a href="${htmlTekst(href).replace(/"/g, '&quot;')}" target="_blank" style="color:inherit;text-decoration:underline">${gevonden}</a>` : gevonden
    })
  }).join('')
}
