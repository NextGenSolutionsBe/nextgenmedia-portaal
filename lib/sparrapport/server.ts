import 'server-only'
import { baseUrl } from '@/lib/email'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { vandaagBrussel } from '@/lib/content/deadline-model'
import { appPersonen, kiesPersoon, maakAppTaak } from '@/lib/agenda/app-taken-server'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { maakSparrapportPdf } from './pdf'
import { voorstelSparrapport } from './ai'
import {
  leesBevindingen, leesStappen, leesInvoer, waaromNietBevestigen, rapportTitel, dagBrussel, sessieVoorbij, rapportTeLaat,
  sparMail, klantLink, klantWeergave, stapRef, datumLang, leesMeetingSoort, voegVoorstelToe,
  type Sparrapport, type SparVoorstel, type KlantRapport, type RapportStatus,
} from './model'

/**
 * Het sparrapport op de server (werking versie 3, fase 6b). Eén rapport per
 * sparsessie (unieke meeting_id). Concept → Bevestigd (pdf) → Verstuurd (enkel
 * na een echte verzending uit het mailvenster). Taken voor de klant en voor
 * ons komen er pas bij na een klik, met een vaste sleutel per stap.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: any }

export const BUCKET = 'sparrapporten'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const nu = () => new Date().toISOString()

export class SparFout extends Error { constructor(msg: string, public status = 400) { super(msg) } }
const moetId = (v: unknown, wat = 'Rapport'): string => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new SparFout(`${wat} niet gevonden.`, 404)
  return v
}

export type SparMeeting = {
  id: string; client_id: string | null; klant_naam: string; titel: string; starts_at: string; ends_at: string
  status: string; meeting_soort: string | null
}
const MEETING_KOL = 'id, client_id, klant_naam, titel, starts_at, ends_at, status, meeting_soort'

function naarRapport(r: Record<string, unknown>): Sparrapport {
  const s = String(r.status ?? 'concept')
  return {
    id: String(r.id), meeting_id: (r.meeting_id as string | null) ?? null, client_id: String(r.client_id), titel: String(r.titel ?? 'Sparrapport'),
    notities: String(r.notities ?? ''), bevindingen: leesBevindingen(r.bevindingen), stappen: leesStappen(r.stappen),
    status: (['concept', 'bevestigd', 'verstuurd'].includes(s) ? s : 'concept') as RapportStatus, versie: Number(r.versie ?? 1),
    pdf_pad: (r.pdf_pad as string | null) ?? null, bevestigd_op: (r.bevestigd_op as string | null) ?? null, bevestigd_door: (r.bevestigd_door as string | null) ?? null,
    verstuurd_op: (r.verstuurd_op as string | null) ?? null, verstuurd_door: (r.verstuurd_door as string | null) ?? null, gemaakt_door: (r.gemaakt_door as string | null) ?? null,
    created_at: String(r.created_at ?? ''), updated_at: String(r.updated_at ?? ''),
  }
}

async function leesSparMeeting(admin: Admin, id: string): Promise<SparMeeting> {
  const { data, error } = await admin.from('klant_meetings').select(MEETING_KOL).eq('id', moetId(id, 'Meeting')).maybeSingle()
  if (error && /meeting_soort/.test(error.message ?? '')) throw new SparFout('Het sparrapport is er pas na de migratie van 28 november 2026.', 503)
  nietTeLezen(error)
  if (!data) throw new SparFout('Meeting niet gevonden.', 404)
  return data as SparMeeting
}
/** Niet te lezen is een fout, nooit "nog geen rapport": een leeg scherm zou over het bestaande rapport heen bewaren. */
async function rapportVanMeeting(admin: Admin, meetingId: string): Promise<Sparrapport | null> {
  const data = rijOfFout<Record<string, unknown> | null>(await admin.from('sparrapporten').select('*').eq('meeting_id', meetingId).maybeSingle())
  return data ? naarRapport(data) : null
}
export async function leesRapport(admin: Admin, id: unknown): Promise<Sparrapport> {
  const { data, error: leesFout } = await admin.from('sparrapporten').select('*').eq('id', moetId(id)).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new SparFout('Rapport niet gevonden.', 404)
  return naarRapport(data)
}
async function zet(admin: Admin, id: string, patch: Record<string, unknown>, alsVersie?: number): Promise<Sparrapport> {
  let q = admin.from('sparrapporten').update({ ...patch, updated_at: nu() }).eq('id', id)
  if (alsVersie !== undefined) q = q.eq('versie', alsVersie)
  const { data, error } = await q.select('*').maybeSingle()
  if (error) throw new SparFout(error.message, 500)
  if (!data) throw new SparFout('Iemand anders paste het rapport intussen aan. Herlaad en probeer opnieuw.', 409)
  return naarRapport(data)
}
/** `streng` voor wat blijft staan (de pdf, de titel van een taak): niet te lezen is dan een fout, nooit "zonder naam". */
async function klantNaam(admin: Admin, clientId: string | null, streng = false): Promise<string | null> {
  if (!clientId) return null
  const r = await admin.from('clients').select('company_name').eq('id', clientId).maybeSingle()
  if (streng) stopBijLeesfout(r)
  return (r.data as { company_name: string | null } | null)?.company_name ?? null
}

