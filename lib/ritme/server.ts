import 'server-only'
import { randomUUID } from 'node:crypto'
import { logAudit } from '@/lib/audit'
import { alleRijen } from '@/lib/alle-rijen'
import { nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { leesInstellingen, bewaarInstelling } from '@/lib/instellingen/laden'
import { vergeetInstellingenCache } from '@/lib/instellingen/edge'
import { leesVennoten, VENNOTEN_SLEUTEL } from '@/lib/vesting-akkoord'
import { controleerReeks } from '@/lib/agenda/reeksen'
import { nieuweCijfers, leesWerkingUit, type NieuweCijfers } from './doelen-server'
import { isDomein, eigenaarVanDomein, isEigenaar, domeinLabel, eindUur } from '@/lib/werking/instellingen'
import { klantcallScorecard } from '@/lib/klantcall-server'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { opNieuwste } from '@/lib/op-nieuwste'
import { gefactureerdeMaanden, laadMaandreeksen, openMaanden } from './maandreeksen'
import { metReeksContract, zonderWachtend } from '@/lib/facturen/wacht-op-contract'
import {
  CIJFERS, EIGENAAR_DOMEIN, leesScorecard, weken, perWeek, maandagVan, leesActies, leesNotities, notitiesSamen, controleerActie, controleerDoel, isStem, uitslag, werkvoorraad, beslisWijze, startStatus, grootteVan, statusLabel, leesBeslisBedrag, BEDRAG_FOUT,
  type CijferKey, type ScorecardInstellingen, type Week, type Actiepunt, type Belofte, type Stem,
} from './model'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
export type Ik = { userId: string; email: string | null; naam: string | null; isAdmin: boolean }

export class RitmeFout extends Error { constructor(m: string, public status = 400) { super(m) } }

const SCORECARD = 'scorecard'
const UITGEREIKT = ['verstuurd', 'gefactureerd', 'betaald']
const nu = () => new Date().toISOString()
const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Ontbrekende tabel (vóór de migratie): leeg in plaats van een fout. */
const veilig = async <T,>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> => {
  try { const r = await q; return r.error ? [] : (r.data ?? []) } catch { return [] }
}
/** Een lijst waarbij leeg "er is nog niets" betekent: lukt het lezen niet, dan een fout. */
const lijstOfFout = async <T,>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> => {
  const r = await q
  stopBijLeesfout(r)
  return r.data ?? []
}

// ── Scorecard ───────────────────────────────────────────────────────────────

export type ScorecardRij = {
  /** Een cijfer, of per verantwoordelijke de maandelijkse klantcall (`klantcall:<naam>`). */
  key: CijferKey | `klantcall:${string}`; label: string; euro: boolean; eenheid: '%' | 'dagen' | null; lagerBeter: boolean; uitleg: string
  waarden: (number | null)[]; eigenaar: string | null; doel: number | null; aan: boolean
  /** Het doel telt pas vanaf deze maandag (belletjes Solutions). */
  vanaf: string | null
}

export async function scorecard(admin: Admin): Promise<{ weken: Week[]; rijen: ScorecardRij[]; instellingen: ScorecardInstellingen }> {
  const w = weken(vandaagBrussel(), 13)
  const van = w[0].van, vanTs = `${van}T00:00:00Z`
  const [nieuw, werking, inst, inv, opd, ofv, ofa, con, ngs, mt, abm, opl, aan, calls, mr] = await Promise.all([
    nieuweCijfers(admin, w).catch(() => ({} as NieuweCijfers)),
    leesWerkingUit(admin).catch(() => null),
    leesOmTeWijzigen(admin, SCORECARD),
    veilig<{ invoice_date: string; amount_excl: number | null; kind: string | null }>(admin.from('invoices').select('invoice_date, amount_excl, kind').in('status', UITGEREIKT).gte('invoice_date', van).limit(5000)),
    veilig<{ created_at: string }>(admin.from('opdrachten').select('created_at').gte('created_at', vanTs).limit(5000)),
    veilig<{ verstuurd_op: string }>(admin.from('offertes').select('verstuurd_op').gte('verstuurd_op', vanTs).limit(5000)),
    veilig<{ geaccepteerd_op: string }>(admin.from('offertes').select('geaccepteerd_op').gte('geaccepteerd_op', vanTs).limit(5000)),
    veilig<{ signed_at: string }>(admin.from('contracts').select('signed_at').gte('signed_at', vanTs).limit(5000)),
    veilig<{ gewonnen_op: string }>(admin.from('ngs_deals').select('gewonnen_op').eq('fase', 'won').is('verwijderd_op', null).gte('gewonnen_op', van).limit(5000)),
    veilig<{ starts_at: string }>(admin.from('klant_meetings').select('starts_at').is('geannuleerd_op', null).neq('status', 'geannuleerd').gte('starts_at', vanTs).lte('starts_at', `${w[w.length - 1].tot}T23:59:59Z`).limit(5000)),
    alleRijen<{ created_at: string }>((a, b) => admin.from('abm_notities').select('id, created_at').not('uitkomst', 'is', null).gte('created_at', vanTs).order('id').range(a, b)).catch(() => []),
    veilig<{ gepubliceerd_op: string }>(admin.from('oplevering_versies').select('gepubliceerd_op').gte('gepubliceerd_op', vanTs).limit(5000)),
    veilig<{ created_at: string }>(admin.from('klant_aanvragen').select('created_at').gte('created_at', vanTs).limit(5000)),
    klantcallScorecard(admin, w).catch(() => [] as { naam: string; waarden: (number | null)[] }[]),
    laadMaandreeksen(admin),
  ])
  const instellingen = leesScorecard(inst)
  const brussel = (ts: string | null) => (ts ? new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }) : null)
  const facturen = [...inv, ...gefactureerdeMaanden(mr.reeksen, mr.maanden)].filter((f) => { const k = String(f.kind ?? 'client'); return k !== 'wam' && !k.startsWith('setter') })
  const waarden: Record<CijferKey, (number | null)[]> = {
    belletjes_solutions: nieuw.belletjes_solutions ?? w.map(() => 0),
    afspraken_solutions: nieuw.afspraken_solutions ?? w.map(() => 0),
    voorstellen_solutions: nieuw.voorstellen_solutions ?? w.map(() => 0),
    audits_verkocht: nieuw.audits_verkocht ?? w.map(() => 0),
    workflows_opgeleverd: nieuw.workflows_opgeleverd ?? w.map(() => 0),
    care_per_maand: nieuw.care_per_maand ?? w.map(() => 0),
    belletjes_media: nieuw.belletjes_media ?? w.map(() => 0),
    afspraken_media: nieuw.afspraken_media ?? w.map(() => 0),
    afspraken_gezet_door: nieuw.afspraken_gezet_door ?? w.map(() => 0),
    nieuwe_media_klanten: nieuw.nieuwe_media_klanten ?? w.map(() => 0),
    terugkerend_media: nieuw.terugkerend_media ?? w.map(() => 0),
    content_op_schema: nieuw.content_op_schema ?? w.map(() => null),
    tijd_tot_goedkeuring: nieuw.tijd_tot_goedkeuring ?? w.map(() => null),
    gefactureerd: perWeek(facturen.map((f) => ({ datum: f.invoice_date, waarde: Number(f.amount_excl) || 0 })), w),
    nieuwe_projecten: perWeek(opd.map((r) => ({ datum: brussel(r.created_at) })), w),
    offertes_verstuurd: perWeek(ofv.map((r) => ({ datum: brussel(r.verstuurd_op) })), w),
    offertes_aanvaard: perWeek(ofa.map((r) => ({ datum: brussel(r.geaccepteerd_op) })), w),
    contracten_getekend: perWeek(con.map((r) => ({ datum: brussel(r.signed_at) })), w),
    solutions_gewonnen: perWeek(ngs.map((r) => ({ datum: r.gewonnen_op?.slice(0, 10) ?? null })), w),
    klantmeetings: perWeek(mt.map((r) => ({ datum: brussel(r.starts_at) })), w),
    abm_gesprekken: perWeek(abm.map((r) => ({ datum: brussel(r.created_at) })), w),
    opleveringen_gedeeld: perWeek(opl.map((r) => ({ datum: brussel(r.gepubliceerd_op) })), w),
    aanvragen: perWeek(aan.map((r) => ({ datum: brussel(r.created_at) })), w),
  }
  const vanaf = werking?.doelen.belletjes_start ?? null
  // Werking versie 3: de eigenaar van de cijfers van Media is de verantwoordelijke van het domein (geen vaste naam).
  const domeinEigenaar = (k: CijferKey) => { const d = EIGENAAR_DOMEIN[k]; return d && werking ? eigenaarVanDomein(werking, d) : null }
  const mediaNaam = werking ? eigenaarVanDomein(werking, 'media') : null
  const rijen: ScorecardRij[] = CIJFERS.map((c) => ({
    key: c.key, label: c.key === 'afspraken_gezet_door' && mediaNaam ? `Afspraken Solutions gezet door ${mediaNaam}` : c.label,
    euro: !!c.euro, eenheid: c.eenheid ?? null, lagerBeter: !!c.lagerBeter, uitleg: c.uitleg,
    waarden: waarden[c.key], ...instellingen[c.key], ...(EIGENAAR_DOMEIN[c.key] ? { eigenaar: domeinEigenaar(c.key) ?? instellingen[c.key].eigenaar } : {}),
    vanaf: c.key === 'belletjes_solutions' || c.key === 'belletjes_media' ? vanaf : null,
  }))
  // Maandelijkse klantcall: per verantwoordelijke het aandeel van zijn klanten dat in de maand van de week gebeld is.
  for (const c of calls) {
    rijen.push({
      key: `klantcall:${c.naam}`, label: `Klantcall deze maand: ${c.naam}`, euro: false, eenheid: '%', lagerBeter: false,
      uitleg: `Aandeel van de klanten van ${c.naam} (met een lopend contract) dat in de maand van die week gebeld is.`,
      waarden: c.waarden, eigenaar: c.naam, doel: null, aan: true, vanaf: null,
    })
  }
  return { weken: w, instellingen, rijen }
}

