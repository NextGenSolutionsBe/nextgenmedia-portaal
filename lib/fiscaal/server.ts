import 'server-only'
import { zoneNaarIso } from '@/lib/meetings/model'
import { appPersonen, deadlineVan, kiesPersoon, notitieBijAppTaak } from '@/lib/agenda/app-taken-server'
import { nieuweBeschrijving } from '@/lib/agenda/eigen-tekst'
import { leesWerking, verantwoordelijkeVanDomein } from '@/lib/werking/instellingen'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { opBewaard } from '@/lib/op-bewaard'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { billingDateFor, termijnOfStandaard } from '@/lib/invoices'
import { maandInhoud } from '@/lib/facturatie/reeks'
import { APP_MAAKT_FACTUREN, factuurDag, vervaldagOpFactuur } from '@/lib/facturen/export'
import { btwStand } from '@/lib/facturen/factuur-document'
import { normalizeBtw } from '@/lib/btw'
import { rijenBijIds } from '@/lib/alle-rijen'
import { alleRijen } from '@/lib/alle-rijen'
import {
  MODULE_START, afdrukVan, bijwerking, controleerWijziging, dimona, dividend, eindstatus, factuurOpvolging, genereer, isAfgewerkt,
  isNietMeerVervallen, isReeksOpvolging, isUboBevestiging, isVervallen, leesInstellingen, nieuweRij, spiegelSlot, spiegelVan, uboNaHeropenen, uboNaIndienen, uboWijziging, isDatum, plusDagen, UBO_WIJZIGINGEN,
  type FactuurVoorOpvolging, type VerlegdeKlant, type FiscaleTaak, type Instellingen, type Onderneming, type Sjabloon, type Status,
} from '@/lib/fiscaal/model'

/**
 * Boekhouding & Fiscaal (20 dec 2026). De bron is `fiscale_taken`; elke actieve
 * taak staat ook als taak in de agenda, in de space "Boekhouding & Fiscaal"
 * (lijst per onderneming, privé voor de zaakvoerders). Afvinken in de agenda
 * zet de fiscale status; een wijziging in Boekhouding & Fiscaal zet de taak in
 * de agenda mee. Er wordt nooit iets verwijderd.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

const nu = () => new Date().toISOString()
export const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const DOOR = 'Boekhouding & Fiscaal'
const SPACE_NAAM = 'Boekhouding & Fiscaal'
const LIJST_NAMEN: Record<Onderneming, string> = { eenmanszaak: 'Eenmanszaak', bv: 'NextGen Agency BV', beide: 'Beide' }

// ── Instellingen ─────────────────────────────────────────────────────────────

export async function leesFiscaal(admin: Admin): Promise<Instellingen> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', 'fiscaal').maybeSingle()
  // Nooit verder met de beginwaarden na een leesfout: wie daarna bewaart, zou de instellingen wissen.
  if (error) throw new Error(error.message)
  return leesInstellingen(data?.value)
}

async function bewaarSetting(admin: Admin, key: string, value: unknown) {
  const { error } = await admin.from('app_settings').upsert({ key, value, updated_at: nu() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
}

// ── De space in de agenda ────────────────────────────────────────────────────

type AgendaPlek = { space_id: string; lijsten: Record<Onderneming, string> }

/** Space "Boekhouding & Fiscaal" met een lijst per onderneming, privé voor de zaakvoerders. Bestaat ze, dan die. */
export async function zorgVoorSpace(admin: Admin): Promise<AgendaPlek | null> {
  // Een leesfout is geen "bestaat nog niet": anders stond er na een storing een tweede space.
  const plek = (await leesOmTeWijzigen(admin, 'fiscaal_agenda')) as AgendaPlek | null
  if (plek?.space_id) {
    const ids = Object.values(plek.lijsten ?? {})
    const [{ data: sp, error: se }, { data: lj, error: le }] = await Promise.all([
      admin.from('ag_spaces').select('id').eq('id', plek.space_id).maybeSingle(),
      ids.length ? admin.from('ag_lijsten').select('id').in('id', ids) : Promise.resolve({ data: [], error: null }),
    ])
    if (se || le) throw new Error((se ?? le)!.message)
    // Nog allemaal daar (ook in de prullenbak: dan respecteren we dat en maken we niets nieuws).
    if (sp && (lj ?? []).length === 3) return plek
  }
  // Leden: de zaakvoerders (beheerders) met een persoon in de agenda.
  const { data: rollen } = await admin.from('user_roles').select('user_id').eq('role', 'admin')
  const userIds = ((rollen ?? []) as { user_id: string }[]).map((r) => r.user_id)
  const { data: pers } = userIds.length ? await admin.from('ag_personen').select('id').in('user_id', userIds).eq('actief', true) : { data: [] }
  const leden = ((pers ?? []) as { id: string }[]).map((p) => p.id)
  if (!leden.length) return null

  let spaceId = plek?.space_id ?? null
  if (spaceId) { const { data, error } = await admin.from('ag_spaces').select('id').eq('id', spaceId).maybeSingle(); if (error) throw new Error(error.message); if (!data) spaceId = null }
  if (!spaceId) {
    const { data: zelfde, error } = await admin.from('ag_spaces').select('id').eq('naam', SPACE_NAAM).is('verwijderd_op', null).limit(1)
    if (error) throw new Error(error.message)
    spaceId = (zelfde as { id: string }[] | null)?.[0]?.id ?? null
  }
  if (!spaceId) {
    const { data, error } = await admin.from('ag_spaces').insert({ naam: SPACE_NAAM, kleur: '#0F766E', prive: true, leden_vast: true, volgorde: Date.now() / 1e10 + 1000 }).select('id').single()
    if (error || !data) throw new Error(error?.message ?? 'De space kon niet gemaakt worden.')
    spaceId = (data as { id: string }).id
    await admin.from('ag_leden').insert(leden.map((p) => ({ soort: 'space', doel_id: spaceId, persoon_id: p })))
  }
  const lijsten = {} as Record<Onderneming, string>
  const { data: bestaand, error: be } = await admin.from('ag_lijsten').select('id, naam').eq('space_id', spaceId).is('map_id', null).is('verwijderd_op', null)
  if (be) throw new Error(be.message)
  let volgorde = 1
  for (const ond of ['eenmanszaak', 'bv', 'beide'] as const) {
    const al = ((bestaand ?? []) as { id: string; naam: string }[]).find((l) => l.naam === LIJST_NAMEN[ond])
    if (al && (!plek?.lijsten?.[ond] || plek.lijsten[ond] === al.id)) { lijsten[ond] = al.id; volgorde++; continue }
    if (plek?.lijsten?.[ond]) { const { data, error } = await admin.from('ag_lijsten').select('id').eq('id', plek.lijsten[ond]).maybeSingle(); if (error) throw new Error(error.message); if (data) { lijsten[ond] = plek.lijsten[ond]; volgorde++; continue } }
    const { data, error } = await admin.from('ag_lijsten').insert({ space_id: spaceId, naam: LIJST_NAMEN[ond], prive: true, leden_vast: true, plaats_vast: true, volgorde: volgorde++ }).select('id').single()
    if (error || !data) throw new Error(error?.message ?? 'De lijst kon niet gemaakt worden.')
    lijsten[ond] = (data as { id: string }).id
    await admin.from('ag_leden').insert(leden.map((p) => ({ soort: 'lijst', doel_id: lijsten[ond], persoon_id: p })))
  }
  const nieuw = { space_id: spaceId, lijsten }
  await bewaarSetting(admin, 'fiscaal_agenda', nieuw)
  return nieuw
}

