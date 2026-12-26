import 'server-only'
import { createHash, randomBytes, randomUUID } from 'crypto'
import { datumRegel, leesHandtekening, controleerNaam } from '@/lib/contracten/tegenhandtekening'
import { baseUrl, sendEmail, sendEmailMetAfzenderTerugval, EMAIL_FROM, resendKeyFor } from '@/lib/email'
import { logPoging, looptNog, magNogEens, MAIL_BEZIG, type Poging } from '@/lib/email-poging'
import { mailSleutel } from '@/lib/email-verzoek'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { mailMerkVan, MERK_STIJL } from '@/lib/merk-mail'
import { INFO_ADRES } from '@/lib/meetings/meeting-mail'
import { pdfInfo, stempelBlok, type Invulling } from './pdf'
import { laadVelden, VeldFout } from './velden-server'
import { controleerOnsNieuw, controleerPartijWaarden, invulling, veldenNaAanpassing, type AcVeld, type VeldWaarden } from './velden'
import { leesContractPdf } from './ai'
import {
  blokRegels, controleerMapnaam, controleerVelden, downloadNaam, handtekeningenOns, magIn, onsKlaar, padNaam, persoonVan, redenOnsNiet, redenPartijNiet, standaardZone, tekenaarsOns, wieMoetNog, zoneOfNull, zoneVoor,
  type AcKlant, type AcVoorstel, type AlgemeenContract, type Map, type OnsHandtekening, type Zone,
} from './model'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { inBlokken } from '@/lib/alle-rijen'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { haalBestand } from '@/lib/opslag-lezen'
import { tochBewaard } from '@/lib/toch-bewaard'
import { isBeveiligdePdf, PDF_BEVEILIGD } from '@/lib/contracten/pdf-opgeladen-server'

/**
 * Algemene contracten, de serverkant (regels in ./model.ts). Enkel de
 * zaakvoerders (admins) komen hier; de andere partij enkel via een
 * persoonlijke link (algemene_contract_links, enkel de SHA-256).
 *
 * Bestanden in de privébucket `algemene-contracten`:
 *   origineel/<uuid>/<naam>.pdf          het opgeladen document, verandert nooit
 *   getekend/<id>-<tijd>-<wie>.pdf       elke handtekening = een nieuwe kopie (huidig_pad)
 *   handtekeningen/<id>-<wie>-<tijd>.png de tekening zelf, als bewijs
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
export const AC_BUCKET = 'algemene-contracten'
const MAX = 50 * 1024 * 1024
const MAX_BIJLAGE = 10 * 1024 * 1024
const LINK_DAGEN = 30

export class AcFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const sha = (b: Uint8Array | Buffer) => createHash('sha256').update(b).digest('hex')
const tokenHash = (t: string) => createHash('sha256').update(`ac-link:${t}`).digest('hex')
const veiligeNaam = (naam: string) => naam.normalize('NFKD').replace(/[^\w.\-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 120) || 'document.pdf'
const stempel = (op: string) => op.replace(/[^0-9]/g, '').slice(0, 17)
const basis = () => baseUrl().replace(/\/$/, '')

const KOLOMMEN_BASIS = 'id, map_id, titel, tegenpartij, tegenpartij_email, labels, notitie, begin_datum, eind_datum, bestand_naam, bestand_grootte, ons_nodig, ondertekenaar, ons_tekenaars, ons_zones, ons_handtekeningen, ons_zone, ons_getekend_op, ons_getekend_door, partij_nodig, partij_zone, partij_getekend_op, partij_naam, partij_geopend_op, laatst_verstuurd_op, gearchiveerd_op, created_at, created_by, updated_at, versie, paginas'
/** Met de klant (client_id, sinds 6 dec 2026). Ontbreekt die kolom nog, dan leest de module zonder. */
export const KOLOMMEN = `${KOLOMMEN_BASIS}, client_id`
const zonderKlantKolom = (e: { message?: string } | null | undefined) => !!e && /client_id/.test(e.message ?? '')

type Volledig = AlgemeenContract & { bestand_pad: string; huidig_pad: string | null; paginas: number | null }

export async function logEvent(admin: Admin, contractId: string, actie: string, door: string | null, details?: Record<string, unknown>) {
  await admin.from('algemene_contract_events').insert({ contract_id: contractId, actie, door, details: details ?? null }).then(() => null, () => null)
}

/** De namen van deze klanten (voor de filter en de lijst). Lukt het lezen niet, dan een fout: anders heet elke klant "Onbekende klant". */
export async function klantNamen(admin: Admin, ids: (string | null | undefined)[]): Promise<AcKlant[]> {
  const uniek = Array.from(new Set(ids.filter((x): x is string => !!x)))
  if (!uniek.length) return []
  const uit: AcKlant[] = []
  for (let i = 0; i < uniek.length; i += 150) {
    const rijen = await lijstOfFout<{ id: string; company_name: string }>(admin.from('clients').select('id, company_name').in('id', uniek.slice(i, i + 150)))
    for (const k of rijen) uit.push({ id: k.id, naam: k.company_name })
  }
  return uit.sort((a, b) => a.naam.localeCompare(b.naam, 'nl'))
}

/** Alles voor het overzicht: mappen, contracten (ook gearchiveerde, het scherm filtert) en de klanten die eraan hangen. */
export async function laadOverzicht(admin: Admin): Promise<{ mappen: Map[]; contracten: AlgemeenContract[]; klanten: AcKlant[] }> {
  const lees = (kol: string) => admin.from('algemene_contracten').select(kol).order('created_at', { ascending: false }).limit(2000)
  const [m, c0] = await Promise.all([
    // select('*'): parent_id (submappen) bestaat pas na de migratie.
    admin.from('algemene_contract_mappen').select('*').order('volgorde').order('naam'),
    lees(KOLOMMEN),
  ])
  if (m.error) throw new AcFout(/does not exist|could not find/i.test(m.error.message) ? 'De tabellen voor algemene contracten bestaan nog niet. Draai supabase/migrations/99999999_SYNC_ALL.sql.' : m.error.message, 500)
  const c = zonderKlantKolom(c0.error) ? await lees(KOLOMMEN_BASIS) : c0
  stopBijLeesfout(c)
  const mappen = ((m.data ?? []) as Map[]).map((x) => ({ id: x.id, naam: x.naam, volgorde: x.volgorde, parent_id: x.parent_id ?? null }))
  const contracten = ((c.data ?? []) as AlgemeenContract[]).map((x) => ({ ...x, labels: x.labels ?? [], client_id: x.client_id ?? null }))
  const klanten = await klantNamen(admin, contracten.map((x) => x.client_id))
  return { mappen, contracten, klanten }
}