export async function bewaarScorecard(admin: Admin, b: unknown, ik: Ik, gezien?: unknown): Promise<ScorecardInstellingen> {
  // Enkel wat jij aanpaste tegenover wat je venster toonde: een doel of eigenaar die een collega intussen zette, blijft staan.
  const inst = gezien === undefined ? leesScorecard(b) : opNieuwste(leesScorecard(b), gezien, leesScorecard(await leesOmTeWijzigen(admin, SCORECARD)))
  const { error } = await admin.from('app_settings').upsert({ key: SCORECARD, value: inst, updated_at: nu(), updated_by_email: ik.email }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  await logAudit({ action: 'scorecard.instellingen', entityType: 'instellingen', entityId: SCORECARD, summary: 'Scorecard aangepast (eigenaars en doelen)', actorUserId: ik.userId, actorEmail: ik.email })
  return inst
}

// ── 97. Werkvoorraad per bedrijf ────────────────────────────────────────────

export async function werkvoorraadPerBedrijf(admin: Admin) {
  const vandaag = vandaagBrussel(), van = weken(vandaag, 13)[0].van
  type Rij = { amount_excl: number | null; bedrijf: string | null; kind: string | null }
  type Open = Rij & { id: string; contract_id: string | null; voorstel_sleutel: string | null }
  const [ruwOpen, verstuurd, { reeksen, maanden }] = await Promise.all([
    veilig<Open>(admin.from('invoices').select('id, amount_excl, bedrijf, kind, contract_id, voorstel_sleutel').eq('status', 'te_versturen').limit(5000)),
    veilig<Rij>(admin.from('invoices').select('amount_excl, bedrijf, kind').in('status', UITGEREIKT).gte('invoice_date', van).limit(5000)),
    laadMaandreeksen(admin),
  ])
  // Zijn de contracten niet te lezen, dan telt alles mee.
  const facturen = metReeksContract(ruwOpen, reeksen, maanden)
  const [teVersturen, lopend] = await Promise.all([zonderWachtend(admin, facturen).catch(() => facturen), zonderWachtend(admin, reeksen).catch(() => reeksen)])
  // De maandreeksen aan beide kanten: enkel bij gefactureerd zou de voorraad te kort lijken.
  const open: Rij[] = [...teVersturen, ...openMaanden(lopend, maanden, vandaag.slice(0, 7))]
  const gef: Rij[] = [...verstuurd, ...gefactureerdeMaanden(reeksen, maanden).filter((m) => m.invoice_date >= van)]
  const telt = (k: string | null) => { const x = String(k ?? 'client'); return x !== 'wam' && !x.startsWith('setter') }
  return (['nextgenmedia', 'nextgensolutions'] as const).map((b) => {
    const t = open.filter((r) => telt(r.kind) && r.bedrijf === b).reduce((s, r) => s + (Number(r.amount_excl) || 0), 0)
    const g = gef.filter((r) => telt(r.kind) && r.bedrijf === b).reduce((s, r) => s + (Number(r.amount_excl) || 0), 0)
    return { bedrijf: b, teFactureren: Math.round(t), gefactureerd13: Math.round(g), ...werkvoorraad(t, g) }
  })
}

// ── 91. Weekoverleg ─────────────────────────────────────────────────────────

export type Overleg = { id: string | null; week: string; notities: ReturnType<typeof leesNotities>; acties: Actiepunt[]; aanwezig: string[]; afgesloten_op: string | null; bijgewerkt_door: string | null; updated_at: string | null }

const naarOverleg = (r: Record<string, unknown> | null, week: string): Overleg => ({
  id: (r?.id as string) ?? null, week, notities: leesNotities(r?.notities), acties: leesActies(r?.acties),
  aanwezig: Array.isArray(r?.aanwezig) ? (r!.aanwezig as string[]).filter((x) => typeof x === 'string').slice(0, 10) : [],
  afgesloten_op: (r?.afgesloten_op as string) ?? null, bijgewerkt_door: (r?.bijgewerkt_door as string) ?? null, updated_at: (r?.updated_at as string) ?? null,
})

export async function overleg(admin: Admin, week: string): Promise<{ overleg: Overleg; vorige: Overleg | null; weken: string[]; metTaak: string[] }> {
  const w = maandagVan(week)
  const [huidig, vorige, lijst] = await Promise.all([
    admin.from('ritme_weekoverleg').select('*').eq('week', w).maybeSingle(),
    admin.from('ritme_weekoverleg').select('*').lt('week', w).order('week', { ascending: false }).limit(1).maybeSingle(),
    veilig<{ week: string }>(admin.from('ritme_weekoverleg').select('week').order('week', { ascending: false }).limit(26)),
  ])
  if (huidig.error && /ritme_weekoverleg/.test(huidig.error.message ?? '')) throw new RitmeFout('Het weekoverleg is nog niet klaar in de databank (migratie).', 503)
  // Een mislukte lezing is geen leeg overleg: anders typt iemand over de notities van die week.
  stopBijLeesfout(huidig, vorige)
  const v = vorige.data as Record<string, unknown> | null
  const o = naarOverleg(huidig.data, w), vo = v ? naarOverleg(v, String(v.week)) : null
  // Welke actiepunten werden al een taak (Taken toewijzen met opvolg_ref "overleg:<id>")?
  const refs = [...o.acties, ...(vo?.acties ?? [])].map((a) => `overleg:${a.id}`)
  const taken = refs.length ? await veilig<{ opvolg_ref: string }>(admin.from('team_taken').select('opvolg_ref').in('opvolg_ref', refs)) : []
  return { overleg: o, vorige: vo, weken: lijst.map((x) => x.week), metTaak: taken.map((t) => t.opvolg_ref.slice(8)) }
}

type OverlegWijziging = Partial<Pick<Overleg, 'notities' | 'acties' | 'aanwezig' | 'afgesloten_op'>>

/**
 * Lezen, aanpassen en bewaren. Jullie zitten er met drie tegelijk in: enkel wat deze
 * actie raakt wordt geschreven, en enkel als niemand er tussen kwam. Anders opnieuw lezen.
 */
async function wijzigOverleg(admin: Admin, week: string, ik: Ik, pas: (o: Overleg) => OverlegWijziging): Promise<Overleg> {
  for (let poging = 0; poging < 5; poging++) {
    const { data: rij, error: leesFout } = await admin.from('ritme_weekoverleg').select('*').eq('week', week).maybeSingle()
    if (leesFout) {
      if (/ritme_weekoverleg/.test(leesFout.message ?? '')) throw new RitmeFout('Het weekoverleg is nog niet klaar in de databank (migratie).', 503)
      throw new Error(leesFout.message)
    }
    const o = naarOverleg(rij, week)
    const nieuw = { ...pas(o), bijgewerkt_door: ik.naam ?? ik.email, updated_at: nu() }
    const { data, error } = rij
      ? await admin.from('ritme_weekoverleg').update(nieuw).eq('week', week).eq('updated_at', rij.updated_at).select('*').maybeSingle()
      : await admin.from('ritme_weekoverleg').insert({ week, ...nieuw }).select('*').single()
    if (error && !(!rij && /duplicate|unique/i.test(error.message ?? ''))) throw new Error(error.message)
    if (data) return naarOverleg(data, week)
  }
  throw new RitmeFout('Iemand anders bewaarde net ook iets. Probeer opnieuw.', 409)
}

export async function overlegActie(admin: Admin, b: Record<string, unknown>, ik: Ik): Promise<Overleg> {
  const week = maandagVan(String(b.week ?? vandaagBrussel()))
  if (b.actie === 'overleg.bewaar') {
    // Eén naam aan of uit, op de lijst van nu: jullie tikken elk jezelf aan. De hele lijst komt enkel nog van een scherm dat al open stond.
    const w = b.aanwezig_wijzig as { naam?: unknown; aan?: unknown } | undefined
    const naam = typeof w?.naam === 'string' ? w.naam.trim().slice(0, 40) : ''
    return wijzigOverleg(admin, week, ik, (o) => ({
      ...(b.notities !== undefined ? { notities: notitiesSamen(o.notities, b.notities) } : {}),
      ...(Array.isArray(b.aanwezig) ? { aanwezig: (b.aanwezig as unknown[]).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 40)).slice(0, 10) } : {}),
      ...(naam ? { aanwezig: [...o.aanwezig.filter((x) => x !== naam), ...(w?.aan === true ? [naam] : [])].slice(0, 10) } : {}),
      ...(b.afsluiten === true ? { afgesloten_op: nu() } : b.afsluiten === false ? { afgesloten_op: null } : {}),
    }))
  }
  if (b.actie === 'overleg.actie') {
    const c = controleerActie(b)
    if (!c.ok) throw new RitmeFout(c.fout)
    const punt = { id: randomUUID(), ...c.actie, taak_id: null }
    return wijzigOverleg(admin, week, ik, (o) => ({ acties: [...o.acties, punt] }))
  }
  if (b.actie === 'overleg.actie_wijzig') {
    const id = String(b.id ?? '')
    return wijzigOverleg(admin, week, ik, (o) => {
      const a = o.acties.find((x) => x.id === id)
      if (!a) throw new RitmeFout('Dat actiepunt bestaat niet meer.', 404)
      if (typeof b.klaar === 'boolean') a.klaar = b.klaar
      if (typeof b.taak_id === 'string' && UUID.test(b.taak_id)) a.taak_id = b.taak_id
      return { acties: b.weg === true ? o.acties.filter((x) => x.id !== id) : o.acties }
    })
  }
  throw new RitmeFout('Onbekende actie')
}