// ── Lezen ────────────────────────────────────────────────────────────────────

const TAAK_VELDEN = '*'

function naarTaak(r: Record<string, unknown>): FiscaleTaak {
  const n = (v: unknown) => (v == null ? null : Number(v))
  return {
    ...(r as unknown as FiscaleTaak),
    bedrag_te_betalen: n(r.bedrag_te_betalen), bedrag_terug: n(r.bedrag_terug),
    checklist: Array.isArray(r.checklist) ? (r.checklist as { tekst: string; af: boolean }[]) : [],
    herinneringen: Array.isArray(r.herinneringen) ? (r.herinneringen as number[]) : [],
    labels: Array.isArray(r.labels) ? (r.labels as string[]) : [],
    aangepast: Array.isArray(r.aangepast) ? (r.aangepast as string[]) : [],
  }
}

export async function alleTaken(admin: Admin): Promise<FiscaleTaak[]> {
  const uit: FiscaleTaak[] = []
  for (let van = 0; van < 20000; van += 1000) {
    const { data, error } = await admin.from('fiscale_taken').select(TAAK_VELDEN).order('created_at').range(van, van + 999)
    if (error) throw new Error(error.message)
    const rijen = (data ?? []) as Record<string, unknown>[]
    uit.push(...rijen.map(naarTaak))
    if (rijen.length < 1000) break
  }
  return uit
}

// ── Synchroniseren ───────────────────────────────────────────────────────────

/**
 * Wie standaard verantwoordelijk is: Bram voor de eenmanszaak, de verantwoordelijke van Financiën & legal voor de BV.
 * Lukt het lezen niet, dan een fout: wie op een nieuwe taak komt, past de volgende synchronisatie niet meer aan.
 */
async function standaardWie(admin: Admin): Promise<Record<Onderneming, string | null>> {
  const [personen, w] = await Promise.all([appPersonen(admin), leesOmTeWijzigen(admin, 'werking')])
  const volledig = (naam: string | null) => {
    if (!naam) return null
    const id = kiesPersoon(personen, { naam })
    return personen.find((p) => p.id === id)?.naam ?? naam
  }
  const bv = volledig(verantwoordelijkeVanDomein(leesWerking(w), 'financien_legal') ?? 'Bram')
  return { eenmanszaak: volledig('Bram'), bv, beide: bv }
}

type Vervallen = Omit<FactuurVoorOpvolging, 'klant'> & { client_id: string | null }