export async function laadContract(admin: Admin, id: string): Promise<Volledig> {
  const lees = (kol: string) => admin.from('algemene_contracten').select(`${kol}, bestand_pad, huidig_pad`).eq('id', id).maybeSingle()
  let r = await lees(KOLOMMEN)
  if (zonderKlantKolom(r.error)) r = await lees(KOLOMMEN_BASIS)
  const data = rijOfFout<Volledig | null>(r)
  if (!data) throw new AcFout('Contract niet gevonden.', 404)
  return { ...data, labels: data.labels ?? [], client_id: data.client_id ?? null }
}

/** Hetzelfde voor een pagina: null als het contract niet bestaat, een fout als het niet te lezen is. */
export const vindContract = (admin: Admin, id: string): Promise<Volledig | null> =>
  laadContract(admin, id).catch((e) => { if (e instanceof AcFout && e.status === 404) return null; throw e })

/**
 * De algemene contracten van één klant, voor de klantfiche (enkel zaakvoerders roepen dit aan).
 * Met het pad van de map; gearchiveerde ook, het scherm zet ze onderaan.
 */
export async function contractenVanKlant(admin: Admin, clientId: string): Promise<(AlgemeenContract & { map_pad: string | null })[]> {
  const [m, c] = await Promise.all([
    admin.from('algemene_contract_mappen').select('*'),
    admin.from('algemene_contracten').select(KOLOMMEN).eq('client_id', clientId).order('created_at', { ascending: false }).limit(200),
  ])
  // Niet kunnen lezen is niet "nog geen contracten" op de klantfiche.
  stopBijLeesfout(m, c)
  const mappen = ((m.data ?? []) as Map[]).map((x) => ({ id: x.id, naam: x.naam, volgorde: x.volgorde, parent_id: x.parent_id ?? null }))
  return ((c.data ?? []) as AlgemeenContract[]).map((x) => ({ ...x, labels: x.labels ?? [], map_pad: padNaam(mappen, x.map_id) }))
}

export async function tijdlijn(admin: Admin, id: string) {
  return lijstOfFout<{ actie: string; door: string | null; details: Record<string, unknown> | null; created_at: string }>(
    admin.from('algemene_contract_events').select('actie, door, details, created_at').eq('contract_id', id).order('created_at', { ascending: false }).limit(100))
}

// ── Opladen en aanmaken ─────────────────────────────────────────────────────

/** Een ondertekende uploadlink: de browser laadt de PDF rechtstreeks op. */
export async function uploadLink(admin: Admin, naam: string, grootte: number): Promise<{ pad: string; token: string; bucket: string }> {
  if (!/\.pdf$/i.test(naam)) throw new AcFout('Enkel PDF. Een Word-document sla je eerst op als PDF (Bestand → Opslaan als → PDF).')
  if (!Number.isFinite(grootte) || grootte <= 0) throw new AcFout('Leeg bestand.')
  if (grootte > MAX) throw new AcFout('Het bestand is groter dan 50 MB.')
  const pad = `origineel/${randomUUID()}/${veiligeNaam(naam)}`
  const { data, error } = await admin.storage.from(AC_BUCKET).createSignedUploadUrl(pad)
  if (error || !data?.token) throw new AcFout(error?.message ?? 'Uploadlink maken mislukt', 500)
  return { pad, token: data.token as string, bucket: AC_BUCKET }
}

export async function maakContract(admin: Admin, b: Record<string, unknown>, door: { email: string | null; userId: string }): Promise<string> {
  const pad = typeof b.pad === 'string' && /^origineel\/[0-9a-f-]{36}\/[^/]+$/i.test(b.pad) ? b.pad : null
  if (!pad) throw new AcFout('Laad eerst een PDF op.')
  const c = controleerVelden(b)
  if ('fout' in c) throw new AcFout(c.fout)
  const { data: bestand, error } = await admin.storage.from(AC_BUCKET).download(pad)
  if (error || !bestand) throw new AcFout('De PDF is niet (volledig) opgeladen. Probeer opnieuw.')
  const bytes = new Uint8Array(await bestand.arrayBuffer())
  if (!bytes.length) throw new AcFout('De PDF is leeg.')
  if (Buffer.from(bytes.slice(0, 1024)).toString('latin1').indexOf('%PDF') === -1) throw new AcFout('Dit is geen PDF.')
  let paginas = 1, beveiligd = false
  try { ({ paginas, beveiligd } = await pdfInfo(bytes)) } catch { throw new AcFout('De PDF kan niet gelezen worden (beschadigd of beveiligd).') }
  // Enkel bewaren kan altijd; moet er iemand op tekenen, dan zeggen we het nu en niet pas bij het tekenen.
  if (beveiligd && (c.velden.ons_nodig || c.velden.partij_nodig)) throw new AcFout(PDF_BEVEILIGD)
  const naam = typeof b.bestand_naam === 'string' && b.bestand_naam.trim() ? b.bestand_naam.trim().slice(0, 200) : pad.split('/').pop()
  // Dezelfde PDF nog eens (het antwoord van de eerste keer kwam niet aan): hetzelfde contract, geen tweede.
  const { data: al, error: alFout } = await admin.from('algemene_contracten').select('id, created_at, updated_at').eq('bestand_pad', pad).limit(1)
  if (alFout) throw new AcFout('Het contract kon niet bewaard worden. Probeer het zo opnieuw.', 503)
  if (al?.length) {
    const { id, created_at, updated_at } = al[0] as { id: string; created_at: string; updated_at: string }
    // Paste nog niemand het aan, dan geldt wat er nu ingevuld is.
    if (updated_at && updated_at === created_at) await wijzigContract(admin, id, { ...b, updated_at }, door.email)
    return id
  }
  // De plaats van de handtekeningen blijft leeg: dan geldt de standaardplek tot de app of iemand van ons er een kiest.
  const rij: Record<string, unknown> = {
    ...c.velden, bestand_pad: pad, bestand_naam: naam, bestand_grootte: bytes.length, bestand_sha256: sha(bytes), paginas,
    created_by: door.email, created_by_user: door.userId,
  }
  let r = await admin.from('algemene_contracten').insert(rij).select('id').single()
  if (zonderKlantKolom(r.error)) { delete rij.client_id; r = await admin.from('algemene_contracten').insert(rij).select('id').single() }
  const { data, error: insFout } = r
  if (insFout || !data) throw new AcFout(insFout?.message ?? 'Bewaren mislukt', 500)
  await logEvent(admin, data.id, 'opgeladen', door.email, { bestand: naam, paginas, sha256: sha(bytes) })
  return data.id as string
}