// ── 92. Kwartaaldoelen ──────────────────────────────────────────────────────

export async function doelen(admin: Admin, kwartaal: string) {
  return lijstOfFout(admin.from('ritme_kwartaaldoelen').select('*').eq('kwartaal', kwartaal).is('gearchiveerd_op', null).order('created_at'))
}

export async function doelActie(admin: Admin, b: Record<string, unknown>, ik: Ik) {
  if (b.actie === 'doel.nieuw') {
    const c = controleerDoel(b)
    if (!c.ok) throw new RitmeFout(c.fout)
    const { error } = await admin.from('ritme_kwartaaldoelen').insert({ ...c.doel, gemaakt_door: ik.naam ?? ik.email })
    if (error) throw new Error(error.message)
    return
  }
  const id = String(b.id ?? '')
  if (!UUID.test(id)) throw new RitmeFout('Onbekend doel', 404)
  if (b.actie === 'doel.wijzig') {
    // Enkel wat je aanpaste komt mee; de rest blijft zoals het doel nu bewaard staat.
    const oud = rijOfFout(await admin.from('ritme_kwartaaldoelen').select('kwartaal, titel, bedrijf, eigenaar, status, notitie').eq('id', id).maybeSingle())
    if (!oud) throw new RitmeFout('Onbekend doel', 404)
    const c = controleerDoel({ ...oud, ...b })
    if (!c.ok) throw new RitmeFout(c.fout)
    const { error } = await admin.from('ritme_kwartaaldoelen').update({ ...c.doel, updated_at: nu() }).eq('id', id)
    if (error) throw new Error(error.message)
    return
  }
  if (b.actie === 'doel.archiveer') {
    const { error } = await admin.from('ritme_kwartaaldoelen').update({ gearchiveerd_op: nu() }).eq('id', id)
    if (error) throw new Error(error.message)
    return
  }
  throw new RitmeFout('Onbekende actie')
}