/** Maanden van een reeks die zonder eigen factuur verstuurd zijn: ze vervallen op de factuurdatum plus de betaaltermijn van de reeks. */
async function vervallenMaanden(admin: Admin, vandaag: string): Promise<Vervallen[]> {
  const maanden = await alleRijen<{ recurring_id: string; month: string; status: string | null; billing_date: string | null; sent_at?: string | null; amount_incl: number | null; extern_factuurnummer: string | null; factuur_inhoud?: unknown }>((a, b) =>
    admin.from('recurring_invoice_months').select('*').eq('status', 'verstuurd').is('invoice_id', null).is('verwijderd_op', null).is('betaald_op', null).order('id').range(a, b))
  if (!maanden.length) return []
  const rd = await admin.from('recurring_invoices').select('id, client_id, payment_term_days, invoice_day, amount_incl').in('id', [...new Set(maanden.map((m) => m.recurring_id))])
  stopBijLeesfout(rd)
  const reeksen = new Map(((rd.data ?? []) as { id: string; client_id: string | null; payment_term_days: number | null; invoice_day: string | null; amount_incl: number | null }[]).map((r) => [r.id, r]))
  return maanden.flatMap((m): Vervallen[] => {
    const r = reeksen.get(m.recurring_id)
    if (!r) return []
    const gepland = (m.billing_date ?? billingDateFor(m.month, r.invoice_day)).slice(0, 10)
    const factuurdatum = factuurDag(m.sent_at, gepland)
    // De termijn die op de factuur stond, ook als de reeks intussen een andere heeft.
    const vervaldag = vervaldagOpFactuur(m.sent_at, gepland, maandInhoud(m)?.betaaltermijn ?? termijnOfStandaard(r.payment_term_days))
    if (vervaldag < MODULE_START || vervaldag > vandaag) return []
    const bedrag = m.amount_incl ?? r.amount_incl
    return [{ id: `reeks:${r.id}:${m.month}`, reeks: true, nummer: m.extern_factuurnummer, client_id: r.client_id, vervaldag, factuurdatum, bedrag_incl: bedrag == null ? null : Number(bedrag) }]
  })
}

/**
 * Verkoopfacturen die vervielen sinds de module bestaat (verstuurd, met een vervaldag), ook de maanden van een reeks.
 * Facturen zelf worden nooit aangeraakt. `maandenGelezen` = false: van de maanden weten we het even niet.
 */
async function vervallenFacturen(admin: Admin, vandaag: string): Promise<{ rijen: FactuurVoorOpvolging[]; maandenGelezen: boolean }> {
  type Rij = { id: string; extern_factuurnummer: string | null; due_date: string | null; invoice_date: string | null; sent_at?: string | null; payment_term_days?: number | null; amount_incl: number | null; client_id: string | null; credit_van?: string | null }
  const [facturen, maanden] = await Promise.all([
    alleRijen<Rij>((a, b) => admin.from('invoices').select('id, extern_factuurnummer, due_date, invoice_date, sent_at, payment_term_days, amount_incl, client_id, status, credit_van')
      .eq('status', 'verstuurd').or(`due_date.gte.${MODULE_START},sent_at.gte.${APP_MAAKT_FACTUREN}`).order('id').range(a, b)),
    // Even niet te lezen: de gewone facturen krijgen hun taak toch, deze volgen de volgende ronde.
    vervallenMaanden(admin, vandaag).catch(() => null),
  ])
  // Een creditnota vraagt geen betaling, en van een factuur die helemaal gecrediteerd is valt niets meer te ontvangen.
  const credit = new Map<string, number>()
  for (const f of facturen) if (f.credit_van) credit.set(f.credit_van, (credit.get(f.credit_van) ?? 0) + (Number(f.amount_incl) || 0))
  const restVan = (sleutel: string, incl: number | null) => (incl === null ? null : Math.round((incl + (credit.get(sleutel) ?? 0)) * 100) / 100)
  const ontvangen = (sleutel: string, incl: number | null) => credit.has(sleutel) && (restVan(sleutel, incl) ?? 1) <= 0
  const rijen: Vervallen[] = [
    ...facturen.flatMap((r): Vervallen[] => {
      const sleutel = `inv:${r.id}`
      if (r.credit_van || ontvangen(sleutel, r.amount_incl === null ? null : Number(r.amount_incl))) return []
      const gepland = r.invoice_date?.slice(0, 10) ?? null
      // De vervaldag die de klant op zijn factuur ziet: vertrok ze later dan gepland, dan heeft hij ook later tijd.
      const vervaldag = gepland ? vervaldagOpFactuur(r.sent_at, gepland, termijnOfStandaard(r.payment_term_days), r.due_date?.slice(0, 10)) : r.due_date?.slice(0, 10)
      if (!vervaldag || vervaldag < MODULE_START || vervaldag > vandaag) return []
      return [{ id: r.id, nummer: r.extern_factuurnummer, client_id: r.client_id, vervaldag, factuurdatum: gepland ? factuurDag(r.sent_at, gepland) : null, bedrag_incl: r.amount_incl == null ? null : restVan(sleutel, Number(r.amount_incl)) }]
    }),
    ...(maanden ?? []).flatMap((m): Vervallen[] => {
      const sleutel = `rec:${m.id.slice('reeks:'.length)}`
      return ontvangen(sleutel, m.bedrag_incl) ? [] : [{ ...m, bedrag_incl: restVan(sleutel, m.bedrag_incl) }]
    }),
  ]
  const ids = [...new Set(rijen.map((r) => r.client_id).filter((x): x is string => !!x))]
  const kl = ids.length ? await admin.from('clients').select('id, company_name').in('id', ids) : { data: [] }
  stopBijLeesfout(kl) // anders verdwijnt de klant uit de titel van elke taak
  const naam = new Map(((kl.data ?? []) as { id: string; company_name: string }[]).map((c) => [c.id, c.company_name]))
  return { rijen: rijen.map(({ client_id, ...f }) => ({ ...f, klant: client_id ? naam.get(client_id) ?? null : null })), maandenGelezen: !!maanden }
}

/** Facturen van de BV: vóór deze dag factureerde de eenmanszaak. */
const BV_FACTUREERT = '2026-12-01'

/**
 * Facturen van de BV met btw verlegd naar een ander EU-land, per kwartaal en per btw-nummer. Het kwartaal is dat waarin
 * het werk eindigt (Btw-Wetboek art. 22bis, § 2), niet dat van de factuurdatum. Enkel lezen.
 */