// ── Aanpassen, archiveren, verwijderen ──────────────────────────────────────

const INTUSSEN = 'Dit contract werd intussen aangepast. Herlaad de pagina.'
const NET_GETEKEND = 'Er werd net getekend op dit contract. Herlaad de pagina en probeer opnieuw.'

/**
 * Gegevens, plaatsen en archiveren. `ik` = wie dit vraagt: `mijn_zone` bewaart de plaats van jouw handtekening.
 * Wie van ons tekent aanpassen herrekent of al onze handtekeningen er zijn (een nieuwe persoon = weer "wacht op ons").
 * De gegevens komen met `updated_at` (het contract zoals het scherm het zag): paste iemand het intussen aan, dan
 * weigert de server. Zonder (een tabblad van vroeger, dat het hele formulier stuurt) ook. Eén actie (map, archief,
 * een plaats) mag altijd. Geeft terug wanneer het contract nu het laatst aangepast is.
 */
export async function wijzigContract(admin: Admin, id: string, b: Record<string, unknown>, door: string | null, ik?: string | null): Promise<string | null> {
  const c = await laadContract(admin, id)
  const gezien = typeof b.updated_at === 'string' ? b.updated_at : null
  if (gezien ? gezien !== c.updated_at : 'titel' in b) throw new AcFout(INTUSSEN, 409)
  const upd: Record<string, unknown> = {}
  const v = controleerVelden(b, true)
  if ('fout' in v) throw new AcFout(v.fout)
  Object.assign(upd, v.velden)
  const h = handtekeningenOns(c)
  if ('ons_zone' in b) upd.ons_zone = zoneOfNull(b.ons_zone, c.paginas ?? undefined)
  if ('mijn_zone' in b) {
    const p = persoonVan(ik)
    const z = zoneOfNull(b.mijn_zone, c.paginas ?? undefined)
    if (p && z) upd.ons_zones = { ...(c.ons_zones ?? {}), [p]: z }
  }
  if ('partij_zone' in b) upd.partij_zone = zoneOfNull(b.partij_zone, c.paginas ?? undefined)
  if ('archief' in b) upd.gearchiveerd_op = b.archief ? new Date().toISOString() : null
  // Wat al getekend werd, blijft "nodig": een handtekening verdwijnt nooit uit de status.
  if (upd.ons_nodig === false && h.length) delete upd.ons_nodig
  if (upd.partij_nodig === false && c.partij_getekend_op) delete upd.partij_nodig
  // Wie getekend heeft, blijft op de lijst van wie tekent.
  if ('ons_tekenaars' in upd && h.length) {
    const lijst = [...((upd.ons_tekenaars as string[] | null) ?? [])]
    for (const x of h) if (!lijst.some((p) => p.toLowerCase() === x.persoon.toLowerCase())) lijst.push(x.persoon)
    upd.ons_tekenaars = lijst
  }
  if ('ons_tekenaars' in upd) {
    const na = { ...c, ...upd } as typeof c
    const klaar = !!na.ons_nodig && onsKlaar(na, h)
    // De handtekeningen apart bewaren (ook die van vóór de lijst), zodat er nooit één verloren gaat.
    if (h.length) upd.ons_handtekeningen = h
    if (klaar && !c.ons_getekend_op) { upd.ons_getekend_op = h[h.length - 1].op; upd.ons_getekend_door = h.map((x) => x.naam).join(' en ') }
    if (!klaar && c.ons_getekend_op && na.ons_nodig) { upd.ons_getekend_op = null; upd.ons_getekend_door = null }
  }
  // Enkel wat echt verandert (zo telt "naar dezelfde map slepen" niet als aanpassing).
  for (const k of Object.keys(upd)) if (k in c && JSON.stringify((c as Record<string, unknown>)[k] ?? null) === JSON.stringify(upd[k] ?? null) && !['ons_handtekeningen', 'ons_getekend_op', 'ons_getekend_door'].includes(k)) delete upd[k]
  if (!Object.keys(upd).length) return c.updated_at ?? null
  if ('client_id' in upd && upd.client_id) {
    const k = rijOfFout(await admin.from('clients').select('id').eq('id', upd.client_id).maybeSingle())
    if (!k) throw new AcFout('Die klant bestaat niet (meer).')
  }
  // Vraagt iemand er nu een handtekening bij, dan moet die ook op de PDF kunnen.
  if (upd.ons_nodig || upd.partij_nodig) {
    const bestand = await haalBestand(admin.storage.from(AC_BUCKET).download(c.huidig_pad ?? c.bestand_pad))
    if (bestand && (await pdfInfo(new Uint8Array(await bestand.arrayBuffer()))).beveiligd) throw new AcFout(PDF_BEVEILIGD)
  }
  const schrijf = (u: Record<string, unknown>) => {
    const q = admin.from('algemene_contracten').update({ ...u, updated_at: new Date().toISOString() }).eq('id', id).eq('versie', c.versie)
    return (gezien ? q.eq('updated_at', gezien) : q).select('id, updated_at')
  }
  let r = await schrijf(upd)
  if (zonderKlantKolom(r.error) && 'client_id' in upd) {
    delete upd.client_id
    if (!Object.keys(upd).length) throw new AcFout('Een klant koppelen kan pas als de databank bijgewerkt is.', 503)
    r = await schrijf(upd)
  }
  const { data: gelukt, error } = r
  if (error) throw new AcFout(error.message, 500)
  if (!(gelukt ?? []).length) throw new AcFout(gezien ? INTUSSEN : NET_GETEKEND, 409)
  const velden = Object.keys(upd).filter((k) => !k.endsWith('_zone') && !['ons_zones', 'ons_handtekeningen', 'ons_getekend_op', 'ons_getekend_door', 'ondertekenaar'].includes(k))
  if ('archief' in b) await logEvent(admin, id, b.archief ? 'gearchiveerd' : 'teruggezet', door)
  else if (velden.length === 1 && velden[0] === 'map_id') {
    // Verplaatst (ook door te slepen): naar welke map, met het pad erbij.
    // Zijn de mappen even niet te lezen, dan enkel "Verplaatst" en nooit "naar Zonder map".
    const { data: rijen, error: mapFout } = await admin.from('algemene_contract_mappen').select('*')
    const mappen = ((rijen ?? []) as Map[]).map((x) => ({ ...x, parent_id: x.parent_id ?? null }))
    await logEvent(admin, id, 'verplaatst', door, mapFout ? undefined : { naar: padNaam(mappen, (upd.map_id as string | null) ?? null) ?? 'Zonder map', van: padNaam(mappen, c.map_id) ?? 'Zonder map' })
  } else if (velden.length) await logEvent(admin, id, 'aangepast', door, { velden })
  return gelukt[0].updated_at ?? null
}