/**
 * Weekoverleg: het vaste moment (nieuwe werking, 28 nov 2026). Pas na de klik
 * "Vast moment instellen" komt er een vast blok Overleg in de agenda van de
 * drie vennoten (ag_reeksen). Staat het er al, dan wordt hetzelfde blok
 * aangepast (nooit een tweede). Het moment komt uit Instellingen → Werking.
 */
export async function zetVastMoment(admin: Admin, ik: Ik): Promise<{ reeks_id: string; nieuw: boolean }> {
  // Dit bewaart straks de hele werking opnieuw: nooit op basis van de beginwaarden.
  const inst = await leesInstellingen(true)
  const w = inst.werking.weekoverleg
  const { data: vrij } = await admin.from('app_settings').select('value').eq('key', VENNOTEN_SLEUTEL).maybeSingle()
  const vennoten = leesVennoten(vrij?.value)
  const userIds = Object.values(vennoten).flatMap((v) => v.user_ids)
  const { data: pers } = userIds.length ? await admin.from('ag_personen').select('id, user_id').in('user_id', userIds) : { data: [] }
  const personen = ((pers ?? []) as { id: string; user_id: string }[]).map((p) => p.id)
  if (!personen.length) throw new RitmeFout('De vennoten staan nog niet in de agenda. Open de agenda één keer en probeer opnieuw.', 409)
  const eigen = ((pers ?? []) as { id: string; user_id: string }[]).find((p) => p.user_id === ik.userId)?.id ?? null
  const c = controleerReeks({ soort: 'blok', blok_type: 'overleg', titel: 'Weekoverleg', personen, dagen: [w.dag], interval_weken: 1, van: w.van, tot: eindUur(w.van, w.duur_min), start_datum: vandaagBrussel(), prive: false })
  if (!c.ok) throw new RitmeFout(c.fout)
  let id: string | null = null
  if (w.reeks_id) {
    // Een mislukte lezing is geen weggehaald blok: anders kwam er een tweede bij.
    const bestaand = rijOfFout<{ id: string } | null>(await admin.from('ag_reeksen').select('id').eq('id', w.reeks_id).is('verwijderd_op', null).maybeSingle())
    if (bestaand) {
      const { soort: _s, start_datum: _st, ...wijzig } = c.reeks
      void _s; void _st
      const { error } = await admin.from('ag_reeksen').update({ ...wijzig, updated_at: nu() }).eq('id', bestaand.id)
      if (error) throw new Error(error.message)
      id = bestaand.id
    }
  }
  const nieuw = !id
  // Een nieuw blok krijgt zijn id hier en staat eerst in de instellingen, dan pas in de agenda. Loopt
  // het ertussen mis, dan maakt opnieuw klikken geen tweede blok.
  id ??= randomUUID()
  await bewaarInstelling(admin, 'werking', { ...inst.werking, weekoverleg: { ...w, reeks_id: id } }, ik.email)
  vergeetInstellingenCache()
  if (nieuw) {
    const { error } = await admin.from('ag_reeksen').insert({ id, ...c.reeks, eigenaar_id: eigen, gemaakt_door: ik.naam ?? ik.email })
    if (error) {
      // Viel enkel het antwoord weg, dan staat het blok er gewoon. Staat het er zeker niet, dan gaan de instellingen terug
      // zoals ze waren: anders zeggen Ritme en het Command Center dat het moment vastligt.
      const { data: staat, error: leesFout } = await admin.from('ag_reeksen').select('id').eq('id', id).maybeSingle()
      if (!staat && !leesFout) { await bewaarInstelling(admin, 'werking', inst.werking, ik.email); vergeetInstellingenCache() }
      if (!staat) throw new Error(error.message)
    }
  }
  await logAudit({ action: 'overleg.vast_moment', entityType: 'ag_reeks', entityId: id, summary: `Weekoverleg vast gezet: ${['ma', 'di', 'wo', 'do', 'vr'][w.dag - 1]} ${w.van}–${eindUur(w.van, w.duur_min)}`, actorUserId: ik.userId, actorEmail: ik.email })
  return { reeks_id: id, nieuw }
}