const kwartaalVan = (maand: string) => `${maand.slice(0, 4)}-Q${Math.ceil(Number(maand.slice(5, 7)) / 3)}`
async function verlegdPerKwartaal(admin: Admin): Promise<Record<string, VerlegdeKlant[]>> {
  type F = { id: string; client_id: string | null; amount_excl: number | null; invoice_date: string | null; sent_at: string | null; periode: string | null; prestatie_tot: string | null; credit_van: string | null; credit_van_nummer: string | null }
  type Md = { recurring_id: string; month: string; amount_excl: number | null; vat_pct: number | null; status: string | null }
  const uitgereikt = ['verstuurd', 'gefactureerd', 'betaald']
  const [facturen, maanden] = await Promise.all([
    alleRijen<F>((a, b) => admin.from('invoices').select('id, client_id, amount_excl, invoice_date, sent_at, periode, prestatie_tot, credit_van, credit_van_nummer').in('status', uitgereikt).eq('vat_pct', 0).gte('sent_at', BV_FACTUREERT).order('id').range(a, b)),
    alleRijen<Md>((a, b) => admin.from('recurring_invoice_months').select('id, recurring_id, month, amount_excl, vat_pct, status').in('status', uitgereikt).is('invoice_id', null).gte('sent_at', BV_FACTUREERT).order('id').range(a, b)),
  ])
  const reeksen = new Map((await rijenBijIds<{ id: string; client_id: string | null; amount_excl: number | null; vat_pct: number | null }>(maanden.map((m) => m.recurring_id),
    (ids, a, b) => admin.from('recurring_invoices').select('id, client_id, amount_excl, vat_pct').in('id', ids).order('id').range(a, b))).map((r) => [r.id, r]))
  const stukken = [
    ...facturen.map((f) => {
      const dag = factuurDag(f.sent_at, String(f.invoice_date ?? f.sent_at).slice(0, 10)).slice(0, 7)
      const werk = f.prestatie_tot?.slice(0, 7) ?? (/^\d{4}-\d{2}$/.test(f.periode ?? '') ? f.periode! : dag)
      // Een creditnota van later komt in het kwartaal waarin ze vertrekt, apart vermeld met het kwartaal dat ze verbetert.
      const later = !!f.credit_van && kwartaalVan(dag) > kwartaalVan(werk)
      return { client_id: f.client_id, bedrag: Number(f.amount_excl) || 0, tot: later ? dag : werk, apart: later ? ` (creditnota op ${f.credit_van_nummer}, verbetert de opgave van ${kwartaalVan(werk)})` : '' }
    }),
    ...maanden.flatMap((m) => { const r = reeksen.get(m.recurring_id); return r && Number(m.vat_pct ?? r.vat_pct) === 0 ? [{ client_id: r.client_id, bedrag: Number(m.amount_excl ?? r.amount_excl) || 0, tot: m.month.slice(0, 7), apart: '' }] : [] }),
  ]
  const klanten = new Map((await rijenBijIds<{ id: string; company_name: string; btw_nummer: string | null; adres_land: string | null }>(stukken.map((x) => x.client_id),
    (ids, a, b) => admin.from('clients').select('id, company_name, btw_nummer, adres_land').in('id', ids).order('id').range(a, b))).map((k) => [k.id, k]))
  const uit: Record<string, VerlegdeKlant[]> = {}
  for (const x of stukken) {
    const k = x.client_id ? klanten.get(x.client_id) : undefined
    const s = k ? btwStand({ naam: k.company_name, btw: k.btw_nummer, land: k.adres_land }) : null
    if (!k || !s?.nul || s.regime !== 'eu_verlegd') continue
    const lijst = (uit[kwartaalVan(x.tot)] ??= []), btw = normalizeBtw(k.btw_nummer)
    const naam = `${k.company_name}${x.apart}`, al = lijst.find((l) => l.btw === btw && l.naam === naam)
    if (al) al.bedrag = Math.round((al.bedrag + x.bedrag) * 100) / 100
    else lijst.push({ btw, naam, bedrag: x.bedrag })
  }
  for (const l of Object.values(uit)) l.sort((a, b) => a.btw.localeCompare(b.btw))
  return uit
}

export type SyncResultaat = { nieuw: number; bijgewerkt: number; vervallen: number; agenda: number; fouten: string[] }

/**
 * Maakt wat ontbreekt, werkt toekomstige taken bij volgens de instellingen en zet
 * de agenda gelijk. Afgewerkte taken en wat iemand zelf aanpaste blijven zoals ze zijn.
 */