/** Verwijderen kan enkel zolang niemand tekende (een vergissing bij het opladen); anders archiveren. */
export async function verwijderContract(admin: Admin, id: string): Promise<void> {
  const c = await laadContract(admin, id)
  if (handtekeningenOns(c).length || c.partij_getekend_op) throw new AcFout('Er staat al een handtekening op. Archiveer het contract in de plaats.', 409)
  const { data: weg, error } = await admin.from('algemene_contracten').delete().eq('id', id).eq('versie', c.versie).select('id')
  if (error) throw new AcFout(error.message, 500)
  if (!(weg ?? []).length) throw new AcFout(NET_GETEKEND, 409)
  // Pas daarna de PDF, en enkel als geen ander contract ze gebruikt. Lukt dat nu niet, dan ruimt de planner ze op.
  const los = await zonderContract(admin, [c.bestand_pad]).catch(() => [])
  if (los.length) await admin.storage.from(AC_BUCKET).remove(los).catch(() => null)
}

// ── Mappen ──────────────────────────────────────────────────────────────────

export async function mapActie(admin: Admin, b: Record<string, unknown>, door: string | null): Promise<void> {
  const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null)
  const id = uuid(b.id)
  const { data: rijen, error: leesFout } = await admin.from('algemene_contract_mappen').select('*')
  if (leesFout) throw new AcFout('De mappen konden niet gelezen worden. Probeer het zo opnieuw.', 503)
  const mappen = ((rijen ?? []) as Map[]).map((x) => ({ ...x, parent_id: x.parent_id ?? null }))
  const heeftOuderKolom = (rijen ?? []).length === 0 || 'parent_id' in ((rijen ?? [])[0] ?? {})
  // In welke map (null = bovenaan); enkel als het verzoek het vraagt.
  const vraagtOuder = 'parent_id' in b
  const ouder = vraagtOuder ? uuid(b.parent_id) : undefined
  if (vraagtOuder && ouder && !heeftOuderKolom) throw new AcFout('Submappen zijn nog niet beschikbaar: de databank wordt nog bijgewerkt.', 503)
  const dubbel = (e: { message: string }, tekst = 'Daar staat al een map met die naam.') => {
    const ja = /duplicate|unique/i.test(e.message)
    throw new AcFout(ja ? tekst : e.message, ja ? 409 : 500)
  }

  if (b.actie === 'maak') {
    const n = controleerMapnaam(b.naam)
    if ('fout' in n) throw new AcFout(n.fout)
    if (ouder && !magIn(mappen, null, ouder)) throw new AcFout('Zo diep kunnen mappen niet. Maak de map een niveau hoger.')
    const { error } = await admin.from('algemene_contract_mappen').insert({ naam: n.naam, volgorde: 50, created_by: door, ...(ouder ? { parent_id: ouder } : {}) })
    if (error) dubbel(error)
    return
  }
  if (b.actie === 'hernoem') {
    if (!id) throw new AcFout('Ongeldige map.')
    const n = controleerMapnaam(b.naam)
    if ('fout' in n) throw new AcFout(n.fout)
    if (vraagtOuder && !magIn(mappen, id, ouder ?? null)) throw new AcFout('Een map kan niet in zichzelf of in een eigen submap, en niet zo diep.')
    const { error } = await admin.from('algemene_contract_mappen').update({ naam: n.naam, ...(vraagtOuder && heeftOuderKolom ? { parent_id: ouder ?? null } : {}) }).eq('id', id)
    if (error) dubbel(error)
    return
  }
  if (b.actie === 'verwijder') {
    if (!id) throw new AcFout('Ongeldige map.')
    // Niets gaat verloren: submappen en contracten schuiven een niveau hoger. Pas als dat gelukt is, gaat de map weg.
    const boven = mappen.find((m) => m.id === id)?.parent_id ?? null
    if (heeftOuderKolom) {
      const { error: subFout } = await admin.from('algemene_contract_mappen').update({ parent_id: boven }).eq('parent_id', id)
      if (subFout) dubbel(subFout, 'Een submap heeft dezelfde naam als een map een niveau hoger. Geef ze eerst een andere naam.')
    }
    const { error: cFout } = await admin.from('algemene_contracten').update({ map_id: boven }).eq('map_id', id)
    if (cFout) throw new AcFout(cFout.message, 500)
    const { error } = await admin.from('algemene_contract_mappen').delete().eq('id', id)
    if (error) throw new AcFout(error.message, 500)
    return
  }
  throw new AcFout('Onbekende actie.')
}

// ── PDF bekijken en downloaden ──────────────────────────────────────────────

/** Een kortlevende link naar de huidige versie (met alle handtekeningen) of het origineel. */
export async function pdfLink(admin: Admin, c: Volledig, o: { origineel?: boolean; download?: boolean; seconden?: number } = {}): Promise<string | null> {
  const pad = o.origineel ? c.bestand_pad : c.huidig_pad ?? c.bestand_pad
  const naam = o.origineel ? (c.bestand_naam ?? 'origineel.pdf') : downloadNaam(c)
  const { data } = await admin.storage.from(AC_BUCKET).createSignedUrl(pad, o.seconden ?? 300, o.download ? { download: naam } : undefined)
  return data?.signedUrl ?? null
}

// ── Tekenen ─────────────────────────────────────────────────────────────────