// ── Lezen ──────────────────────────────────────────────────────────────────

/** De meeting, haar rapport (of null) en wie van ons een stap kan doen. */
export async function rapportVoorMeeting(admin: Admin, meetingId: string, userId: string | null) {
  const m = await leesSparMeeting(admin, meetingId)
  const [rapport, personen, klant] = await Promise.all([rapportVanMeeting(admin, m.id), appPersonen(admin).catch(() => []), klantNaam(admin, m.client_id)])
  return {
    meeting: m, rapport, klant, voorbij: sessieVoorbij(m),
    personen: personen.map((p) => ({ id: p.id, naam: p.naam })),
    ik: userId ? kiesPersoon(personen, { userId }) : null,
  }
}

/** Klantfiche: de sparsessies van deze klant met de stand van hun rapport. */
export async function sparsessiesVanKlant(admin: Admin, clientId: string) {
  const id = moetId(clientId, 'Klant')
  const { data: ms, error } = await admin.from('klant_meetings').select(MEETING_KOL).eq('client_id', id).eq('meeting_soort', 'sparren').neq('status', 'geannuleerd').order('starts_at', { ascending: false }).limit(24)
  stopBijLeesfout({ error })
  const meetings = (ms ?? []) as SparMeeting[]
  const rs = meetings.length ? await lijstOfFout(admin.from('sparrapporten').select('id, meeting_id, status, verstuurd_op, titel').in('meeting_id', meetings.map((m) => m.id))) : []
  const per = new Map((rs as { id: string; meeting_id: string; status: RapportStatus; verstuurd_op: string | null; titel: string }[]).map((r) => [r.meeting_id, r]))
  return { sessies: meetings.map((m) => ({ ...m, voorbij: sessieVoorbij(m), rapport: per.get(m.id) ?? null })) }
}

// ── Schrijven ──────────────────────────────────────────────────────────────

/** Enkel een voorstel van de AI; er wordt niets bewaard. Wat er al staat, blijft staan. */
export async function aiVoorstel(admin: Admin, meetingId: string, b: Record<string, unknown>): Promise<SparVoorstel> {
  const m = await leesSparMeeting(admin, meetingId)
  const huidig = leesInvoer(b)
  const v = await voorstelSparrapport({ notities: huidig.notities, klant: await klantNaam(admin, m.client_id), sessieDag: dagBrussel(m.starts_at) })
  return voegVoorstelToe({ bevindingen: huidig.bevindingen, stappen: huidig.stappen }, v)
}

/** Concept bewaren (nieuw of bestaand). Enkel zolang het rapport niet bevestigd is. */
export async function bewaarConcept(admin: Admin, meetingId: string, b: Record<string, unknown>, door: string | null): Promise<Sparrapport> {
  const m = await leesSparMeeting(admin, meetingId)
  if (m.meeting_soort !== 'sparren') throw new SparFout('Duid de meeting eerst aan als Maandelijks sparren.')
  if (!m.client_id) throw new SparFout('Een sparrapport hoort bij een klant. Koppel de meeting eerst aan een klant.')
  if (!sessieVoorbij(m)) throw new SparFout('Het rapport maak je na de sessie.')
  const bestaand = await rapportVanMeeting(admin, m.id)
  if (bestaand && bestaand.status !== 'concept') throw new SparFout('Het rapport is al bevestigd. Open het opnieuw om iets aan te passen.', 409)
  const invoer = leesInvoer(b, bestaand?.stappen ?? [])
  if (!bestaand) {
    const { data, error } = await admin.from('sparrapporten').insert({
      meeting_id: m.id, client_id: m.client_id, titel: rapportTitel(m.starts_at), ...invoer, status: 'concept', versie: 1, gemaakt_door: door,
    }).select('*').single()
    if (error && /duplicate|unique|23505/i.test(error.message ?? '')) {
      const al = await rapportVanMeeting(admin, m.id)
      if (al) return al
    }
    if (error || !data) throw new SparFout(error?.message ?? 'Bewaren mislukt.', 500)
    return naarRapport(data)
  }
  const versie = Number(b.versie)
  return zet(admin, bestaand.id, { ...invoer, versie: bestaand.versie + 1 }, Number.isInteger(versie) ? versie : bestaand.versie)
}