export async function synchroniseer(admin: Admin): Promise<SyncResultaat> {
  const vandaag = vandaagBrussel()
  const res: SyncResultaat = { nieuw: 0, bijgewerkt: 0, vervallen: 0, agenda: 0, fouten: [] }
  const [inst, bestaande, wie, facturen, verlegd] = await Promise.all([leesFiscaal(admin), alleTaken(admin), standaardWie(admin), vervallenFacturen(admin, vandaag).catch(() => null), verlegdPerKwartaal(admin).catch(() => null)])
  const opSleutel = new Map(bestaande.map((t) => [t.sleutel, t]))
  const goedkeuring: Record<string, string> = {}
  for (const t of bestaande) {
    const m = /^jr:bv:(\d{4}-\d{2}-\d{2}):goedkeuren$/.exec(t.sleutel)
    if (m && t.indieningsdatum) goedkeuring[m[1]] = t.indieningsdatum
  }
  const sjablonen: Sjabloon[] = [...genereer(inst, { vandaag, goedkeuring, verlegd: verlegd ?? undefined }), ...(facturen?.rijen ?? []).map((f) => factuurOpvolging(f, vandaag, inst))]
  const gemaakt = new Set(sjablonen.map((s) => s.sleutel))

  // Nieuw (in stukken van 200).
  const nieuw = sjablonen.filter((s) => !opSleutel.has(s.sleutel)).map((s) => nieuweRij(s, wie[s.onderneming]))
  for (let i = 0; i < nieuw.length; i += 200) {
    const { error } = await admin.from('fiscale_taken').upsert(nieuw.slice(i, i + 200), { onConflict: 'sleutel', ignoreDuplicates: true })
    if (error) res.fouten.push(error.message); else res.nieuw += nieuw.slice(i, i + 200).length
  }
  // Bijwerken en vervallen.
  const updates: { id: string; patch: Record<string, unknown> }[] = []
  for (const s of sjablonen) {
    const t = opSleutel.get(s.sleutel)
    // Konden de verlegde facturen niet gelezen worden, dan verandert er niets aan de intracommunautaire opgave.
    if (!t || (!verlegd && s.sleutel.startsWith('ic:'))) continue
    const p = bijwerking(t, s)
    if (p) updates.push({ id: t.id, patch: { ...p, updated_at: nu() } })
  }
  // Een factuur die we niet konden lezen, is niet "niet meer vervallen".
  const gelezen = (t: FiscaleTaak) => (isReeksOpvolging(t.sleutel) ? !!facturen?.maandenGelezen : !!facturen)
  for (const t of bestaande) if (!verlegd && t.sleutel.startsWith('ic:')) continue; else if (isVervallen(t, gemaakt, vandaag) || (isNietMeerVervallen(t, gemaakt) && gelezen(t))) { updates.push({ id: t.id, patch: { actief: false, updated_at: nu() } }); res.vervallen++ }
  for (let i = 0; i < updates.length; i += 10) {
    const r = await Promise.all(updates.slice(i, i + 10).map((u) => admin.from('fiscale_taken').update(u.patch).eq('id', u.id)))
    for (const x of r) if (x.error) res.fouten.push(x.error.message)
  }
  res.bijgewerkt = updates.length - res.vervallen

  // De agenda gelijkzetten.
  try { res.agenda = await zetAgenda(admin, await alleTaken(admin)) } catch (e) { res.fouten.push(e instanceof Error ? e.message : 'agenda') }
  await bewaarSetting(admin, 'fiscaal_sync', { laatste: nu(), ...res }).catch(() => null)
  return res
}

/** Synchroniseren als het langer dan `minuten` geleden is (of nooit). */
export async function synchroniseerAlsNodig(admin: Admin, minuten = 60): Promise<SyncResultaat | null> {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'fiscaal_sync').maybeSingle()
  const laatste = (data?.value as { laatste?: string } | undefined)?.laatste
  if (laatste && Date.now() - Date.parse(laatste) < minuten * 60_000) return null
  return synchroniseer(admin)
}

// ── De agenda ────────────────────────────────────────────────────────────────

type ItemPatch = Record<string, unknown>
/** De spiegel zoals ze in de agenda hoort: afgewerkt of niet actief = afgevinkt. */
const spiegelVoor = (t: FiscaleTaak) => ({ ...spiegelVan(t), klaar: isAfgewerkt(t) || !t.actief })
const datumVelden = (sp: ReturnType<typeof spiegelVan>): ItemPatch =>
  sp.deadline ? { deadline_op: deadlineVan(sp.deadline), heel_dag: false, start_op: null, eind_op: null }
    : sp.dag ? { deadline_op: null, heel_dag: true, start_op: null, eind_op: zoneNaarIso(sp.dag, '04:00') }
      : { deadline_op: null, heel_dag: false, start_op: null, eind_op: null }

/**
 * Elke actieve taak die nog niet af is, staat in de agenda. Een taak in de agenda
 * verandert enkel als de fiscale taak veranderde (afdruk), zodat wat iemand in de
 * agenda verschoof blijft staan tot de taak zelf weer verandert.
 */