// ── 93. Beslissingen ────────────────────────────────────────────────────────

export async function beslissingen(admin: Admin) {
  const [b, s, r] = await Promise.all([
    lijstOfFout<Record<string, unknown>>(admin.from('ritme_beslissingen').select('*').is('gearchiveerd_op', null).order('created_at', { ascending: false }).limit(100)),
    lijstOfFout<{ beslissing_id: string; auth_user_id: string; naam: string | null; stem: Stem; updated_at: string }>(admin.from('ritme_stemmen').select('beslissing_id, auth_user_id, naam, stem, updated_at')),
    lijstOfFout<{ id: string; beslissing_id: string; auth_user_id: string; naam: string | null; tekst: string; created_at: string }>(admin.from('ritme_beslissing_reacties').select('id, beslissing_id, auth_user_id, naam, tekst, created_at').order('created_at')),
  ])
  return b.map((x) => ({ ...x, stemmen: s.filter((y) => y.beslissing_id === x.id), reacties: r.filter((y) => y.beslissing_id === x.id) }))
}

/** Ontbreekt een nieuwe kolom nog (vóór de migratie), dan zonder die kolommen opnieuw. */
async function bewaarVeerkrachtig(poging: (rij: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>, rij: Record<string, unknown>) {
  let r = await poging(rij)
  let kopie = { ...rij }
  for (let i = 0; i < 6 && r.error; i++) {
    const m = /column "?([a-z_]+)"? .*does not exist|Could not find the '([a-z_]+)' column/i.exec(r.error.message ?? '')
    const kol = m?.[1] ?? m?.[2]
    if (!kol || !(kol in kopie)) break
    const { [kol]: _weg, ...rest } = kopie
    void _weg
    kopie = rest
    r = await poging(kopie)
  }
  return r
}

export async function beslissingActie(admin: Admin, b: Record<string, unknown>, ik: Ik) {
  if (b.actie === 'beslissing.nieuw') {
    const titel = String(b.titel ?? '').trim().slice(0, 200)
    if (titel.length < 3) throw new RitmeFout('Wat wordt er beslist?')
    const werking = (await leesInstellingen(true)).werking
    const domein = isDomein(b.domein) ? b.domein : 'meerdere'
    const bedrag = leesBeslisBedrag(b.bedrag)
    if (bedrag === 'fout') throw new RitmeFout(BEDRAG_FOUT)
    const grootte = grootteVan({ domein, bedrag, groot: b.groot === true }, werking.beslissen.groot_vanaf)
    const verantwoordelijke = eigenaarVanDomein(werking, domein)
    const wijze = beslisWijze(grootte, verantwoordelijke)
    const ikBen = isEigenaar(verantwoordelijke, ik.naam)
    const uitleg = String(b.uitleg ?? b.toelichting ?? '').trim().slice(0, 5000)
    // Een kleine beslissing die de verantwoordelijke zelf vastlegt, krijgt een korte uitleg.
    if (wijze === 'verantwoordelijke' && ikBen && uitleg.length < 5) throw new RitmeFout('Schrijf er een korte uitleg bij, zodat de andere twee weten waarom.')
    const status = startStatus(wijze, ikBen)
    const rij: Record<string, unknown> = {
      titel, toelichting: uitleg || null, uitleg: uitleg || null,
      bedrijf: b.bedrijf === 'nextgenmedia' || b.bedrijf === 'nextgensolutions' ? b.bedrijf : null,
      voorgesteld_door: ik.naam ?? ik.email, status, domein, grootte, bedrag,
      eigenaar: wijze === 'verantwoordelijke' ? verantwoordelijke : null,
      ...(b.groot === true ? { groot_door: ik.naam ?? ik.email, groot_op: nu() } : {}),
      ...(status === 'aangenomen' ? { beslist_op: nu() } : {}),
    }
    const r = await bewaarVeerkrachtig((x) => admin.from('ritme_beslissingen').insert(x).select('id').single(), rij)
    if (r.error) throw new Error(r.error.message)
    const id = (r.data as { id: string }).id
    const samenvatting = status === 'aangenomen'
      ? `Beslist door ${verantwoordelijke} (${domeinLabel(domein)}): ${titel}`
      : wijze === 'verantwoordelijke' ? `Kleine beslissing voor ${verantwoordelijke} (${domeinLabel(domein)}): ${titel}` : `Grote beslissing, wacht op de drie: ${titel}`
    await logAudit({ action: 'beslissing.nieuw', entityType: 'beslissing', entityId: id, summary: samenvatting, actorUserId: ik.userId, actorEmail: ik.email, metadata: { domein, verantwoordelijke, wijze, grootte, bedrag } })
    return
  }
  const id = String(b.id ?? '')
  if (!UUID.test(id)) throw new RitmeFout('Onbekende beslissing', 404)
  const { data: bes, error: besFout } = await admin.from('ritme_beslissingen').select('*').eq('id', id).maybeSingle()
  nietTeLezen(besFout)
  if (!bes) throw new RitmeFout('Onbekende beslissing', 404)
  const verantwoordelijkeVan = typeof bes.eigenaar === 'string' && bes.eigenaar ? bes.eigenaar as string : null
  if (b.actie === 'beslissing.beslis') {
    // Een kleine beslissing in één domein: de verantwoordelijke beslist.
    if (!verantwoordelijkeVan) throw new RitmeFout('Dit is een grote beslissing: jullie beslissen met drie.', 409)
    if (!isEigenaar(verantwoordelijkeVan, ik.naam)) throw new RitmeFout(`Dit beslist ${verantwoordelijkeVan}.`, 403)
    if (bes.status !== 'open') throw new RitmeFout('Hierover is al beslist.', 409)
    const besluit = b.besluit === 'nee' ? 'niet_aangenomen' : 'aangenomen'
    const uitleg = String(b.uitleg ?? '').trim().slice(0, 5000)
    if (uitleg.length < 5 && !bes.uitleg && !bes.toelichting) throw new RitmeFout('Schrijf er een korte uitleg bij.')
    const patch: Record<string, unknown> = { status: besluit, beslist_op: nu(), updated_at: nu(), ...(uitleg ? { uitleg } : {}) }
    const r = await bewaarVeerkrachtig((x) => admin.from('ritme_beslissingen').update(x).eq('id', id).eq('status', 'open').select('id'), patch)
    if (r.error) throw new Error(r.error.message)
    if (!(r.data as unknown[] | null)?.length) throw new RitmeFout('Hierover is al beslist.', 409)
    await logAudit({ action: 'beslissing.beslis', entityType: 'beslissing', entityId: id, summary: `${besluit === 'aangenomen' ? 'Beslist' : 'Niet gedaan'}: "${bes.titel}" (${verantwoordelijkeVan})`, actorUserId: ik.userId, actorEmail: ik.email })
    return
  }
  if (b.actie === 'beslissing.groot') {
    // Elke vennoot kan een beslissing als groot aanduiden: dan beslissen de drie samen, unaniem.
    if (bes.grootte === 'groot' && !verantwoordelijkeVan) throw new RitmeFout('Dit is al een grote beslissing.', 409)
    const patch: Record<string, unknown> = { grootte: 'groot', eigenaar: null, status: 'open', beslist_op: null, groot_door: ik.naam ?? ik.email, groot_op: nu(), updated_at: nu() }
    const r = await bewaarVeerkrachtig((x) => admin.from('ritme_beslissingen').update(x).eq('id', id).select('id'), patch)
    if (r.error) throw new Error(r.error.message)
    await logAudit({ action: 'beslissing.groot', entityType: 'beslissing', entityId: id, summary: `Als groot aangeduid door ${ik.naam ?? ik.email}: "${bes.titel}"`, actorUserId: ik.userId, actorEmail: ik.email })
    return
  }
  if (b.actie === 'beslissing.stem') {
    if (verantwoordelijkeVan) throw new RitmeFout(`Dit is een kleine beslissing voor ${verantwoordelijkeVan}. Duid ze aan als groot om er samen over te beslissen.`, 409)
    if (bes.status !== 'open') throw new RitmeFout('Over deze beslissing is al beslist.', 409)
    if (!isStem(b.stem)) throw new RitmeFout('Kies voor of tegen.')
    const { error } = await admin.from('ritme_stemmen').upsert({ beslissing_id: id, auth_user_id: ik.userId, naam: ik.naam ?? ik.email, stem: b.stem, updated_at: nu() }, { onConflict: 'beslissing_id,auth_user_id' })
    if (error) throw new Error(error.message)
    const stemmen = await lijstOfFout<{ stem: Stem }>(admin.from('ritme_stemmen').select('stem').eq('beslissing_id', id))
    const u = uitslag(stemmen)
    if (u !== 'open') {
      let r = await bewaarVeerkrachtig((x) => admin.from('ritme_beslissingen').update(x).eq('id', id).eq('status', 'open'), { status: u, beslist_op: nu(), updated_at: nu() })
      // Vóór de migratie kent de databank "niet_aangenomen" nog niet: dan als "verworpen".
      if (r.error && u === 'niet_aangenomen') r = await admin.from('ritme_beslissingen').update({ status: 'verworpen', beslist_op: nu(), updated_at: nu() }).eq('id', id).eq('status', 'open')
      // De stem staat er, de beslissing nog niet: opnieuw stemmen legt ze alsnog vast.
      if (r.error) throw new RitmeFout('Je stem is bewaard, maar de beslissing kon niet vastgelegd worden. Stem nog eens.', 500)
    }
    await logAudit({ action: 'beslissing.stem', entityType: 'beslissing', entityId: id, summary: `Stem ${b.stem} op "${bes.titel}"${u !== 'open' ? ` · ${statusLabel(u).toLowerCase()}` : ''}`, actorUserId: ik.userId, actorEmail: ik.email })
    return
  }
  if (b.actie === 'beslissing.reactie') {
    const tekst = String(b.tekst ?? '').trim().slice(0, 2000)
    if (tekst.length < 2) throw new RitmeFout('Wat wil je zeggen?')
    const { error } = await admin.from('ritme_beslissing_reacties').insert({ beslissing_id: id, auth_user_id: ik.userId, naam: ik.naam ?? ik.email, tekst })
    if (error) throw new RitmeFout(/does not exist|Could not find/.test(error.message) ? 'Reageren werkt pas na de update van de databank.' : error.message, /does not exist|Could not find/.test(error.message) ? 503 : 500)
    await logAudit({ action: 'beslissing.reactie', entityType: 'beslissing', entityId: id, summary: `Reactie op "${bes.titel}"`, actorUserId: ik.userId, actorEmail: ik.email })
    return
  }
  if (b.actie === 'beslissing.archiveer') {
    const { error } = await admin.from('ritme_beslissingen').update({ gearchiveerd_op: nu() }).eq('id', id)
    if (error) throw new Error(error.message)
    return
  }
  throw new RitmeFout('Onbekende actie')
}

// ── 94. Beloftes ────────────────────────────────────────────────────────────

/** Beloftes: teamtaken met "beloofd aan" en de actiepunten van het weekoverleg (laatste 8 weken). */
export async function beloftes(admin: Admin): Promise<Belofte[]> {
  const van = maandagVan(new Date(Date.now() - 56 * 86_400_000).toISOString().slice(0, 10))
  const [taken, ov] = await Promise.all([
    lijstOfFout<{ id: string; omschrijving: string; clickup_assignee_naam: string | null; beloofd_aan: string | null; deadline: string | null; afgerond_op: string | null; opvolg_ref: string | null }>(
      admin.from('team_taken').select('id, omschrijving, clickup_assignee_naam, beloofd_aan, deadline, afgerond_op, opvolg_ref').not('beloofd_aan', 'is', null).order('deadline').limit(500)),
    lijstOfFout<{ week: string; acties: unknown }>(admin.from('ritme_weekoverleg').select('week, acties').gte('week', van)),
  ])
  const uitTaak = new Set(taken.map((t) => t.opvolg_ref).filter(Boolean))
  const lijst: Belofte[] = taken.map((t) => ({ id: t.id, wat: t.omschrijving, wie: t.clickup_assignee_naam, aan_wie: t.beloofd_aan ?? '', tegen: t.deadline, klaar: !!t.afgerond_op, bron: 'taak' as const }))
  for (const o of ov) for (const a of leesActies(o.acties)) {
    if (uitTaak.has(`overleg:${a.id}`)) continue
    lijst.push({ id: a.id, wat: a.tekst, wie: a.wie, aan_wie: a.aan_wie ?? 'het team', tegen: a.tegen, klaar: !!a.klaar, bron: 'overleg', week: o.week })
  }
  return lijst
}
