import { contactAdres, contactRegel, datumKort, datumLang, uur, tijdzoneLabel, type Persoon } from '@/lib/meetings/model'

/**
 * Uitnodiging van de app zelf (1 dec 2026). Google stuurde de uitnodiging vanaf
 * het adres van de agenda (een gmail-adres, of bij een aparte agenda iets als
 * 7462…@group.calendar.google.com): voor een klant lijkt dat op spam. Nu stuurt
 * de app ze, vanaf het nextgenmedia.be-adres van wie organiseert, in de
 * huisstijl, met een agendabestand (.ics) en de Meet-link. Google stuurt de
 * genodigden dan niets meer (sendUpdates=none); de afspraak en de Meet-link
 * blijven in Google.
 *
 * Enkel voor meetings die nog geen uitnodiging van Google kregen: een meeting
 * van vroeger blijft via Google lopen, zodat een klant nooit een update krijgt
 * van een andere afzender dan de eerste uitnodiging. Op false = alles zoals vroeger.
 */
export const EIGEN_UITNODIGING = true

/** Het domein dat bij de mailprovider geverifieerd is: enkel daarvan mag een adres afzender zijn. */
export const EIGEN_DOMEIN = 'nextgenmedia.be'

export type UitnodigingSoort = 'nieuw' | 'update' | 'annulering'
export type Organisator = { naam: string; email: string }

type MetVia = { uitnodiging_via?: string | null; uitnodiging_status?: string | null; google_event_id?: string | null; organisator_email?: string | null }

/**
 * Loopt de uitnodiging van deze meeting via de app (en niet via Google)? Enkel
 * met een adres van de organisator (de agenda): zonder adres kan de app niet in
 * iemands naam uitnodigen, en dan doet Google het zoals vroeger.
 */
export function viaApp(m: MetVia, aan = EIGEN_UITNODIGING): boolean {
  if (!aan) return false
  if (m.uitnodiging_via === 'app') return true
  if (m.uitnodiging_via === 'google') return false
  // Nog niets gekozen: nieuw (nog geen afspraak en geen uitnodiging van Google) en met een adres = via de app.
  return !!m.organisator_email?.trim() && m.uitnodiging_status !== 'verzonden' && !m.google_event_id
}