export async function zetAgenda(admin: Admin, taken: FiscaleTaak[]): Promise<number> {
  const plek = await zorgVoorSpace(admin)
  if (!plek) return 0
  const personen = await appPersonen(admin).catch(() => [])
  // Zonder personen zou elke taak bij niemand komen te staan. Dan verandert er niets, de volgende ronde leest opnieuw.
  if (!personen.length) throw new Error('De personen konden niet gelezen worden.')
  const persoonVan = (naam: string | null) => (naam ? kiesPersoon(personen, { naam }) : null)
  let gedaan = 0

  // 1. Nieuwe spiegels: actief, nog niet af, nog geen taak in de agenda.
  const teMaken = taken.filter((t) => t.actief && !t.ag_item_id && !isAfgewerkt(t))
  if (teMaken.length) {
    const refs = teMaken.map((t) => `fiscaal:${t.sleutel}`)
    const al = new Map<string, string>()
    for (let i = 0; i < refs.length; i += 200) {
      const bestaand = await lijstOfFout<{ id: string; bron_ref: string }>(admin.from('ag_items').select('id, bron_ref').in('bron_ref', refs.slice(i, i + 200)).is('verwijderd_op', null))
      for (const r of bestaand) al.set(r.bron_ref, r.id)
    }
    const rijen = teMaken.filter((t) => !al.has(`fiscaal:${t.sleutel}`)).map((t) => {
      const sp = spiegelVoor(t)
      const wie = persoonVan(sp.wie)
      return {
        taak: t, wie, afdruk: afdrukVan(sp),
        rij: {
          titel: sp.titel, beschrijving: sp.beschrijving, soort: 'taak', status: 'open', lijst_id: plek.lijsten[t.onderneming], ...datumVelden(sp),
          labels: [], eigenaar_id: wie, gemaakt_door: DOOR, in_app_gewijzigd_op: nu(), bron_ref: `fiscaal:${t.sleutel}`, velden: { fiscaal: { taak_id: t.id } },
        },
      }
    })
    const zonderWie = new Set<string | undefined>()
    for (let i = 0; i < rijen.length; i += 100) {
      const stuk = rijen.slice(i, i + 100)
      const { data, error } = await admin.from('ag_items').insert(stuk.map((x) => x.rij)).select('id, bron_ref')
      if (error) throw new Error(error.message)
      for (const r of (data ?? []) as { id: string; bron_ref: string }[]) al.set(r.bron_ref, r.id)
      const toeg = stuk.flatMap((x) => (x.wie ? [{ item_id: al.get(`fiscaal:${x.taak.sleutel}`), persoon_id: x.wie }] : [])).filter((x) => x.item_id)
      if (toeg.length && (await admin.from('ag_toegewezen').insert(toeg)).error) for (const x of toeg) zonderWie.add(x.item_id)
      gedaan += stuk.length
    }
    // Koppelen (ook wat al bestond) en de afdruk bewaren; kwam er niemand op te staan, dan zonder afdruk: de volgende ronde zet de persoon er alsnog op.
    const koppel = teMaken.filter((t) => al.has(`fiscaal:${t.sleutel}`))
    for (let i = 0; i < koppel.length; i += 10) {
      await Promise.all(koppel.slice(i, i + 10).map((t) => admin.from('fiscale_taken').update({ ag_item_id: al.get(`fiscaal:${t.sleutel}`), agenda_afdruk: zonderWie.has(al.get(`fiscaal:${t.sleutel}`)) ? null : afdrukVan(spiegelVoor(t)) }).eq('id', t.id)))
    }
  }

  // 2. Bestaande spiegels bijwerken als de taak veranderde.
  const teWerken = taken.filter((t) => t.ag_item_id && t.agenda_afdruk !== afdrukVan(spiegelVoor(t)))
  for (let i = 0; i < teWerken.length; i += 10) {
    await Promise.all(teWerken.slice(i, i + 10).map(async (t) => {
      // Eén taak die niet lukt, houdt de andere niet tegen; ze komt de volgende ronde opnieuw.
      try { await werkSpiegelBij(admin, t, persoonVan, plek); gedaan++ } catch (e) { console.error('[fiscaal] agenda', t.id, e instanceof Error ? e.message : e) }
    }))
  }
  return gedaan
}

/** Onderaan de taak in de agenda: uitgezet of weer aangezet. */
const UIT_REGEL = 'Niet meer actief in Boekhouding & Fiscaal', AAN_REGEL = 'Weer actief in Boekhouding & Fiscaal'

async function werkSpiegelBij(admin: Admin, t: FiscaleTaak, persoonVan: (n: string | null) => string | null, plek: AgendaPlek) {
  const sp = spiegelVoor(t)
  let oud: { klaar?: boolean; wie?: string | null; beschrijving?: string } = {}
  try { oud = t.agenda_afdruk ? JSON.parse(t.agenda_afdruk) : {} } catch { /* oude afdruk */ }
  const { data: item, error: le } = await admin.from('ag_items').select('id, status, verwijderd_op, beschrijving').eq('id', t.ag_item_id).maybeSingle()
  if (le) throw new Error(le.message)
  if (!item || (item as { verwijderd_op: string | null }).verwijderd_op) {
    // Iemand gooide de taak in de agenda weg: niets terugzetten, enkel de afdruk bewaren.
    await admin.from('fiscale_taken').update({ agenda_afdruk: afdrukVan(sp) }).eq('id', t.id)
    return
  }
  const inTaak = (item as { beschrijving: string | null }).beschrijving ?? ''
  const patch: ItemPatch = {
    titel: sp.titel, ...nieuweBeschrijving(sp.beschrijving, inTaak, spiegelSlot(t.id), oud.beschrijving),
    lijst_id: plek.lijsten[t.onderneming], ...datumVelden(sp), in_app_gewijzigd_op: nu(), updated_at: nu(),
  }
  if (sp.klaar !== !!oud.klaar) {
    const klaar = (item as { status: string }).status === 'klaar'
    if (sp.klaar && !klaar) Object.assign(patch, { status: 'klaar', afgerond_op: nu(), afgerond_door: DOOR })
    if (!sp.klaar && klaar) Object.assign(patch, { status: 'open', afgerond_op: null, afgerond_door: null })
  }
  // Lukt iets niet, dan bewaren we de afdruk niet: de volgende ronde probeert het opnieuw.
  const { error } = await admin.from('ag_items').update(patch).eq('id', t.ag_item_id)
  if (error) throw new Error(error.message)
  if (sp.wie !== (oud.wie ?? null)) {
    // Eerst de nieuwe persoon erbij, dan pas de vorige eraf: nooit een taak zonder iemand.
    const p = persoonVan(sp.wie)
    const bij = p ? (await admin.from('ag_toegewezen').upsert({ item_id: t.ag_item_id, persoon_id: p }, { onConflict: 'item_id,persoon_id', ignoreDuplicates: true })).error : null
    if (bij) throw new Error(bij.message)
    const weg = admin.from('ag_toegewezen').delete().eq('item_id', t.ag_item_id)
    const { error: we } = await (p ? weg.neq('persoon_id', p) : weg)
    if (we) throw new Error(we.message)
    const { error: ee } = await admin.from('ag_items').update({ eigenaar_id: p }).eq('id', t.ag_item_id)
    if (ee) throw new Error(ee.message)
  }
  if (!t.actief && !oud.klaar) await notitieBijAppTaak(admin, t.ag_item_id!, `${UIT_REGEL} (${t.sleutel.startsWith('factuur:') && !t.aangepast.includes('actief') ? 'factuur niet meer vervallen' : 'instelling aangepast'}).`).catch(() => null)
  // Weer aangezet: anders blijft bij een lopende deadline staan dat ze niet meer actief is.
  const stondUit = inTaak.lastIndexOf(UIT_REGEL) > inTaak.lastIndexOf(AAN_REGEL)
  if (t.actief && oud.klaar && !sp.klaar && stondUit && !(await notitieBijAppTaak(admin, t.ag_item_id!, `${AAN_REGEL}.`))) throw new Error('De regel onderaan de taak is niet bewaard.')
  await admin.from('fiscale_taken').update({ agenda_afdruk: afdrukVan(sp) }).eq('id', t.id)
}