/** Een handtekening op de huidige versie zetten en die als nieuwe kopie bewaren. */
async function stempelEnBewaar(admin: Admin, c: Volledig, wie: 'ons' | 'partij', png: Buffer, zone: unknown, regels: string[], op: string, velden?: Invulling): Promise<{ pad: string; zone: Zone; voor: string; na: string }> {
  const { data: bestand, error } = await admin.storage.from(AC_BUCKET).download(c.huidig_pad ?? c.bestand_pad)
  if (error || !bestand) throw new AcFout('De PDF werd niet gevonden in de opslag.', 500)
  const bron = new Uint8Array(await bestand.arrayBuffer())
  let g: { bytes: Uint8Array; zone: Zone }
  try { g = await stempelBlok(bron, png, zone, regels, velden) } catch (e) {
    if (isBeveiligdePdf(e)) throw new AcFout(wie === 'ons' ? PDF_BEVEILIGD : 'Op deze PDF kan geen handtekening geplaatst worden. Er is nog niets ondertekend. Neem contact op met NextGenMedia.', 409)
    throw new AcFout(`De handtekening kon niet op de PDF gezet worden (${e instanceof Error ? e.message : 'onbekende fout'}).`, 500)
  }
  const pad = `getekend/${c.id}-${stempel(op)}-${wie}.pdf`
  const { error: upFout } = await admin.storage.from(AC_BUCKET).upload(pad, Buffer.from(g.bytes), { contentType: 'application/pdf', upsert: false })
  if (upFout) throw new AcFout(`Bewaren van de PDF mislukt: ${upFout.message}`, 500)
  await admin.storage.from(AC_BUCKET).upload(`handtekeningen/${c.id}-${wie}-${stempel(op)}.png`, png, { contentType: 'image/png', upsert: false }).catch(() => null)
  return { pad, zone: g.zone, voor: sha(bron), na: sha(g.bytes) }
}

/** Viel enkel het antwoord weg, dan staat de handtekening er toch en gaat alles gewoon verder; anders de fout. */
async function zelfGetekend(admin: Admin, id: string, pad: string, fout: { message: string }): Promise<{ id: string }[]> {
  const eigen = await tochBewaard<{ id: string }>(() => admin.from('algemene_contracten').select('id').eq('id', id).eq('huidig_pad', pad))
  if (!eigen.length) throw new AcFout(fout.message, 500)
  return eigen
}

/** De velden van het contract, met wat iemand bij het tekenen verplaatste, toevoegde of weghaalde. */
async function veldenVoorTekenen(admin: Admin, c: Volledig, defs: unknown): Promise<{ velden: AcVeld[]; waarden: VeldWaarden; aangepast: boolean }> {
  const v = await laadVelden(admin, c.id).catch((e) => { throw e instanceof VeldFout ? new AcFout(e.message, e.status) : e })
  if (defs === undefined || defs === null) return { ...v, aangepast: false }
  return { velden: veldenNaAanpassing(v.velden, defs, v.waarden, c.paginas ?? 1), waarden: v.waarden, aangepast: true }
}

/** De kolommen van de velden: enkel als er iets aan veranderde (zonder velden blijft het tekenen zoals vroeger). */
function veldKolommen(v: { velden: AcVeld[]; waarden: VeldWaarden; aangepast: boolean }, wie: 'ons' | 'partij', nieuw: Record<string, string>): Record<string, unknown> {
  const uit: Record<string, unknown> = {}
  if (v.aangepast) uit.velden = v.velden
  if (Object.keys(nieuw).length) uit.veld_waarden = { ...v.waarden, [wie]: { ...v.waarden[wie], ...nieuw } }
  return uit
}

/**
 * Eén van ons tekent, met de naam uit het account en datum en uur van tekenen.
 * Elke aangeduide persoon tekent apart; wie niet aangeduid was, mag ook tekenen en komt erbij.
 * Pas als iedereen getekend heeft, staat het contract op "getekend" (ons_getekend_op).
 */
export async function tekenOns(admin: Admin, id: string, b: Record<string, unknown>, door: { userId: string; email: string | null; naam: string; ip?: string | null; ua?: string | null }): Promise<{ op: string; klaar: boolean; nog: string[] }> {
  const c = await laadContract(admin, id)
  const naam = controleerNaam(door.naam)
  if (!naam) throw new AcFout('Je naam ontbreekt op je account. Vul ze in bij Mijn account.')
  const persoon = persoonVan(naam)
  const reden = redenOnsNiet(c, persoon)
  if (reden) throw new AcFout(reden, /al ondertekend/.test(reden) ? 409 : 400)
  const hand = leesHandtekening(b.handtekening)
  if (!hand.ok) throw new AcFout(hand.fout)
  // Onze invulvelden (datum, naam, functie …): enkel wat nog niet op de pdf staat; verplicht en leeg = weigeren.
  const v = await veldenVoorTekenen(admin, c, b.veld_defs)
  const ingevuld = controleerOnsNieuw(v.velden, v.waarden, b.velden)
  if (!ingevuld.ok) throw new AcFout(ingevuld.fout)
  const op = new Date().toISOString()
  const r = await stempelEnBewaar(admin, c, 'ons', Buffer.from(hand.base64, 'base64'), b.zone ?? zoneVoor(c, persoon!, c.paginas ?? 1), blokRegels({ naam, namens: 'NextGen Agency BV', datum: datumRegel(op) }), op,
    invulling(v.velden, ingevuld.waarden, 'ons'))
  const partijZone = 'partij_zone' in b ? zoneOfNull(b.partij_zone, c.paginas ?? undefined) : undefined
  const handtekeningen: OnsHandtekening[] = [...handtekeningenOns(c), { persoon: persoon!, naam, email: door.email, op, zone: r.zone }]
  const lijst = tekenaarsOns(c)
  const tekenaars = lijst.length && !lijst.some((p) => p.toLowerCase() === persoon!.toLowerCase()) ? [...lijst, persoon!] : lijst
  const na = { ...c, ons_tekenaars: tekenaars.length ? tekenaars : null }
  const klaar = onsKlaar(na, handtekeningen)
  let { data: gelukt, error } = await admin.from('algemene_contracten').update({
    huidig_pad: r.pad, huidig_sha256: r.na, versie: c.versie + 1, ons_zone: r.zone, ons_zones: { ...(c.ons_zones ?? {}), [persoon!]: r.zone },
    ...(partijZone !== undefined ? { partij_zone: partijZone } : {}),
    ons_handtekeningen: handtekeningen, ...(tekenaars.length ? { ons_tekenaars: tekenaars } : {}),
    ...veldKolommen(v, 'ons', ingevuld.waarden),
    ons_getekend_op: klaar ? c.ons_getekend_op ?? op : null, ons_getekend_door: klaar ? handtekeningen.map((x) => x.naam).join(' en ') : null,
    ...(c.ons_getekend_op ? {} : { ons_getekend_email: door.email, ons_user_id: door.userId }), updated_at: op,
  }).eq('id', id).eq('versie', c.versie).select('id')
  if (error) gelukt = await zelfGetekend(admin, id, r.pad, error)
  if (!(gelukt ?? []).length) throw new AcFout('Er werd net iets anders op dit contract getekend. Herlaad de pagina.', 409)
  await logEvent(admin, id, 'ons_getekend', door.email ?? naam, { naam, persoon, zone: r.zone, sha256_voor: r.voor, sha256_na: r.na, ip: door.ip ?? null, ua: door.ua ?? null, ...(Object.keys(ingevuld.waarden).length ? { velden: ingevuld.waarden } : {}) })
  const nog = tekenaars.filter((p) => !handtekeningen.some((x) => x.persoon.toLowerCase() === p.toLowerCase()))
  return { op, klaar, nog }
}