const domein = (email: string) => email.trim().toLowerCase().split('@')[1] ?? ''
const zonderTekens = (s: string) => s.replace(/["<>\r\n]/g, '').trim()

/**
 * Afzender van de mail. Een adres van ons eigen domein vertrekt zelf
 * ("Bram Reinquin <bram@nextgenmedia.be>"); een ander adres via info@ met de
 * naam erbij en het eigen adres als antwoordadres.
 */
export function afzenderVoor(o: Organisator, standaard = 'info@nextgenmedia.be'): { from: string; replyTo: string | null } {
  const naam = zonderTekens(o.naam) || 'NextGenMedia'
  const email = o.email.trim().toLowerCase()
  if (domein(email) === EIGEN_DOMEIN) return { from: `${naam} <${email}>`, replyTo: null }
  return { from: `${naam} via NextGenMedia <${standaard}>`, replyTo: email || null }
}

/** Wie krijgt de uitnodiging: klant en extra deelnemers, zonder de organisator zelf, zonder dubbels. */
export function ontvangersVan(m: { klant_ontvangers: Persoon[]; deelnemers: Persoon[] }, organisatorEmail: string): Persoon[] {
  const gezien = new Set<string>([organisatorEmail.trim().toLowerCase()])
  const uit: Persoon[] = []
  for (const p of [...m.klant_ontvangers, ...m.deelnemers]) {
    const e = p.email.trim().toLowerCase()
    if (!e || gezien.has(e)) continue
    gezien.add(e)
    uit.push({ naam: p.naam, email: e })
  }
  return uit
}

// ── Agendabestand (.ics, RFC 5545 / iTIP) ───────────────────────────────────

export type IcsMeeting = {
  id: string; titel: string; beschrijving: string | null; starts_at: string; ends_at: string
  meet_url: string | null; vorm?: string | null; locatie?: string | null; met_meet?: boolean | null
  google_event_id?: string | null
}

/** Zelfde id als in Google: wie Google Agenda gebruikt, ziet zo één afspraak en geen twee. */
export const icsUid = (m: Pick<IcsMeeting, 'id' | 'google_event_id'>, googleId: (id: string) => string): string =>
  `${m.google_event_id || googleId(m.id)}@google.com`

/** Altijd hoger dan de vorige versie, zonder iets bij te houden: seconden sinds 1 jan 2026. */
export const volgnummer = (nu = Date.now()): number => Math.max(0, Math.floor((nu - Date.UTC(2026, 0, 1)) / 1000))

const icsTijd = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
// Ook een losse \r is voor sommige agenda's een nieuwe regel: die mag geen eigen veld kunnen beginnen.
// eslint-disable-next-line no-control-regex
const icsTekst = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/([,;])/g, '\\$1')
const icsParam = (s: string) => `"${zonderTekens(s).replace(/[;:,]/g, ' ').replace(/\s+/g, ' ').trim()}"`

/** Regels vouwen op 75 bytes (UTF-8), zonder een teken door te knippen. */
export function vouw(regel: string): string {
  const delen: string[] = []
  let huidig = ''
  let bytes = 0
  for (const teken of regel) {
    const b = new TextEncoder().encode(teken).length
    const max = delen.length ? 74 : 75 // een vervolgregel begint met een spatie
    if (bytes + b > max) { delen.push(huidig); huidig = ''; bytes = 0 }
    huidig += teken
    bytes += b
  }
  delen.push(huidig)
  return delen.join('\r\n ')
}

const opLocatie = (m: Pick<IcsMeeting, 'vorm' | 'locatie'>) => m.vorm === 'locatie' && !!m.locatie?.trim()
const metMeet = (m: Pick<IcsMeeting, 'vorm' | 'locatie' | 'met_meet' | 'meet_url'>) => !!m.meet_url && (!opLocatie(m) || m.met_meet === true)

export function bouwUitnodigingIcs(m: IcsMeeting, o: {
  soort: UitnodigingSoort; organisator: Organisator; genodigden: Persoon[]; uid: string; volgnummer: number; nu?: Date
}): string {
  const annuleren = o.soort === 'annulering'
  const plaats = opLocatie(m) ? m.locatie!.trim() : metMeet(m) ? `Google Meet: ${m.meet_url}` : 'Online'
  const contact = contactRegel({ organisator_naam: o.organisator.naam, organisator_email: o.organisator.email })
  const omschrijving = [
    contact,
    m.beschrijving?.trim() || null,
    metMeet(m) ? `Deelnemen via Google Meet: ${m.meet_url}` : null,
    contact ? null : `Georganiseerd door ${o.organisator.naam} (${o.organisator.email}).`,
  ].filter(Boolean).join('\n\n')
  const regels = [
    'BEGIN:VCALENDAR', 'PRODID:-//NextGen Agency//Meetings//NL', 'VERSION:2.0', 'CALSCALE:GREGORIAN',
    `METHOD:${annuleren ? 'CANCEL' : 'REQUEST'}`,
    'BEGIN:VEVENT',
    `UID:${o.uid}`,
    `SEQUENCE:${o.volgnummer}`,
    `DTSTAMP:${icsTijd((o.nu ?? new Date()).toISOString())}`,
    `DTSTART:${icsTijd(m.starts_at)}`,
    `DTEND:${icsTijd(m.ends_at)}`,
    `SUMMARY:${icsTekst(m.titel)}`,
    `DESCRIPTION:${icsTekst(omschrijving)}`,
    `LOCATION:${icsTekst(plaats)}`,
    ...(metMeet(m) ? [`URL:${m.meet_url}`, `X-GOOGLE-CONFERENCE:${m.meet_url}`] : []),
    `ORGANIZER;CN=${icsParam(o.organisator.naam)}:mailto:${o.organisator.email.trim().toLowerCase()}`,
    ...o.genodigden.map((p) => `ATTENDEE;${p.naam ? `CN=${icsParam(p.naam)};` : ''}CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=${annuleren ? 'FALSE' : 'TRUE'}:mailto:${p.email}`),
    `STATUS:${annuleren ? 'CANCELLED' : 'CONFIRMED'}`,
    'TRANSP:OPAQUE',
    ...(annuleren ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Herinnering', 'TRIGGER:-PT15M', 'END:VALARM']),
    'END:VEVENT', 'END:VCALENDAR',
  ]
  return regels.map(vouw).join('\r\n') + '\r\n'
}

// ── Mail ─────────────────────────────────────────────────────────────────────

export type MailMeeting = IcsMeeting & { tijdzone?: string | null; klant_naam: string; klant_ontvangers: Persoon[] }

const naamLijst = (namen: string[]) => (namen.length <= 1 ? namen.join('') : `${namen.slice(0, -1).join(', ')} en ${namen[namen.length - 1]}`)

/** "dinsdag 1 december 2026, 13:00 tot 14:00 (Belgische tijd)" */
export function momentTekst(m: Pick<MailMeeting, 'starts_at' | 'ends_at' | 'tijdzone'>): string {
  return `${datumLang(m.starts_at, m.tijdzone)}, ${uur(m.starts_at, m.tijdzone)} tot ${uur(m.ends_at, m.tijdzone)} (${tijdzoneLabel(m.tijdzone)})`
}

export function uitnodigingMail(m: MailMeeting, o: {
  soort: UitnodigingSoort; organisator: Organisator; bedrijf: string; ontvangers: Persoon[]
  /** Bij een update waarin het moment veranderde: het vorige moment ("Verplaatst" in plaats van "Gewijzigd"). */
  verplaatstVan?: { starts_at: string; ends_at: string } | null
}): {
  onderwerp: string; tekst: string; ctaTekst: string | null; ctaLink: string | null
} {
  // Aanhef: de klant bij voornaam, anders wie de mail krijgt, anders de klantnaam.
  const voornamen = (l: Persoon[]) => l.map((p) => p.naam?.trim().split(/\s+/)[0]).filter((n): n is string => !!n)
  const klantNamen = voornamen(m.klant_ontvangers.filter((p) => o.ontvangers.some((x) => x.email === p.email.toLowerCase())))
  const namen = klantNamen.length ? klantNamen : voornamen(o.ontvangers)
  const aanhef = namen.length ? `Beste ${naamLijst(namen)},` : m.klant_naam ? `Beste ${m.klant_naam},` : 'Beste,'
  const kort = `${datumKort(m.starts_at, m.tijdzone)} om ${uur(m.starts_at, m.tijdzone)}`
  const meet = metMeet(m) ? m.meet_url : null
  const waar = opLocatie(m)
    ? [`Waar: ${m.locatie!.trim()}`, meet ? `Liever online? Neem deel via Google Meet: ${meet}` : null]
    : [meet ? `Waar: online via Google Meet\n${meet}` : 'Waar: online']
  const ondertekening = `${o.organisator.naam}\n${o.bedrijf}`
  // Het eigen adres uitdrukkelijk in de tekst: wie de meeting in Google Agenda
  // opent, ziet daar het Gmail-account achter de agenda als organisator.
  const adres = contactAdres({ organisator_email: o.organisator.email })
  const ofMail = adres ? ` of mail naar ${adres}` : ''

  if (o.soort === 'annulering') {
    return {
      onderwerp: `Geannuleerd: ${m.titel} (${kort})`,
      tekst: [
        aanhef,
        `De meeting "${m.titel}" van ${momentTekst(m)} gaat niet door. De afspraak verdwijnt uit je agenda als je de bijlage opent of de annulering aanvaardt.`,
        `Wil je een ander moment? Antwoord gewoon op deze mail${ofMail}.`,
        `Groeten,\n${ondertekening}`,
      ].join('\n\n'),
      ctaTekst: null, ctaLink: null,
    }
  }
  // Verplaatst: het moment veranderde echt (niet enkel de tekst of de genodigden).
  const van = o.soort === 'update' && o.verplaatstVan && (o.verplaatstVan.starts_at !== m.starts_at || o.verplaatstVan.ends_at !== m.ends_at) ? o.verplaatstVan : null
  const intro = van
    ? `De meeting "${m.titel}" is verplaatst. Ze stond op ${datumLang(van.starts_at, m.tijdzone)} om ${uur(van.starts_at, m.tijdzone)}. Dit is het nieuwe moment:`
    : o.soort === 'update'
      ? `De meeting "${m.titel}" is aangepast. Zo ziet ze er nu uit:`
      : `Ik nodig je graag uit voor een meeting.`
  return {
    onderwerp: `${van ? 'Verplaatst' : o.soort === 'update' ? 'Gewijzigd' : 'Uitnodiging'}: ${m.titel} (${kort})`,
    tekst: [
      aanhef,
      intro,
      [m.titel, `Wanneer: ${momentTekst(m)}`, ...waar.filter(Boolean)].join('\n'),
      m.beschrijving?.trim() ? `Agenda:\n${m.beschrijving.trim()}` : null,
      van ? 'Open de bijlage, dan schuift de meeting in je agenda mee naar het nieuwe moment.' : 'De uitnodiging zit in de bijlage, zo staat de meeting meteen in je agenda.',
      `Past het moment niet of wil je afzeggen? Antwoord gewoon op deze mail${ofMail}.`,
      `Tot dan,\n${ondertekening}`,
    ].filter(Boolean).join('\n\n'),
    ctaTekst: meet ? 'Deelnemen via Google Meet' : null,
    ctaLink: meet,
  }
}

/** Korte, vaste vingerafdruk van een tekst (geen beveiliging, enkel om dezelfde inhoud te herkennen). */
function hash(t: string): string {
  let a = 0x811c9dc5, b = 0x01000193
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/**
 * Zelfde inhoud = zelfde sleutel: een tweede poging verstuurt niets opnieuw (Resend, 24 uur).
 * Met het moment van de laatste mail die wél vertrok erbij: dat verandert enkel na een geslaagde
 * verzending, dus terugkeren naar een eerder moment is een nieuwe mail en een herhaling niet.
 */
export function verzendSleutel(m: IcsMeeting & { tijdzone?: string | null; uitnodiging_op?: string | null }, soort: UitnodigingSoort, ontvangers: Persoon[]): string {
  const inhoud = JSON.stringify([soort, m.titel, m.beschrijving ?? '', m.starts_at, m.ends_at, m.tijdzone ?? '', m.meet_url ?? '', m.vorm ?? '', m.locatie ?? '', m.met_meet ?? null, ontvangers.map((p) => p.email).sort()])
  return `uitn-${m.id}-${soort}-${hash(inhoud)}${m.uitnodiging_op ? `-${Date.parse(m.uitnodiging_op).toString(36)}` : ''}`
}