/**
 * Afgevinkt of terug open in de agenda: de status van de fiscale taak volgt.
 * Aangeroepen vanuit de agenda (item.wijzig); niets als het geen fiscale taak is.
 * Lukt het niet, dan een fout: de agenda bewaart de taak zelf pas daarna.
 */
export async function naAgendaStatus(admin: Admin, itemId: string, klaar: boolean, door: string | null): Promise<void> {
  const data = rijOfFout(await admin.from('fiscale_taken').select(TAAK_VELDEN).eq('ag_item_id', itemId).maybeSingle())
  if (!data) return
  const t = naarTaak(data as Record<string, unknown>)
  let status: Status | null = null
  if (klaar && !isAfgewerkt(t)) status = t.soort !== 'betaling' && t.soort !== 'opvolging' && (t.bedrag_te_betalen ?? 0) > 0 ? 'betaald' : eindstatus(t.soort)
  if (!klaar && isAfgewerkt(t) && t.status !== 'niet_van_toepassing') status = t.soort === 'opvolging' ? 'openstaand' : 'nog_te_doen'
  if (!status) return
  const ubo = isUboBevestiging(t)
  // De dag van afvinken is de dag van indienen. Dezelfde dag terug open (Ongedaan maken) = die datum weer weg.
  const vandaag = vandaagBrussel()
  let indieningsdatum = t.indieningsdatum
  if (ubo && status === 'ingediend') indieningsdatum = t.indieningsdatum ?? vandaag
  else if (ubo && t.status === 'ingediend' && t.indieningsdatum === vandaag) indieningsdatum = null
  const nieuw: FiscaleTaak = { ...t, status, indieningsdatum }
  // Eerst de datum: lukt dat niet, dan blijft de taak zichtbaar openstaan in Boekhouding & Fiscaal.
  // De taak voor volgend jaar komt vanzelf bij de volgende synchronisatie (elk uur).
  if (ubo && status === 'ingediend') await uboIngediend(admin, nieuw)
  else if (ubo && t.status === 'ingediend') await uboHeropend(admin, t)
  const { error } = await admin.from('fiscale_taken').update({
    status, bijgewerkt_door: door ?? 'Agenda', updated_at: nu(),
    ...(indieningsdatum !== t.indieningsdatum ? { indieningsdatum } : {}),
    agenda_afdruk: afdrukVan(spiegelVoor(nieuw)),
  }).eq('id', t.id)
  if (error) throw new Error(error.message)
}

/** UBO: een ingediende bevestiging wordt de nieuwe "laatste bevestiging" (de volgende komt vanzelf). */
async function uboIngediend(admin: Admin, taak: FiscaleTaak): Promise<void> {
  if (!isUboBevestiging(taak)) return
  const inst = await leesFiscaal(admin)
  const dag = uboNaIndienen(taak, inst.bv.ubo_laatste, vandaagBrussel())
  if (dag) await bewaarSetting(admin, 'fiscaal', { ...inst, bv: { ...inst.bv, ubo_laatste: dag } })
}

/** Per ongeluk afgevinkt in de agenda en teruggezet: ook de laatste bevestiging gaat terug naar wat ze was. */
async function uboHeropend(admin: Admin, taak: FiscaleTaak): Promise<void> {
  const [inst, { data, error }] = await Promise.all([
    leesFiscaal(admin),
    admin.from('fiscale_taken').select('serie, sleutel, indieningsdatum').in('serie', ['ubo:bv', 'ubow:bv']).eq('status', 'ingediend').neq('id', taak.id),
  ])
  if (error) throw new Error(error.message)
  const vorige = uboNaHeropenen(taak, inst.bv.ubo_laatste, (data ?? []) as FiscaleTaak[])
  if (vorige !== undefined) await bewaarSetting(admin, 'fiscaal', { ...inst, bv: { ...inst.bv, ubo_laatste: vorige } })
}

// ── Acties vanuit Boekhouding & Fiscaal ──────────────────────────────────────

export class FiscaalFout extends Error {}