/** Bevestigen: nakijken, de pdf maken en bewaren. Daarna kan je versturen. */
export async function bevestig(admin: Admin, id: unknown, door: string | null): Promise<Sparrapport> {
  const r = await leesRapport(admin, id)
  if (r.status !== 'concept') throw new SparFout('Dit rapport is al bevestigd.', 409)
  const reden = waaromNietBevestigen(r)
  if (reden) throw new SparFout(reden)
  const m = r.meeting_id ? await leesSparMeeting(admin, r.meeting_id) : null
  const klant = await klantNaam(admin, r.client_id, true)
  const bytes = await maakSparrapportPdf({ titel: r.titel, klant, sessieDag: m ? dagBrussel(m.starts_at) : dagBrussel(r.created_at), door, bevindingen: r.bevindingen, stappen: r.stappen })
  const pad = `${r.client_id}/${r.id}-${Date.now()}.pdf`
  const { error } = await admin.storage.from(BUCKET).upload(pad, Buffer.from(bytes), { contentType: 'application/pdf', upsert: false })
  if (error) throw new SparFout(`De pdf kon niet bewaard worden: ${error.message}`, 500)
  return zet(admin, r.id, { status: 'bevestigd', pdf_pad: pad, bevestigd_op: nu(), bevestigd_door: door, versie: r.versie + 1 }, r.versie)
}

/** Opnieuw openen om aan te passen: kan zolang het niet verstuurd is. */
export async function heropen(admin: Admin, id: unknown): Promise<Sparrapport> {
  const r = await leesRapport(admin, id)
  if (r.status === 'verstuurd') throw new SparFout('Een verstuurd rapport blijft zoals de klant het kreeg.', 409)
  if (r.status === 'concept') return r
  return zet(admin, r.id, { status: 'concept', versie: r.versie + 1 }, r.versie)
}

/** Het voorstel voor de mail (enkel een voorstel; versturen blijft een klik in het mailvenster). */
export async function mailVoorstel(admin: Admin, id: unknown, afzender: string | null) {
  const r = await leesRapport(admin, id)
  if (r.status === 'concept') throw new SparFout('Bevestig het rapport eerst; dan kan je het versturen.')
  const [k, m] = await Promise.all([
    admin.from('clients').select('contact_name, email').eq('id', r.client_id).maybeSingle(),
    r.meeting_id ? leesSparMeeting(admin, r.meeting_id) : Promise.resolve(null),
  ])
  const klant = rijOfFout(k) as { contact_name: string | null; email: string | null } | null
  const sessieDag = m ? dagBrussel(m.starts_at) : dagBrussel(r.created_at)
  const mail = sparMail({ titel: r.titel, sessieDag, afzender, stappenKlant: r.stappen.filter((s) => s.wie === 'klant').length, bijTaken: r.stappen.some((s) => s.wie === 'klant' && !!s.klanttaak_id) })
  const voornaam = (klant?.contact_name ?? '').trim().split(/\s+/)[0] || ''
  return {
    aan: klant?.email ?? '', onderwerp: mail.onderwerp, knop: mail.knop, link: klantLink(baseUrl(), r.id), client_id: r.client_id,
    tekst: voornaam ? mail.tekst.replace('[voornaam]', voornaam) : mail.tekst.replace('Hallo [voornaam],', 'Hallo,'),
  }
}

/** Na een echte verzending uit het mailvenster (id uit het E-mail Center): de klant ziet het rapport. */
export async function markeerVerstuurd(admin: Admin, id: unknown, emailId: unknown, door: string | null): Promise<Sparrapport> {
  const r = await leesRapport(admin, id)
  if (r.status === 'concept') throw new SparFout('Bevestig het rapport eerst.')
  const eid = typeof emailId === 'string' && UUID.test(emailId) ? emailId : null
  if (!eid) throw new SparFout('Geen verzonden mail gevonden.')
  const { data: mail, error: mailFout } = await admin.from('email_messages').select('id, status, kind, to_client_id').eq('id', eid).maybeSingle()
  nietTeLezen(mailFout)
  const ok = mail as { status: string; kind: string | null; to_client_id: string | null } | null
  if (!ok || ok.status !== 'sent' || ok.kind !== 'sparrapport' || (ok.to_client_id && ok.to_client_id !== r.client_id)) throw new SparFout('Geen verzonden mail gevonden.')
  if (r.status === 'verstuurd') return r
  return zet(admin, r.id, { status: 'verstuurd', verstuurd_op: nu(), verstuurd_door: door, verstuurd_email_id: eid, versie: r.versie + 1 })
}