// ── Persoonlijke link voor de andere partij ─────────────────────────────────

export async function maakLink(admin: Admin, contractId: string, email: string | null, door: string | null): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const verloopt = new Date(Date.now() + LINK_DAGEN * 86_400_000).toISOString()
  const { error } = await admin.from('algemene_contract_links').insert({ contract_id: contractId, token_hash: tokenHash(token), email, verloopt_op: verloopt, created_by: door })
  if (error) throw new AcFout(error.message, 500)
  return `${basis()}/document/${token}`
}

/** Het contract achter een link, of null (onbekend, verlopen of gearchiveerd). */
export async function vindLink(admin: Admin, token: string): Promise<{ linkId: string; email: string | null; contract: Volledig } | null> {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) return null
  const l = rijOfFout<{ id: string; contract_id: string; email: string | null; verloopt_op: string } | null>(await admin.from('algemene_contract_links').select('id, contract_id, email, verloopt_op').eq('token_hash', tokenHash(token)).maybeSingle())
  if (!l || new Date(l.verloopt_op).getTime() < Date.now()) return null
  const contract = await vindContract(admin, l.contract_id)
  return contract && !contract.gearchiveerd_op ? { linkId: l.id, email: l.email ?? null, contract } : null
}

export async function markeerGeopend(admin: Admin, linkId: string, contractId: string): Promise<void> {
  const nu = new Date().toISOString()
  await admin.from('algemene_contract_links').update({ geopend_op: nu }).eq('id', linkId).is('geopend_op', null)
  const { data } = await admin.from('algemene_contracten').update({ partij_geopend_op: nu }).eq('id', contractId).is('partij_geopend_op', null).select('id')
  if ((data ?? []).length) await logEvent(admin, contractId, 'geopend', null)
}

/** De andere partij tekent via de link: naam, handtekening en akkoord verplicht. */
export async function tekenPartij(admin: Admin, token: string, b: Record<string, unknown>, meta: { ip: string | null; ua: string | null }): Promise<{ op: string; titel: string }> {
  const l = await vindLink(admin, token)
  if (!l) throw new AcFout('Deze link werkt niet meer. Vraag een nieuwe aan.', 404)
  const c = l.contract
  const reden = redenPartijNiet(c)
  if (reden) throw new AcFout(reden, c.partij_getekend_op ? 409 : 400)
  if (b.akkoord !== true) throw new AcFout('Bevestig dat je het document gelezen hebt en ondertekent.')
  const naam = controleerNaam(b.naam)
  if (!naam) throw new AcFout('Vul je volledige naam in.')
  const hand = leesHandtekening(b.handtekening)
  if (!hand.ok) throw new AcFout(hand.fout)
  // Hun invulvelden, zoals wij ze aanduidden; verplicht en leeg = weigeren.
  const v = await veldenVoorTekenen(admin, c, undefined)
  const ingevuld = controleerPartijWaarden(v.velden, b.velden)
  if (!ingevuld.ok) throw new AcFout(ingevuld.fout)
  const op = new Date().toISOString()
  const r = await stempelEnBewaar(admin, c, 'partij', Buffer.from(hand.base64, 'base64'), c.partij_zone ?? standaardZone('partij', c.paginas ?? 1), blokRegels({ naam, datum: datumRegel(op) }), op,
    invulling(v.velden, ingevuld.waarden, 'partij'))
  let { data: gelukt, error } = await admin.from('algemene_contracten').update({
    huidig_pad: r.pad, huidig_sha256: r.na, versie: c.versie + 1, partij_zone: r.zone,
    partij_getekend_op: op, partij_naam: naam, partij_email: l.email, partij_ip: meta.ip, partij_ua: meta.ua?.slice(0, 300) ?? null, updated_at: op,
    ...veldKolommen(v, 'partij', ingevuld.waarden),
  }).eq('id', c.id).eq('versie', c.versie).is('partij_getekend_op', null).select('id')
  if (error) gelukt = await zelfGetekend(admin, c.id, r.pad, error)
  if (!(gelukt ?? []).length) throw new AcFout('Er werd net iets anders op dit document getekend. Herlaad de pagina en probeer opnieuw.', 409)
  await logEvent(admin, c.id, 'partij_getekend', naam, { naam, email: l.email, zone: r.zone, sha256_voor: r.voor, sha256_na: r.na, ip: meta.ip, ua: meta.ua, ...(Object.keys(ingevuld.waarden).length ? { velden: ingevuld.waarden } : {}) })
  // Interne melding (geen klantmail): wie tekende wat.
  await sendEmail({
    to: INFO_ADRES,
    subject: `Getekend: ${c.titel}`,
    text: `${naam}${c.tegenpartij ? ` (${c.tegenpartij})` : ''} tekende "${c.titel}" op ${datumRegel(op)}.\n\n${basis()}/admin/algemene-contracten/${c.id}`,
  }).catch(() => null)
  return { op, titel: c.titel }
}

// ── Mailen ──────────────────────────────────────────────────────────────────

/**
 * De mail aan de andere partij, vanuit de MailComposer (voorbeeld en knop
 * Versturen; nooit automatisch). De knop opent een persoonlijke link (30
 * dagen) om te bekijken, downloaden en, als dat gevraagd is, te tekenen. De
 * huidige PDF gaat als bijlage mee (tot 10 MB). Het E-mail Center bewaart de
 * mail zonder de link.
 */