export async function wijzigTaak(admin: Admin, id: string, b: Record<string, unknown>, door: string): Promise<FiscaleTaak> {
  const { data, error: leesFout } = await admin.from('fiscale_taken').select(TAAK_VELDEN).eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new FiscaalFout('Deze taak bestaat niet.')
  const t = naarTaak(data as Record<string, unknown>)
  if (typeof b.versie === 'string' && Date.parse(b.versie) !== Date.parse(t.updated_at)) throw new FiscaalFout('Iemand anders paste deze taak intussen aan. Herlaad en probeer opnieuw.')
  const { patch, fout } = controleerWijziging(t, b)
  if (fout) throw new FiscaalFout(fout)
  if (!Object.keys(patch).length) return t
  // Eerst de datum van de laatste UBO-bevestiging, zoals bij afvinken in de agenda: lukt dat niet, dan blijft de taak open staan.
  if (patch.status === 'ingediend' && t.status !== 'ingediend') await uboIngediend(admin, { ...t, ...patch } as FiscaleTaak)
  const { data: na, error } = await admin.from('fiscale_taken').update({ ...patch, bijgewerkt_door: door, updated_at: nu() }).eq('id', id).select(TAAK_VELDEN).single()
  if (error || !na) throw new FiscaalFout(error?.message ?? 'Bewaren mislukt.')
  const taak = naarTaak(na as Record<string, unknown>)
  // Wat er van de generator afhangt (UBO, neerlegging na goedkeuring) en de agenda zelf.
  const afhankelijk = isUboBevestiging(taak) || /^jr:bv:.*:goedkeuren$/.test(taak.sleutel)
  if (afhankelijk) await synchroniseer(admin)
  else await zetAgenda(admin, [taak]).catch(() => null)
  const { data: vers } = await admin.from('fiscale_taken').select(TAAK_VELDEN).eq('id', id).single()
  return naarTaak((vers ?? na) as Record<string, unknown>)
}

/** Herhaling van een serie stoppen of hervatten. Wat er al staat blijft; enkel wat nog moet komen en niemand aanraakte, valt weg. */
export async function zetHerhaling(admin: Admin, serie: string, aan: boolean): Promise<void> {
  if (!/^[a-z0-9]+:(ez|bv|beide)$/.test(serie)) throw new FiscaalFout('Onbekende reeks.')
  const inst = await leesFiscaal(admin)
  const uit = new Set(inst.series_uit)
  if (aan) uit.delete(serie); else uit.add(serie)
  await bewaarSetting(admin, 'fiscaal', { ...inst, series_uit: [...uit] })
  await synchroniseer(admin)
}

/** `gezien` = wat het scherm toonde: enkel wat daar zelf veranderde komt erbij (de UBO-datum of het boekjaar kan intussen veranderd zijn). */
export async function bewaarInstellingen(admin: Admin, ruw: unknown, gezien?: unknown): Promise<Instellingen> {
  const nieuw = leesInstellingen(ruw)
  const inst = gezien ? leesInstellingen(opBewaard(await leesFiscaal(admin), leesInstellingen(gezien), nieuw)) : nieuw
  await bewaarSetting(admin, 'fiscaal', inst)
  await synchroniseer(admin)
  return leesFiscaal(admin)
}

/** Een gebeurtenis registreren (UBO-wijziging, Dimona, dividend): de taken komen er meteen bij. */
export async function registreerGebeurtenis(admin: Admin, b: Record<string, unknown>, door: string): Promise<number> {
  const inst = await leesFiscaal(admin)
  const id = crypto.randomUUID()
  const datum = b.datum
  if (!isDatum(datum)) throw new FiscaalFout('Kies een datum.')
  let sjablonen: Sjabloon[]
  if (b.soort === 'ubo') {
    const wat = typeof b.wat === 'string' && (UBO_WIJZIGINGEN as readonly string[]).includes(b.wat) ? b.wat : null
    if (!wat) throw new FiscaalFout('Kies wat er wijzigde.')
    sjablonen = [uboWijziging(id, datum, wat, inst)]
  } else if (b.soort === 'dimona_in' || b.soort === 'dimona_uit') {
    sjablonen = [dimona(id, b.soort === 'dimona_in' ? 'in' : 'uit', datum, typeof b.wie === 'string' ? b.wie : '', inst)]
  } else if (b.soort === 'dividend') {
    sjablonen = dividend(id, datum, Array.isArray(b.labels) ? (b.labels as unknown[]).filter((x): x is string => typeof x === 'string') : [], inst)
  } else throw new FiscaalFout('Onbekende gebeurtenis.')
  const wie = await standaardWie(admin)
  const rijen = sjablonen.map((s) => ({ ...nieuweRij(s, wie[s.onderneming]), bijgewerkt_door: door }))
  const { error } = await admin.from('fiscale_taken').insert(rijen)
  if (error) throw new FiscaalFout(error.message)
  const { data } = await admin.from('fiscale_taken').select(TAAK_VELDEN).in('sleutel', sjablonen.map((s) => s.sleutel))
  await zetAgenda(admin, ((data ?? []) as Record<string, unknown>[]).map(naarTaak)).catch(() => null)
  return sjablonen.length
}

/** Wat de generator nu maakt (om plaatshouders te verbergen waarvan de instelling intussen aan staat). */
export async function actueleSleutels(admin: Admin): Promise<string[]> {
  const inst = await leesFiscaal(admin)
  return genereer(inst, { vandaag: vandaagBrussel() }).filter((s) => s.sleutel.startsWith('plh:')).map((s) => s.sleutel)
}

export async function personenNamen(admin: Admin): Promise<string[]> {
  const p = await appPersonen(admin).catch(() => [])
  return p.map((x) => x.naam)
}