/** Eén klik: de stappen voor de klant bij zijn Taken in de klantapp. Dezelfde stap = nooit een tweede taak. */
export async function naarKlantTaken(admin: Admin, id: unknown, userId: string | null): Promise<{ rapport: Sparrapport; nieuw: number }> {
  const r = await leesRapport(admin, id)
  if (r.status === 'concept') throw new SparFout('Bevestig het rapport eerst.')
  const m = r.meeting_id ? await leesSparMeeting(admin, r.meeting_id).catch(() => null) : null
  const sessie = m ? datumLang(dagBrussel(m.starts_at)) : ''
  let nieuw = 0
  const stappen = [...r.stappen]
  for (let i = 0; i < stappen.length; i++) {
    const s = stappen[i]
    if (s.wie !== 'klant' || s.klanttaak_id) continue
    const ref = stapRef(r.id, s.id)
    const { data: al } = await admin.from('client_tasks').select('id').eq('bron_ref', ref).maybeSingle()
    let taakId = (al as { id: string } | null)?.id ?? null
    if (!taakId) {
      const rij: Record<string, unknown> = {
        client_id: r.client_id, title: s.wat.slice(0, 200), description: `Uit het sparrapport${sessie ? ` van ${sessie}` : ''}.`,
        deadline: s.tegen, priority: 'normaal', status: 'open', created_by: userId, bron_ref: ref,
      }
      let res = await admin.from('client_tasks').insert(rij).select('id').single()
      if (res.error && /duplicate|unique|23505/i.test(res.error.message ?? '')) res = await admin.from('client_tasks').select('id').eq('bron_ref', ref).single()
      if (res.error && /bron_ref/.test(res.error.message ?? '')) { delete rij.bron_ref; res = await admin.from('client_tasks').insert(rij).select('id').single() }
      if (res.error || !res.data) throw new SparFout(res.error?.message ?? 'De taak kon niet bij de klant gezet worden.', 500)
      taakId = (res.data as { id: string }).id
      nieuw++
    }
    stappen[i] = { ...s, klanttaak_id: taakId }
  }
  const rapport = nieuw || stappen.some((s, i) => s.klanttaak_id !== r.stappen[i].klanttaak_id) ? await zet(admin, r.id, { stappen }) : r
  return { rapport, nieuw }
}

/** Eén klik: de stappen voor ons als taken in de Agenda (vaste bron_ref per stap). */
export async function naarAgenda(admin: Admin, id: unknown, wie: { userId: string | null; naam: string | null }): Promise<{ rapport: Sparrapport; nieuw: number }> {
  const r = await leesRapport(admin, id)
  if (r.status === 'concept') throw new SparFout('Bevestig het rapport eerst.')
  const [klant, personen] = await Promise.all([klantNaam(admin, r.client_id, true), appPersonen(admin).catch(() => [])])
  const ik = wie.userId ? kiesPersoon(personen, { userId: wie.userId }) : null
  let nieuw = 0
  const stappen = [...r.stappen]
  for (let i = 0; i < stappen.length; i++) {
    const s = stappen[i]
    if (s.wie !== 'wij' || s.agenda_id) continue
    // Zonder de mensen van de agenda zou de taak bij niemand staan, en er komt geen tweede.
    if (!personen.length) throw new SparFout('De agenda is even niet te lezen. Probeer het zo opnieuw.', 503)
    const persoon = s.persoon_id && personen.some((p) => p.id === s.persoon_id) ? s.persoon_id : ik
    const itemId = await maakAppTaak(admin, {
      bron_ref: stapRef(r.id, s.id), titel: `${klant ? `${klant}: ` : ''}${s.wat}`,
      beschrijving: `Volgende stap uit ${r.titel.toLowerCase()}.`, deadline: s.tegen, lijst: 'nextgenmedia',
      toegewezen: persoon ? [persoon] : [], client_id: r.client_id, gemaakt_door: wie.naam ?? 'De app',
    })
    stappen[i] = { ...s, agenda_id: itemId }
    nieuw++
  }
  const rapport = nieuw ? await zet(admin, r.id, { stappen }) : r
  return { rapport, nieuw }
}