export async function verstuurMail(admin: Admin, id: string, b: Record<string, unknown>, door: { userId: string; email: string | null }): Promise<{ id: string | null; verstuurd_op: string; al_verstuurd?: boolean }> {
  const c = await laadContract(admin, id)
  if (c.gearchiveerd_op) throw new AcFout('Dit contract is gearchiveerd.')
  const aan = String(b.to_email ?? '').trim().toLowerCase()
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(aan)) throw new AcFout('Vul één geldig e-mailadres in.')
  const onderwerp = String(b.subject ?? '').trim().slice(0, 200)
  const tekst = String(b.body ?? '')
  if (!onderwerp) throw new AcFout('Het onderwerp is verplicht.')
  const sleutel = typeof b.verzend_sleutel === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(b.verzend_sleutel) ? b.verzend_sleutel : null
  let mislukt: string | null = null
  let bezig: Record<string, string | null> | null = null
  const zetVerstuurd = async (op: string) => {
    const { error } = await admin.from('algemene_contracten').update({ laatst_verstuurd_op: op, ...(c.tegenpartij_email ? {} : { tegenpartij_email: aan }) }).eq('id', id)
    if (error) throw new AcFout('De mail is vertrokken, maar dat staat nog niet bij het contract. Klik nog eens op Versturen: er vertrekt geen tweede mail.', 503)
  }
  if (sleutel) {
    // Weten we niet of deze mail al vertrok, dan vertrekt er nu niets.
    const { data: al, error: alFout } = await admin.from('email_messages').select('id, status, created_at, updated_at, to_email, related_id, subject, body, html').eq('verzend_sleutel', sleutel).maybeSingle()
    stopBijLeesfout({ error: alFout })
    if (al?.status === 'sent') {
      // Intussen aangepast in hetzelfde venster: niet doen alsof de nieuwe versie vertrok.
      if (al.to_email !== aan || al.subject !== onderwerp || (al.body ?? '') !== tekst) throw new AcFout(`Deze mail vertrok al naar ${al.to_email}, zonder je laatste aanpassing. Sluit het venster en open het opnieuw om nog een mail te sturen.`, 409)
      // Vertrokken, maar het contract zegt nog van niet (de databank antwoordde toen niet): nu wel.
      if (!c.laatst_verstuurd_op || c.laatst_verstuurd_op < al.created_at) await zetVerstuurd(al.created_at)
      return { id: al.id, verstuurd_op: al.created_at, al_verstuurd: true }
    }
    if (al?.status === 'bezig') bezig = al
    if (al?.status === 'error') mislukt = al.id
  }
  const merk = mailMerkVan(b.merk)
  const van = merk === 'nextgenmedia' ? EMAIL_FROM : MERK_STIJL[merk].van
  const knop = String(b.cta_text ?? '').trim() || 'Document bekijken'
  await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
  const handtekening = handtekeningVoor(door.email, merk)
  const htmlLog = buildEmailHtml({ bodyText: tekst, ctaText: knop, ctaLink: `${basis()}/document/(persoonlijke link)`, merk, handtekening })
  if (bezig) {
    // Bleef de regel op bezig staan, dan mag exact dezelfde mail nog eens (zie magNogEens), maar pas na een minuut: dan
    // loopt de eerste poging zeker niet meer.
    if (!(magNogEens(bezig) && bezig.related_id === id && bezig.to_email === aan && bezig.subject === onderwerp && bezig.body === tekst && bezig.html === htmlLog)) throw new AcFout(MAIL_BEZIG, 409)
    if (!(Date.now() - Date.parse(String(bezig.updated_at ?? bezig.created_at)) >= 60_000)) throw new AcFout('Deze mail wordt al verstuurd. Wacht een minuut en klik dan nog eens op Versturen: er vertrekt geen tweede mail.', 409)
  }
  const url = await maakLink(admin, id, aan, door.email)
  const html = buildEmailHtml({ bodyText: tekst, ctaText: knop, ctaLink: url, merk, handtekening })
  const text = buildEmailText({ bodyText: tekst, ctaText: knop, ctaLink: url, merk, handtekening })

  // Bijlage: de huidige versie (met alle handtekeningen), als ze klein genoeg is.
  let bijlage: { filename: string; content: string; contentType: string } | null = null
  if (b.bijlage !== false) {
    // Hapert de opslag, dan een fout: geen mail over een bijlage die er niet bij zit.
    const f = await haalBestand(admin.storage.from(AC_BUCKET).download(c.huidig_pad ?? c.bestand_pad))
    if (!f) throw new AcFout('De PDF werd niet gevonden in de opslag. Er is niets verstuurd.', 500)
    const buf = Buffer.from(await f.arrayBuffer())
    if (buf.length <= MAX_BIJLAGE) bijlage = { filename: downloadNaam(c), content: buf.toString('base64'), contentType: 'application/pdf' }
  }
  const t = () => new Date().toISOString()
  const log: Poging = bezig ? { id: bezig.id } : await logPoging(admin, mislukt, {
    to_email: aan, subject: onderwerp, body: tekst, html: htmlLog, from_email: van, kind: 'algemeen_contract', audience: 'extern',
    related_id: id, verzend_sleutel: sleutel, sent_by: door.userId, sent_by_email: door.email, updated_at: t(),
  })
  if (log.fout) throw new AcFout(log.fout, log.status)
  const logId = log.id
  // De persoonlijke link is elke keer anders: de sleutel gaat over wat er getypt en gekozen is, niet over de link.
  const res = await sendEmailMetAfzenderTerugval({
    to: aan, subject: onderwerp, text, html, from: merk === 'nextgenmedia' ? null : van, apiKey: resendKeyFor(merk),
    idempotencyKey: mailSleutel(sleutel, [aan, onderwerp, tekst, knop, merk, b.bijlage === false ? 'zonder bijlage' : 'met bijlage']), ...(bijlage ? { attachments: [bijlage] } : {}),
  })
  // Weigert de provider de sleutel van een poging die op bezig bleef staan, dan vertrok die mail al (met de vorige link).
  const weg = res.ok || (!!bezig && looptNog(res))
  if (logId) {
    const regel = admin.from('email_messages').update({ status: weg ? 'sent' : 'error', error: weg ? null : res.error ?? 'Onbekende fout', provider_id: res.id ?? null, updated_at: t() }).eq('id', logId)
    // Vertrok ze intussen via een andere poging, dan blijft ze verstuurd.
    await (weg ? regel : regel.eq('status', 'bezig'))
  }
  if (!weg) throw new AcFout(res.error || 'Verzenden mislukt')
  const op = t()
  await logEvent(admin, id, 'verstuurd', door.email, { aan, bijlage: !!bijlage, ter_ondertekening: c.partij_nodig && !c.partij_getekend_op })
  await zetVerstuurd(op)
  return { id: logId, verstuurd_op: op }
}

// ── Opruimen (planner) ──────────────────────────────────────────────────────

/**
 * Bestanden zonder contract uit de opslag halen: getekende versies en
 * handtekeningen van verwijderde contracten, en opgeladen PDF's die na een dag
 * nog bij geen contract horen (opladen begonnen, nooit bewaard). Bestanden
 * wissen kan enkel via de opslag-API, niet rechtstreeks in de databank.
 */