/** Een kortlevende link naar de pdf (enkel na bevestigen). */
export async function pdfLink(admin: Admin, r: Pick<Sparrapport, 'pdf_pad'>, minuten = 10): Promise<string> {
  if (!r.pdf_pad) throw new SparFout('Er is nog geen pdf. Bevestig het rapport eerst.', 404)
  const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(r.pdf_pad, minuten * 60)
  if (error || !data?.signedUrl) throw new SparFout('De pdf is niet te openen.', 500)
  return data.signedUrl as string
}

/** De soort van een meeting aanpassen (ook achteraf, bv. een sessie die al voorbij is). */
export async function zetMeetingSoort(admin: Admin, meetingId: string, soort: unknown): Promise<SparMeeting> {
  const m = await leesSparMeeting(admin, meetingId)
  const s = leesMeetingSoort(soort)
  if (s === 'sparren' && !m.client_id) throw new SparFout('Maandelijks sparren hoort bij een klant. Koppel de meeting eerst aan een klant.')
  if (!s && (await rapportVanMeeting(admin, m.id))) throw new SparFout('Deze sessie heeft al een rapport en blijft een sparsessie.', 409)
  const { data, error } = await admin.from('klant_meetings').update({ meeting_soort: s, updated_at: nu() }).eq('id', m.id).select(MEETING_KOL).single()
  if (error) throw new SparFout(error.message, 500)
  return data as SparMeeting
}

// ── Op te volgen en klantapp ───────────────────────────────────────────────

/** Sparsessies zonder verstuurd rapport na de termijn (Instellingen → Werking). Geen termijn = niets. */
export async function sparOpvolging(admin: Admin): Promise<{ meeting: SparMeeting; deadline: string; rapport: Pick<Sparrapport, 'id' | 'status'> | null }[]> {
  const dagen = (await leesInstellingen()).werking.uitvoering.sparren.rapport_dagen
  if (dagen === null) return []
  const vandaag = vandaagBrussel()
  const sinds = new Date(Date.now() - 120 * 86400000).toISOString()
  const { data: ms, error } = await admin.from('klant_meetings').select(MEETING_KOL).eq('meeting_soort', 'sparren').neq('status', 'geannuleerd').lte('ends_at', nu()).gte('ends_at', sinds).order('ends_at').limit(300)
  stopBijLeesfout({ error })
  const meetings = (ms ?? []) as SparMeeting[]
  if (!meetings.length) return []
  const rs = await lijstOfFout(admin.from('sparrapporten').select('id, meeting_id, status').in('meeting_id', meetings.map((m) => m.id)))
  const per = new Map((rs as { id: string; meeting_id: string; status: RapportStatus }[]).map((r) => [r.meeting_id, r]))
  return meetings.map((m) => {
    const rapport = per.get(m.id) ?? null
    const deadline = rapportTeLaat(m, rapport, dagen, vandaag)
    return deadline ? { meeting: m, deadline, rapport } : null
  }).filter((x): x is NonNullable<typeof x> => !!x)
}

/** Klantapp: enkel wat verstuurd is, altijd op de geresolveerde klant. Niet te lezen is een fout, geen "nog geen rapport". */
export async function portaalRapporten(admin: Admin, clientId: string): Promise<KlantRapport[]> {
  const { data, error } = await admin.from('sparrapporten').select('*').eq('client_id', moetId(clientId, 'Klant')).eq('status', 'verstuurd').order('verstuurd_op', { ascending: false }).limit(100)
  stopBijLeesfout({ error })
  const rapporten = ((data ?? []) as Record<string, unknown>[]).map(naarRapport)
  const ids = rapporten.map((r) => r.meeting_id).filter((x): x is string => !!x)
  const ms = ids.length ? await lijstOfFout(admin.from('klant_meetings').select('id, starts_at').in('id', ids)) : []
  const start = new Map((ms as { id: string; starts_at: string }[]).map((m) => [m.id, m.starts_at]))
  return rapporten.map((r) => klantWeergave(r, dagBrussel(start.get(r.meeting_id ?? '') ?? r.created_at)))
}

/** Klantapp: de pdf van één verstuurd rapport van deze klant, of null. */
export async function portaalPdf(admin: Admin, clientId: string, id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !UUID.test(id)) return null
  const { data, error } = await admin.from('sparrapporten').select('pdf_pad, status, client_id').eq('id', id).maybeSingle()
  nietTeLezen(error)
  const r = data as { pdf_pad: string | null; status: string; client_id: string } | null
  if (!r || r.client_id !== clientId || r.status !== 'verstuurd' || !r.pdf_pad) return null
  return pdfLink(admin, r, 5)
}