export async function ruimAlgemeneContractenOp(admin: Admin, max = 100): Promise<{ verwijderd: number }> {
  const { data: rijen, error } = await admin.from('algemene_contracten').select('id, bestand_pad')
  if (error) throw new Error(error.message)
  const ids = new Set(((rijen ?? []) as { id: string }[]).map((r) => r.id))
  const mappen = new Set(((rijen ?? []) as { bestand_pad: string }[]).map((r) => r.bestand_pad.split('/').slice(0, 2).join('/')))
  const weg: string[] = []
  const lijst = async (pad: string) => ((await admin.storage.from(AC_BUCKET).list(pad, { limit: 1000 })).data ?? []) as { name: string; id: string | null; created_at: string | null }[]
  for (const map of ['getekend', 'handtekeningen']) {
    for (const f of await lijst(map)) {
      const id = f.name.slice(0, 36)
      if (f.id && /^[0-9a-f-]{36}$/i.test(id) && !ids.has(id)) weg.push(`${map}/${f.name}`)
    }
  }
  const dag = Date.now() - 86_400_000
  for (const f of await lijst('origineel')) {
    if (f.id || mappen.has(`origineel/${f.name}`)) continue // f.id null = een map
    for (const g of await lijst(`origineel/${f.name}`)) {
      if (g.id && g.created_at && new Date(g.created_at).getTime() < dag) weg.push(`origineel/${f.name}/${g.name}`)
    }
  }
  const deel = (await zonderContract(admin, weg)).slice(0, max)
  if (deel.length) {
    const { error: e } = await admin.storage.from(AC_BUCKET).remove(deel)
    if (e) throw new Error(e.message)
  }
  return { verwijderd: deel.length }
}

/**
 * Wissen kan niet ongedaan: per bestand nog eens vragen of er echt geen contract bij hoort.
 * De lijst met alle contracten kan afgekapt zijn (de databank geeft hoogstens 1000 rijen)
 * of net een nieuw contract missen. Een fout stopt de ronde, dan verdwijnt er niets.
 */
async function zonderContract(admin: Admin, paden: string[]): Promise<string[]> {
  const idVan = (p: string) => (p.startsWith('origineel/') ? null : p.split('/')[1].slice(0, 36).toLowerCase())
  const bestaat = new Set<string>()
  const vraag = async (kolom: 'id' | 'bestand_pad', waarden: string[]) => {
    for (const blok of inBlokken([...new Set(waarden)], 50)) {
      const { data, error } = await admin.from('algemene_contracten').select(kolom).in(kolom, blok)
      if (error) throw new Error(error.message)
      for (const r of (data ?? []) as Record<string, string>[]) bestaat.add(r[kolom])
    }
  }
  await vraag('id', paden.map(idVan).filter((x): x is string => !!x))
  await vraag('bestand_pad', paden.filter((p) => !idVan(p)))
  return paden.filter((p) => !bestaat.has(idVan(p) ?? p))
}

// ── Gegevens uit de PDF lezen (voorstel bij het opladen) ────────────────────

/** Hoe groot een PDF mag zijn om te laten lezen (de AI aanvaardt tot ±32 MB per vraag, base64 maakt het een derde groter). */
const MAX_LEZEN = 15 * 1024 * 1024

/** Een net opgeladen PDF (nog geen contract) laten lezen: titel, map, andere partij, datums, wie tekent … Enkel een voorstel. */
export async function leesOpgeladenPdf(admin: Admin, pad: unknown): Promise<AcVoorstel | null> {
  if (typeof pad !== 'string' || !/^origineel\/[0-9a-f-]{36}\/[^/]+$/i.test(pad)) throw new AcFout('Laad eerst een PDF op.')
  const [{ data: bestand, error }, { data: rijen }] = await Promise.all([
    admin.storage.from(AC_BUCKET).download(pad),
    admin.from('algemene_contract_mappen').select('*'),
  ])
  if (error || !bestand) throw new AcFout('De PDF is niet (volledig) opgeladen.')
  const bytes = new Uint8Array(await bestand.arrayBuffer())
  if (!bytes.length || bytes.length > MAX_LEZEN) return null
  if (Buffer.from(bytes.slice(0, 1024)).toString('latin1').indexOf('%PDF') === -1) throw new AcFout('Dit is geen PDF.')
  const mappen = ((rijen ?? []) as Map[]).map((x) => ({ id: x.id, naam: x.naam, volgorde: x.volgorde, parent_id: x.parent_id ?? null }))
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
  return leesContractPdf(Buffer.from(bytes).toString('base64'), mappen, vandaag)
}

// ── Melding in het belletje: wat op jouw handtekening wacht ─────────────────

/** Eén melding voor wie nog moet tekenen (Marco, Bram, Chiara), net als de taak in het Command Center. */
export async function algemeneMeldingVoor(admin: Admin, userId: string): Promise<{ id: string; kind: string; priority: 'high' | 'med'; title: string; date: string | null; href: string }[]> {
  const { data: u } = await admin.auth.admin.getUserById(userId)
  if (!u?.user) return []
  const { leesProfiel } = await import('@/lib/account-server')
  const profiel = await leesProfiel(u.user).catch(() => null)
  const persoon = persoonVan(profiel ? `${profiel.voornaam} ${profiel.achternaam}` : u.user.email)
  if (!persoon) return []
  const { data } = await admin.from('algemene_contracten')
    .select('id, titel, tegenpartij, created_at, ons_nodig, ondertekenaar, ons_tekenaars, ons_handtekeningen, ons_getekend_op, ons_getekend_door, ons_zone, gearchiveerd_op')
    .eq('ons_nodig', true).is('ons_getekend_op', null).is('gearchiveerd_op', null).order('created_at').limit(500)
  const open = ((data ?? []) as AlgemeenContract[]).filter((c) => wieMoetNog(c).includes(persoon))
  if (!open.length) return []
  const een = open[0]
  return [{
    id: `algemeen-contract:${persoon}:${open.map((c) => c.id.slice(0, 8)).join('.')}`, kind: 'algemeen_contract', priority: 'high',
    title: open.length === 1 ? `“${[een.tegenpartij, een.titel].filter(Boolean).join(' – ')}” wacht op jouw handtekening` : `${open.length} contracten uit de contractbibliotheek wachten op jouw handtekening`,
    date: een.created_at, href: `/admin/algemene-contracten/${een.id}/tekenen`,
  }]
}
