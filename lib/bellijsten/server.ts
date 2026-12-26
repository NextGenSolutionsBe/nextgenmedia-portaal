import 'server-only'
import { createHash, randomUUID } from 'crypto'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { persoonVanGebruiker } from '@/lib/agenda/personen-server'
import { maakAppTaak, sluitAppTaak, heropenAppTaak, lijstVoor, appPersonen, kiesPersoon, type LijstSoort, type AppPersoon } from '@/lib/agenda/app-taken-server'
import { voegNotitieToe } from '@/lib/opdrachten-notities'
import { bedrijfVanKaart, kolomInfo, kolomVan, projectVerantwoordelijke } from '@/lib/opdrachten-kanban'
import { inBlokken } from '@/lib/alle-rijen'
import { naAntwoord } from '@/lib/na-antwoord'
import { metReeksContract, zonderWachtend } from '@/lib/facturen/wacht-op-contract'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { klantenVanBedrijf, magKaartZien, magKlantKoppelen, magMeetingZien } from '@/lib/bedrijven/afscherming-server'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { eigenaarVanDomein } from '@/lib/werking/instellingen'
import { zoneNaarIso } from '@/lib/meetings/model'
import {
  SleutelIndex, sleutelsVan, sleutelKolommen, dubbelTekst, standTekst, alGebeld, sorteerDubbels, telefoonNummers, mailSleutel, telSleutel, webSleutel, naamSleutel,
  isBelBedrijf, brusselDag, UITKOMST_LABEL, zonderNagekeken, statVenster, statJaren, statMaanden, periodeNaam, klokSeconden, STAT_START,
  type BelLead, type BelLijst, type BelBedrijf, type BelUitkomst, type Dubbel, type NieuweLead, type Sleutels,
} from './model'
import {
  verkoopStats, persoonSleutel, lifetimeWaarden, geclosedeKlanten, kaartUitkomst, omzetPerCollega, ranglijsten, statDetail, moetTerugbellen,
  type Ranglijst, type OmzetCollega, type OmzetRij, type StatDetail, type DetailNotitie, type DetailLead,
  type StatLead, type StatNotitie, type Stats, type StatKlok, type GeclosedKlant, type Ltv, type LtvFactuur, type LtvReeks, type LtvMaand,
} from './stats'

/**
 * Verkoop: bellijsten (15 dec 2026). Een lead is een bedrijf in abm_bedrijven
 * met een lijst; elk belletje een notitie in abm_notities met een uitkomst.
 *  - Afspraak: de meeting komt uit de Meeting Inplanner (zelfde planvenster);
 *    daarna staat de lead in de Pipeline in Afspraak (bestaande lopende kaart van
 *    dat bedrijf, anders een nieuwe) en hangt de meeting aan die kaart.
 *  - Later terugbellen: een taak in de agenda van wie belde, met de notitie.
 *  - Geen interesse: naar de prullenmand (reden mag), terugzetten kan.
 * Niets wordt ooit verwijderd; enkel "weghalen" zet een lead uit de lijst (verwijderd_op).
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'https://app.nextgenmedia.be').replace(/\/$/, '')
const nu = () => new Date().toISOString()
/** Een vast id uit een tekst: dezelfde rij van een import krijgt bij een tweede poging hetzelfde id. */
const vastId = (tekst: string) => {
  const h = createHash('sha256').update(tekst).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export const LEAD_VELDEN = [
  'id', 'lijst_id', 'naam', 'contactpersoon', 'functie', 'telefoon', 'email', 'website', 'adres', 'gemeente', 'sector', 'btw_nummer',
  'notitie', 'extra', 'bedrijf', 'geen_interesse_op', 'geen_interesse_door', 'geen_interesse_reden',
  'opvolgen_op', 'opvolgen_uur', 'opvolgen_notitie', 'opvolgen_door', 'opvolgen_door_id', 'terugbel_taak_id',
  'afspraak_op', 'afspraak_door', 'meeting_id', 'opdracht_id', 'client_id',
  'gebeld_aantal', 'laatst_gebeld_op', 'laatst_gebeld_door', 'volgorde', 'created_at', 'geen_dubbel', 'gearchiveerd_op', 'gearchiveerd_door',
].join(', ')

export class BelFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

/** Alle rijen van een vraag, per 1000. */
async function alle<T>(maak: (van: number, tot: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>, max = 50_000): Promise<T[]> {
  const uit: T[] = []
  for (let van = 0; van < max; van += 1000) {
    const { data, error } = await maak(van, van + 999)
    if (error) throw new Error(error.message)
    uit.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) break
  }
  return uit
}

// ── Wie belt ────────────────────────────────────────────────────────────────

export type Ik = { userId: string; email: string; naam: string; persoonId: string | null }

/** Naam uit de agenda (volledige naam), anders uit het account. */
export async function wieBenIk(admin: Admin, p: { userId: string; email: string; naam: string | null }): Promise<Ik> {
  const persoon = await persoonVanGebruiker(admin as never, p.userId) // niet te lezen = een fout: anders staat een belletje op de verkeerde naam
  return { userId: p.userId, email: p.email, naam: (persoon?.naam || p.naam || p.email).trim(), persoonId: persoon?.id ?? null }
}

// ── Lijsten ─────────────────────────────────────────────────────────────────

export type Tellingen = { leads: number; teBellen: number; nuTeBellen: number; terugbellen: number; afspraak: number; prullenmand: number; gebeld: number; archief: number }
export type LijstMetTellingen = BelLijst & { tellingen: Tellingen }

const LEEG: Tellingen = { leads: 0, teBellen: 0, nuTeBellen: 0, terugbellen: 0, afspraak: 0, prullenmand: 0, gebeld: 0, archief: 0 }

async function tellingen(admin: Admin, vandaag: string): Promise<Map<string, Tellingen>> {
  const { data, error } = await admin.rpc('abm_lijst_tellingen', { p_vandaag: vandaag })
  if (error) throw new Error(error.message)
  const m = new Map<string, Tellingen>()
  for (const r of (data ?? []) as Record<string, number | string | null>[]) {
    if (!r.lijst_id) continue
    m.set(String(r.lijst_id), {
      leads: Number(r.leads), teBellen: Number(r.te_bellen), nuTeBellen: Number(r.nu_te_bellen), terugbellen: Number(r.terugbellen),
      afspraak: Number(r.afspraak), prullenmand: Number(r.prullenmand), gebeld: Number(r.gebeld), archief: Number(r.archief ?? 0),
    })
  }
  return m
}

/** Mag wie aan één bedrijf vastzit deze lijst zien? Enkel lijsten van dat bedrijf. */
export const magLijst = (l: { bedrijf: string | null }, vast: string | null) => !vast || l.bedrijf === vast

export async function laadLijsten(admin: Admin, vast: string | null): Promise<LijstMetTellingen[]> {
  const vandaag = brusselDag()
  const [{ data, error }, t] = await Promise.all([
    admin.from('abm_lijsten').select('id, naam, bedrijf, created_by, created_at').is('verwijderd_op', null).order('created_at', { ascending: false }),
    tellingen(admin, vandaag),
  ])
  if (error) throw new Error(error.message)
  return ((data ?? []) as BelLijst[]).filter((l) => magLijst(l, vast)).map((l) => ({ ...l, tellingen: t.get(l.id) ?? LEEG }))
}

/** Een lijst die weg is of niet van jouw bedrijf: geen lijst. Niet te lezen is een fout, anders komt de terugbeltaak in de verkeerde agendalijst. */
const geenLijst = (e: unknown): null => { if (e instanceof BelFout) return null; throw e }

export async function laadLijstRij(admin: Admin, id: string, vast: string | null): Promise<BelLijst> {
  const { data, error: leesFout } = await admin.from('abm_lijsten').select('id, naam, bedrijf, created_by, created_at').eq('id', id).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  if (!data || !magLijst(data as BelLijst, vast)) throw new BelFout('Deze lijst bestaat niet (meer).', 404)
  return data as BelLijst
}

export async function maakLijst(admin: Admin, naam: string, bedrijf: BelBedrijf | null, ik: Ik): Promise<BelLijst> {
  const { data, error } = await admin.from('abm_lijsten').insert({ naam, bedrijf, created_by: ik.naam, created_by_id: ik.userId }).select('id, naam, bedrijf, created_by, created_at').single()
  if (error) throw new Error(error.message)
  return data as BelLijst
}

/** `undefined` = niet aangepast; `null` als bedrijf = beide. */
export async function wijzigLijst(admin: Admin, id: string, naam: string | undefined, bedrijf: BelBedrijf | null | undefined): Promise<void> {
  const { error } = await admin.from('abm_lijsten').update({ ...(naam === undefined ? {} : { naam }), ...(bedrijf === undefined ? {} : { bedrijf }), updated_at: nu() }).eq('id', id)
  if (error) throw new Error(error.message)
  if (bedrijf === undefined) return
  // Het bedrijf van de leads volgt de lijst (zo tellen de belletjes bij het juiste bedrijf in de scorecard).
  const { error: leadsFout } = await admin.from('abm_bedrijven').update({ bedrijf, updated_at: nu() }).eq('lijst_id', id)
  if (leadsFout) throw new Error(leadsFout.message)
}

/** Een lijst weghalen kan enkel als er geen leads meer in staan (niet kunnen tellen = niet weghalen). */
export async function verwijderLijst(admin: Admin, id: string): Promise<void> {
  const { count, error: telFout } = await admin.from('abm_bedrijven').select('id', { count: 'exact', head: true }).eq('lijst_id', id).is('verwijderd_op', null)
  if (telFout || count === null) throw new Error(telFout?.message || 'De leads in deze lijst konden niet geteld worden.')
  if (count > 0) throw new BelFout('Er staan nog leads in deze lijst. Een lijst met leads blijft bewaard.', 409)
  const { error } = await admin.from('abm_lijsten').update({ verwijderd_op: nu() }).eq('id', id)
  if (error) throw new Error(error.message)
}

// ── Dubbels: wat we al kennen ───────────────────────────────────────────────

type Ref = { id: string; naam: string; s: Sleutels; status?: string | null; stage?: string | null; bedrijf?: string | null }

let klantCache: { tot: number; data: Ref[] } | null = null
let kaartCache: { tot: number; data: Ref[] } | null = null
let oudCache: { tot: number; data: Ref[] } | null = null

async function klantRefs(admin: Admin): Promise<Ref[]> {
  if (klantCache && klantCache.tot > Date.now()) return klantCache.data
  const data = await alle<Record<string, string | null>>((a, b) => admin.from('clients').select('id, company_name, contact_name, email, telefoon, website_url, btw_nummer').order('id').range(a, b))
  const uit = data.map((k) => ({
    id: String(k.id), naam: k.company_name || k.contact_name || 'Klant',
    s: sleutelsVan({ naam: k.company_name, website: k.website_url, telefoon: k.telefoon, email: k.email, btw_nummer: k.btw_nummer }),
  }))
  klantCache = { tot: Date.now() + 60_000, data: uit }
  return uit
}

const MAIL_RE = /[^\s@<>()"';,]+@[^\s@<>()"';,]+\.[a-z]{2,}/i
const URL_RE = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+/i
const TEL_RE = /\+?\d[\d\s./-]{7,}\d/

async function kaartRefs(admin: Admin): Promise<Ref[]> {
  if (kaartCache && kaartCache.tot > Date.now()) return kaartCache.data
  const [data, klanten] = await Promise.all([
    alle<Record<string, string | null>>((a, b) => admin.from('opdrachten').select('id, client_id, klant_vrij, status, omschrijving, merk, bedrijf, diensten').order('created_at', { ascending: false }).order('id').range(a, b)),
    klantRefs(admin),
  ])
  const perKlant = new Map(klanten.map((k) => [k.id, k]))
  const uit = data.map((o) => {
    const klant = o.client_id ? perKlant.get(o.client_id) : null
    const t = String(o.omschrijving ?? '')
    const naam = klant?.naam || o.klant_vrij || 'Kaart'
    return {
      id: String(o.id), naam, status: o.status,
      bedrijf: bedrijfVanKaart({ merk: o.merk, bedrijf: o.bedrijf, diensten: (o.diensten as unknown as string[] | null) ?? null }),
      s: {
        naam: naamSleutel(naam), web: webSleutel(t.match(URL_RE)?.[0]) ?? klant?.s.web ?? null, tel: telSleutel(t.match(TEL_RE)?.[0]) ?? klant?.s.tel ?? null,
        mail: mailSleutel(t.match(MAIL_RE)?.[0]) ?? klant?.s.mail ?? null, btw: klant?.s.btw ?? null,
      },
    }
  })
  kaartCache = { tot: Date.now() + 60_000, data: uit }
  return uit
}

/** Bedrijven die in de oude belpipeline (tot 2 nov 2026) al gebeld of gecontacteerd werden. */
async function oudeRefs(admin: Admin): Promise<Ref[]> {
  if (oudCache && oudCache.tot > Date.now()) return oudCache.data
  try {
    type Rij = { id: string; stage_key: string | null; sales_companies: Record<string, string | null> | null; sales_contacts: Record<string, string | null> | null }
    const [data, { data: stages }] = await Promise.all([
      alle<Rij>((a, b) => admin.from('sales_leads').select('id, stage_key, sales_companies(name, website, phone, email), sales_contacts(phone, mobile, email)')
        .or('stage_key.not.in.(outbound,inbound,to_contact),geen_gehoor_count.gt.0,laatste_notitie.not.is.null').order('id').range(a, b)),
      admin.from('sales_stages').select('key, label'),
    ])
    const label = new Map(((stages ?? []) as { key: string; label: string }[]).map((s) => [s.key, s.label]))
    const uit = data.filter((r) => r.sales_companies?.name).map((r) => {
      const c = r.sales_companies!, p = r.sales_contacts
      const s = sleutelsVan({ naam: c.name, website: c.website, telefoon: c.phone || p?.phone || p?.mobile, email: c.email || p?.email })
      return { id: r.id, naam: String(c.name), s, stage: r.stage_key ? label.get(r.stage_key) ?? r.stage_key : null }
    })
    oudCache = { tot: Date.now() + 10 * 60_000, data: uit }
    return uit
  } catch (e) {
    // Enkel leeg als de oude belpipeline er niet (meer) is. Niet te lezen is niet "nooit gebeld".
    stopBijLeesfout({ error: e as Error })
    return []
  }
}

type AndereLead = Pick<BelLead, 'id' | 'lijst_id' | 'naam' | 'geen_interesse_op' | 'afspraak_op' | 'opvolgen_op' | 'opdracht_id' | 'gebeld_aantal' | 'gearchiveerd_op'>

/** Leads uit andere lijsten (of alle lijsten) met dezelfde sleutels, via de index in de databank. */
async function andereLeads(admin: Admin, sleutels: Sleutels[], nietLijst: string | null): Promise<(AndereLead & { s: Sleutels })[]> {
  const verzamel = (k: keyof Sleutels) => [...new Set(sleutels.map((s) => s[k]).filter((v): v is string => !!v))]
  const zoek = { p_naam: verzamel('naam'), p_web: verzamel('web'), p_tel: verzamel('tel'), p_mail: verzamel('mail'), p_btw: verzamel('btw'), p_niet_lijst: nietLijst }
  // Per 1000: met één vraag bleven dubbels voorbij rij 1000 onzichtbaar.
  const data = await alle<Record<string, unknown>>((a, b) => admin.rpc('abm_zoek_sleutels', zoek).order('id').range(a, b))
  return data.map((r) => ({
    id: String(r.id), lijst_id: (r.lijst_id as string | null) ?? null, naam: String(r.naam ?? ''),
    geen_interesse_op: (r.geen_interesse_op as string | null) ?? null, afspraak_op: (r.afspraak_op as string | null) ?? null,
    opvolgen_op: (r.opvolgen_op as string | null) ?? null, opdracht_id: (r.opdracht_id as string | null) ?? null, gebeld_aantal: Number(r.gebeld_aantal ?? 0),
    gearchiveerd_op: (r.gearchiveerd_op as string | null) ?? null,
    s: { naam: (r.naam_sleutel as string | null) ?? null, web: (r.web_sleutel as string | null) ?? null, tel: (r.tel_sleutel as string | null) ?? null, mail: (r.mail_sleutel as string | null) ?? null, btw: (r.btw_sleutel as string | null) ?? null },
  }))
}

type Context = {
  eigen: SleutelIndex<{ id: string; naam: string }>
  ander: SleutelIndex<AndereLead>
  klanten: SleutelIndex<Ref>
  kaarten: SleutelIndex<Ref>
  oud: SleutelIndex<Ref>
  lijstNaam: Map<string, string>
  /** De lijst waar we naar kijken: een lead daaruit is "dubbel in deze lijst". */
  eigenLijst: string | null
  /** Zit wie kijkt aan één bedrijf vast: dan zeggen we niet wat er van het andere bedrijf is. */
  vast: string | null
  lijstBedrijf: Map<string, string | null>
  eigenKlanten: Set<string>
}

async function maakContext(admin: Admin, eigen: { id: string; naam: string; s: Sleutels }[], eigenLijst: string | null, zoek: Sleutels[], nietLijst: string | null, vast: string | null): Promise<Context> {
  const [ander, klanten, kaarten, oud, { data: lijsten }, eigenKlanten] = await Promise.all([
    andereLeads(admin, zoek, nietLijst),
    klantRefs(admin), kaartRefs(admin), oudeRefs(admin),
    admin.from('abm_lijsten').select('id, naam, bedrijf'),
    isBelBedrijf(vast) ? klantenVanBedrijf(vast) : Promise.resolve(new Set<string>()),
  ])
  const ctx: Context = {
    eigen: new SleutelIndex(), ander: new SleutelIndex(), klanten: new SleutelIndex(), kaarten: new SleutelIndex(), oud: new SleutelIndex(),
    lijstNaam: new Map(((lijsten ?? []) as { id: string; naam: string }[]).map((l) => [l.id, l.naam])),
    eigenLijst, vast, eigenKlanten,
    lijstBedrijf: new Map(((lijsten ?? []) as { id: string; bedrijf: string | null }[]).map((l) => [l.id, l.bedrijf])),
  }
  for (const e of eigen) ctx.eigen.voeg({ id: e.id, naam: e.naam }, e.s)
  for (const a of ander) ctx.ander.voeg(a, a.s)
  for (const k of klanten) ctx.klanten.voeg(k, k.s)
  for (const k of kaarten) ctx.kaarten.voeg(k, k.s)
  for (const o of oud) ctx.oud.voeg(o, o.s)
  return ctx
}

function dubbelsVan(ctx: Context, l: { id: string; s: Sleutels; client_id?: string | null; opdracht_id?: string | null; geen_dubbel?: string[] | null }): Dubbel[] {
  const uit: Dubbel[] = []
  // Van het andere bedrijf blijft het driehoekje, zonder naam, fase of lijst.
  const mag = (ja: boolean) => !ctx.vast || ja
  for (const { item, reden } of ctx.klanten.zoek(l.s)) if (item.id !== l.client_id) uit.push({ soort: 'klant', tekst: dubbelTekst('klant', `Al klant: ${item.naam}`, mag(ctx.eigenKlanten.has(item.id))), reden, ref: `klant:${item.id}` })
  for (const { item, reden } of ctx.kaarten.zoek(l.s)) {
    if (item.id === l.opdracht_id) continue
    uit.push({ soort: 'pipeline', tekst: dubbelTekst('pipeline', `In de Pipeline: ${item.naam} (${kolomInfo(kolomVan(item.status)).label})`, mag(item.bedrijf === ctx.vast)), reden, ref: `kaart:${item.id}` })
  }
  for (const { item, reden } of ctx.ander.zoek(l.s)) {
    if (item.id === l.id) continue
    if (item.lijst_id && item.lijst_id === ctx.eigenLijst) { uit.push({ soort: 'lijst', tekst: `Staat al in deze lijst: ${item.naam}, ${standTekst(item)}`, reden, ref: `lead:${item.id}` }); continue }
    const lijst = item.lijst_id ? ctx.lijstNaam.get(item.lijst_id) ?? 'een andere lijst' : 'Account-based marketing'
    uit.push({ soort: 'andere_lijst', tekst: dubbelTekst('andere_lijst', `${alGebeld(item) ? 'Al ooit gebeld' : 'Staat ook'} in "${lijst}": ${item.naam}, ${standTekst(item)}`, mag(!!item.lijst_id && ctx.lijstBedrijf.get(item.lijst_id) === ctx.vast)), reden, ref: `lead:${item.id}` })
  }
  for (const { item, reden } of ctx.oud.zoek(l.s)) uit.push({ soort: 'oud', tekst: dubbelTekst('oud', `Al ooit gebeld in de oude belpipeline: ${item.naam}${item.stage ? ` (${item.stage})` : ''}`, mag(false)), reden, ref: `oud:${item.id}` })
  for (const { item, reden } of ctx.eigen.zoek(l.s)) if (item.id !== l.id) uit.push({ soort: 'lijst', tekst: `Dubbel in deze lijst: ${item.naam}`, reden, ref: `lead:${item.id}` })
  return sorteerDubbels(zonderNagekeken(uit, l.geen_dubbel)).slice(0, 6)
}

const sleutelsVanRij = (r: Record<string, unknown>): Sleutels => ({
  naam: (r.naam_sleutel as string | null) ?? null, web: (r.web_sleutel as string | null) ?? null, tel: (r.tel_sleutel as string | null) ?? null,
  mail: (r.mail_sleutel as string | null) ?? null, btw: (r.btw_sleutel as string | null) ?? null,
})

// ── Eén lijst met zijn leads ────────────────────────────────────────────────

export type LeadMetDubbels = BelLead & { dubbels: Dubbel[] }

/** De takenlijst van elk bedrijf in de agenda (kleur van de afspraak). */
export type AgendaLijsten = Record<BelBedrijf, string | null>

export async function laadLijst(admin: Admin, id: string, vast: string | null): Promise<{ lijst: BelLijst; leads: LeadMetDubbels[]; agendaLijsten: AgendaLijsten }> {
  const lijst = await laadLijstRij(admin, id, vast)
  const rijen = await alle<Record<string, unknown>>((a, b) => admin.from('abm_bedrijven')
    .select(`${LEAD_VELDEN}, naam_sleutel, web_sleutel, tel_sleutel, mail_sleutel, btw_sleutel`)
    .eq('lijst_id', id).is('verwijderd_op', null).order('volgorde', { ascending: true, nullsFirst: false }).order('created_at').order('id').range(a, b))
  // Een lead zonder sleutels (bv. van vóór de bellijsten) krijgt ze nu, in de achtergrond.
  const zonder = rijen.filter((r) => r.naam_sleutel === null || r.naam_sleutel === undefined)
  const eigen = rijen.map((r) => {
    const s = zonder.includes(r) ? sleutelsVan(r as never) : sleutelsVanRij(r)
    return { id: String(r.id), naam: String(r.naam), s }
  })
  if (zonder.length) {
    naAntwoord(Promise.all(zonder.slice(0, 2000).map((r) => admin.from('abm_bedrijven').update(sleutelKolommen(sleutelsVan(r as never))).eq('id', String(r.id)))), 'zoeksleutels van de bellijst')
  }
  const [ctx, media, solutions] = await Promise.all([
    maakContext(admin, eigen, id, eigen.map((e) => e.s), id, vast),
    lijstVoor(admin as never, 'nextgenmedia' as LijstSoort).catch(() => null),
    lijstVoor(admin as never, 'nextgensolutions' as LijstSoort).catch(() => null),
  ])

  const leads = rijen.map((r, i) => {
    const { naam_sleutel: _a, web_sleutel: _b, tel_sleutel: _c, mail_sleutel: _d, btw_sleutel: _e, ...rest } = r
    void _a; void _b; void _c; void _d; void _e
    const lead = rest as unknown as BelLead
    return { ...lead, gebeld_aantal: Number(lead.gebeld_aantal ?? 0), dubbels: dubbelsVan(ctx, { id: lead.id, s: eigen[i].s, client_id: lead.client_id, opdracht_id: lead.opdracht_id, geen_dubbel: lead.geen_dubbel }) }
  })
  return { lijst, leads, agendaLijsten: { nextgenmedia: media, nextgensolutions: solutions } }
}

export async function laadLead(admin: Admin, id: string, vast: string | null): Promise<BelLead & { lijst: BelLijst | null }> {
  const { data, error: leesFout } = await admin.from('abm_bedrijven').select(LEAD_VELDEN).eq('id', id).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new BelFout('Deze lead bestaat niet (meer).', 404)
  const lead = data as unknown as BelLead
  const lijst = lead.lijst_id ? await laadLijstRij(admin, lead.lijst_id, vast).catch(geenLijst) : null
  if (vast && (!lijst || lijst.bedrijf !== vast)) throw new BelFout('Deze lead bestaat niet (meer).', 404)
  return { ...lead, gebeld_aantal: Number(lead.gebeld_aantal ?? 0), lijst }
}

/**
 * Eén lead zoals focus mode hem toont (met mogelijke dubbels), voor een
 * terugbeltaak in de agenda: daar log je de uitkomst zoals in de bellijst.
 */
export async function laadLeadVoorFocus(admin: Admin, id: string, vast: string | null): Promise<{ lijst: BelLijst; lead: LeadMetDubbels; agendaLijsten: AgendaLijsten }> {
  const { lijst, ...lead } = await laadLead(admin, id, vast)
  if (!lijst) throw new BelFout('Deze lead hoort bij geen bellijst.', 404)
  const s = sleutelsVan(lead as never)
  const [ctx, media, solutions] = await Promise.all([
    maakContext(admin, [{ id: lead.id, naam: lead.naam, s }], lijst.id, [s], null, vast),
    lijstVoor(admin as never, 'nextgenmedia' as LijstSoort).catch(() => null),
    lijstVoor(admin as never, 'nextgensolutions' as LijstSoort).catch(() => null),
  ])
  const dubbels = dubbelsVan(ctx, { id: lead.id, s, client_id: lead.client_id, opdracht_id: lead.opdracht_id, geen_dubbel: lead.geen_dubbel })
  return { lijst, lead: { ...lead, dubbels }, agendaLijsten: { nextgenmedia: media, nextgensolutions: solutions } }
}

export async function notitiesVan(admin: Admin, leadId: string) {
  const { data, error } = await admin.from('abm_notities').select('id, soort, uitkomst, tekst, door, created_at').eq('abm_id', leadId).order('created_at', { ascending: false }).limit(200)
  stopBijLeesfout({ error }) // anders staat er "nog niet gebeld" en belt iemand opnieuw
  return (data ?? []) as { id: string; soort: string; uitkomst: string | null; tekst: string | null; door: string | null; created_at: string }[]
}

// ── Importeren ──────────────────────────────────────────────────────────────

export type ControleUitkomst = { dubbels: { i: number; teksten: string[]; refs: string[] }[]; tellers: Record<'lijst' | 'andere_lijst' | 'klant' | 'pipeline' | 'oud' | 'bestand', number> }

/** Vóór het importeren: welke rijen zijn mogelijke dubbels? Niets wordt bewaard. */
export async function controleerImport(admin: Admin, lijstId: string, leads: Pick<NieuweLead, 'naam' | 'website' | 'telefoon' | 'email' | 'btw_nummer'>[], vast: string | null): Promise<ControleUitkomst> {
  const sleutels = leads.map((l) => sleutelsVan(l))
  const ctx = await maakContext(admin, [], lijstId, sleutels, null, vast)
  const inBestand = new SleutelIndex<number>()
  const tellers = { lijst: 0, andere_lijst: 0, klant: 0, pipeline: 0, oud: 0, bestand: 0 }
  const dubbels: ControleUitkomst['dubbels'] = []
  sleutels.forEach((s, i) => {
    const d = dubbelsVan(ctx, { id: `nieuw-${i}`, s })
    const eerder = inBestand.zoek(s)[0]
    if (eerder) d.push({ soort: 'lijst', tekst: `Dubbel in dit bestand (rij ${eerder.item + 2})`, reden: eerder.reden })
    inBestand.voeg(i, s)
    if (!d.length) return
    for (const soort of new Set(d.map((x) => x.soort))) tellers[soort]++
    if (eerder) tellers.bestand++
    dubbels.push({ i, teksten: d.map((x) => x.tekst), refs: d.map((x) => x.ref).filter((r): r is string => !!r) })
  })
  return { dubbels, tellers }
}

/** Leads toevoegen aan een lijst. Met `zonderDubbels` blijven bedrijven die al in deze lijst staan weg. */
export type ImportResultaat = {
  toegevoegd: number; overgeslagen: number
  /** Hoeveel leads met een uitkomst uit het bestand (niet opgenomen, geen interesse, terugbellen, afspraak). */
  uitkomsten: Record<BelUitkomst, number>
  /** Terugbellen vandaag of later: een taak in de agenda van wie belde. */
  terugbelTaken: number
  /** Afspraken die aan een bestaande kaart in de Pipeline hangen. */
  aanKaart: number
}

/**
 * Leads importeren. Een bestaande lijst mag zeggen wat er al gebeurde
 * (status, gebeld op, terugbellen op, gebeld door): dan staat de lead meteen
 * zo (prullenmand, terugbellen of afspraak) en telt het belletje op die datum
 * mee bij wie belde. Een afspraak hangt aan een kaart in de Pipeline als die
 * er al is (zelfde bedrijf); er komt nooit vanzelf een nieuwe kaart.
 */
export async function importeer(
  admin: Admin, lijst: BelLijst, leads: NieuweLead[], ik: Ik, zonderDubbels: boolean,
  achtergrond?: (p: Promise<unknown>) => void,
): Promise<ImportResultaat> {
  const metDoor = leads.some((l) => l.uitkomst && l.door)
  const metAfspraak = leads.some((l) => l.uitkomst === 'afspraak')
  const [{ data: laatste, error: volgordeFout }, bestaand, personen, kaarten, klanten] = await Promise.all([
    admin.from('abm_bedrijven').select('volgorde').eq('lijst_id', lijst.id).not('volgorde', 'is', null).order('volgorde', { ascending: false }).limit(1),
    zonderDubbels
      ? alle<Record<string, unknown>>((a, b) => admin.from('abm_bedrijven').select('id, naam_sleutel, web_sleutel, tel_sleutel, mail_sleutel, btw_sleutel').eq('lijst_id', lijst.id).is('verwijderd_op', null).order('id').range(a, b))
      : Promise.resolve([]),
    metDoor ? appPersonen(admin as never) : Promise.resolve([] as AppPersoon[]),
    metAfspraak ? kaartRefs(admin) : Promise.resolve([] as Ref[]),
    metAfspraak ? klantRefs(admin) : Promise.resolve([] as Ref[]),
  ])
  if (volgordeFout) throw new Error(volgordeFout.message)
  const idx = new SleutelIndex<string>()
  for (const r of bestaand) idx.voeg(String(r.id), sleutelsVanRij(r))
  // Een afspraak uit het bestand: enkel een kaart van hetzelfde bedrijf (of elk bedrijf bij een lijst voor beide).
  const oIdx = new SleutelIndex<Ref>(); for (const k of kaarten) if (!lijst.bedrijf || k.bedrijf === lijst.bedrijf) oIdx.voeg(k, k.s)
  const kIdx = new SleutelIndex<Ref>(); for (const k of klanten) kIdx.voeg(k, k.s)

  const vandaag = brusselDag()
  // Een datum uit het bestand telt om de middag; zonder datum (of in de toekomst) = nu.
  const tijdVan = (dag: string | null | undefined) => (dag && dag <= vandaag ? zoneNaarIso(dag, '12:00') : nu())
  const wieCache = new Map<string, { naam: string; userId: string | null; persoonId: string | null }>()
  const wieVan = (door: string | null | undefined) => {
    const naam = (door ?? '').trim()
    if (!naam) return { naam: ik.naam, userId: ik.userId as string | null, persoonId: ik.persoonId }
    const al = wieCache.get(naam.toLowerCase()); if (al) return al
    const id = kiesPersoon(personen, { naam })
    const p = id ? personen.find((x) => x.id === id) : null
    const w = p ? { naam: p.naam, userId: p.user_id, persoonId: p.id } : { naam, userId: null, persoonId: null }
    wieCache.set(naam.toLowerCase(), w)
    return w
  }

  let volgorde = Number((laatste as { volgorde: number }[] | null)?.[0]?.volgorde ?? 0)
  const rijen: Record<string, unknown>[] = []
  const notities: Record<string, unknown>[] = []
  const taken: { rij: Record<string, unknown>; datum: string; notitie: string | null; wie: { naam: string; persoonId: string | null } }[] = []
  const uitkomsten: Record<BelUitkomst, number> = { niet_opgenomen: 0, geen_interesse: 0, terugbellen: 0, afspraak: 0 }
  let overgeslagen = 0
  let aanKaart = 0
  for (const l of leads) {
    const s = sleutelsVan(l)
    if (zonderDubbels && idx.zoek(s).length) { overgeslagen++; continue }
    idx.voeg(`nieuw-${rijen.length}`, s)
    const id = l.sleutel ? vastId(`${lijst.id}|${l.sleutel}`) : randomUUID()
    const rij: Record<string, unknown> = {
      id, lijst_id: lijst.id, naam: l.naam, contactpersoon: l.contactpersoon, functie: l.functie, telefoon: l.telefoon, email: l.email,
      website: l.website, adres: l.adres, gemeente: l.gemeente, sector: l.sector, btw_nummer: l.btw_nummer, notitie: l.notitie, extra: l.extra,
      bedrijf: lijst.bedrijf, volgorde: ++volgorde, created_by: ik.naam, ...sleutelKolommen(s),
      // Elke rij dezelfde kolommen met een waarde: bij een bestand met en zonder status zet de
      // databank een ontbrekende kolom anders op null (en gebeld_aantal mag niet leeg zijn).
      gebeld_aantal: 0, geen_dubbel: l.geen_dubbel?.length ? l.geen_dubbel : [],
    }
    if (l.uitkomst) {
      const u = l.uitkomst
      const w = wieVan(l.door)
      const op = tijdVan(l.gebeld_op)
      uitkomsten[u]++
      Object.assign(rij, { gebeld_aantal: 1, laatst_gebeld_op: op, laatst_gebeld_door: w.naam })
      if (u === 'geen_interesse') Object.assign(rij, { geen_interesse_op: op, geen_interesse_door: w.naam })
      if (u === 'terugbellen') {
        const datum = l.terugbellen_op ?? vandaag
        Object.assign(rij, { opvolgen_op: datum, opvolgen_notitie: l.notitie, opvolgen_door: w.naam, opvolgen_door_id: w.userId })
        // Een account waarvan de persoon in de agenda niet te lezen was: die taak zet het vangnet, anders staat ze bij niemand.
        if (datum >= vandaag && (w.persoonId || !w.userId)) taken.push({ rij, datum, notitie: l.notitie, wie: { naam: w.naam, persoonId: w.persoonId } })
      }
      if (u === 'afspraak') {
        const kaart = oIdx.zoek(s)[0]?.item ?? null
        const klant = kIdx.zoek(s).find((x) => x.reden === 'btw' || x.reden === 'web' || x.reden === 'mail')?.item ?? null
        Object.assign(rij, { afspraak_op: op, afspraak_door: w.naam, afspraak_door_id: w.userId, ...(kaart ? { opdracht_id: kaart.id } : {}), ...(klant ? { client_id: klant.id } : {}) })
        if (kaart) aanKaart++
      }
      // Wat uit een bestand komt, is geen belletje in de app: een gewone notitie zonder uitkomst,
      // dus het telt nergens mee in de statistieken (die beginnen bij het eerste belletje in de app).
      notities.push({
        id: l.sleutel ? vastId(`${id}|notitie`) : randomUUID(), abm_id: id, soort: 'notitie', uitkomst: null, door: w.naam, door_id: w.userId, created_at: op,
        tekst: `Uit de import${l.status ? `: ${l.status}` : ''}`,
      })
    }
    rijen.push(rij)
  }
  // Bleef een vorige poging halverwege steken, dan staan er al rijen: die blijven zoals ze zijn, enkel wat ontbreekt komt erbij.
  const enkelNieuw = { onConflict: 'id', ignoreDuplicates: true }
  for (let i = 0; i < rijen.length; i += 500) {
    const { error } = await admin.from('abm_bedrijven').upsert(rijen.slice(i, i + 500), enkelNieuw)
    if (error) throw new Error(error.message)
  }
  for (let i = 0; i < notities.length; i += 500) {
    const { error } = await admin.from('abm_notities').upsert(notities.slice(i, i + 500), enkelNieuw)
    if (error) throw new Error(error.message)
  }
  // Terugbellen vandaag of later: zoals in de app een taak in de agenda van wie belde (na het antwoord).
  // Zelfde sleutel als het vangnet (zorgVoorTerugbelTaken): was dat er eerst, dan komt er geen tweede.
  if (taken.length) {
    const werk = (async () => {
      for (const t of taken) {
        await maakTerugbelTaak(admin, { ...(t.rij as unknown as BelLead), lijst }, { datum: t.datum, uur: null, notitie: t.notitie, notitieId: `sync-${t.datum}` }, t.wie).catch(() => undefined)
      }
    })()
    if (achtergrond) achtergrond(werk); else await werk
  }
  return { toegevoegd: rijen.length, overgeslagen, uitkomsten, terugbelTaken: taken.length, aanKaart }
}

// ── Acties op een lead ──────────────────────────────────────────────────────

async function noteer(admin: Admin, leadId: string, ik: Ik, v: { uitkomst?: string | null; tekst?: string | null; soort?: 'gesprek' | 'notitie'; vorige?: Terugbellen | null }): Promise<string | null> {
  const rij = { abm_id: leadId, soort: v.soort ?? (v.uitkomst ? 'gesprek' : 'notitie'), uitkomst: v.uitkomst ?? null, tekst: v.tekst?.trim() || null, door: ik.naam, door_id: ik.userId }
  const bewaar = (extra: object) => admin.from('abm_notities').insert({ ...rij, ...extra }).select('id').single()
  let { data, error } = await bewaar(v.vorige ? { vorige: v.vorige } : {})
  if (error && v.vorige && /vorige/.test(error.message)) ({ data, error } = await bewaar({})) // vóór de migratie
  if (error) throw new Error(error.message)
  return (data as { id: string } | null)?.id ?? null
}

/** Wat er over terugbellen op een lead staat. */
const GEEN_TERUGBELLEN = { opvolgen_op: null, opvolgen_uur: null, opvolgen_notitie: null, opvolgen_door: null, opvolgen_door_id: null, terugbel_taak_id: null }
type Terugbellen = { [K in keyof typeof GEEN_TERUGBELLEN]: string | null }

const gebeldVelden = (lead: Pick<BelLead, 'gebeld_aantal'>, ik: Ik) => ({ gebeld_aantal: Number(lead.gebeld_aantal ?? 0) + 1, laatst_gebeld_op: nu(), laatst_gebeld_door: ik.naam })

/** Afvinken in de agenda. Altijd vóór we iets op de lead bewaren: daarna weet niemand nog welke taak het was. */
async function sluitTerugbelTaak(admin: Admin, lead: Pick<BelLead, 'terugbel_taak_id'>, ik: Ik): Promise<void> {
  if (!lead.terugbel_taak_id) return
  await sluitAppTaak(admin as never, lead.terugbel_taak_id, ik.naam)
}

/** Terug open in de agenda, enkel als ze sinds dat moment afgevinkt werd: wie ze eerder zelf afvinkte, was klaar. */
async function heropenTerugbelTaak(admin: Admin, taakId: string | null | undefined, sinds: string | null): Promise<void> {
  if (!taakId || !sinds) return
  const taak = rijOfFout(await admin.from('ag_items').select('afgerond_op').eq('id', taakId).maybeSingle()) as { afgerond_op: string | null } | null
  // Afvinken gaat altijd vlak vóór het bewaren van de lead.
  if (taak?.afgerond_op && Date.parse(taak.afgerond_op) >= Date.parse(sinds) - 60_000) await heropenAppTaak(admin as never, taakId)
}

async function update(admin: Admin, id: string, velden: Record<string, unknown>): Promise<void> {
  const { error } = await admin.from('abm_bedrijven').update({ ...velden, updated_at: nu() }).eq('id', id)
  if (error) throw new Error(error.message)
}

/** Een belletje bewaren: de notitie en de lead. Lukt de lead niet, dan gaat de notitie weer weg: anders telt een tweede klik het dubbel. */
async function belletje(admin: Admin, lead: BelLead, ik: Ik, v: { uitkomst: BelUitkomst; tekst?: string | null; vorige?: Terugbellen | null }, velden: Record<string, unknown> = {}): Promise<string | null> {
  const notitieId = await noteer(admin, lead.id, ik, v)
  try {
    await update(admin, lead.id, { ...gebeldVelden(lead, ik), ...velden })
  } catch (e) {
    if (notitieId) await admin.from('abm_notities').delete().eq('id', notitieId)
    throw e
  }
  return notitieId
}

/** Niet opgenomen: de lead blijft in de lijst; het belletje telt. */
export async function nietOpgenomen(admin: Admin, lead: BelLead, ik: Ik): Promise<{ notitieId: string | null }> {
  return { notitieId: await belletje(admin, lead, ik, { uitkomst: 'niet_opgenomen' }) }
}

/** Geen interesse: naar de prullenmand, met een reden als je die geeft. Een open terugbeltaak wordt afgevinkt. Moest je hem terugbellen, dan onthoudt de notitie dat voor Ongedaan maken. */
export async function geenInteresse(admin: Admin, lead: BelLead, reden: string | null, ik: Ik): Promise<{ notitieId: string | null }> {
  await sluitTerugbelTaak(admin, lead, ik)
  const vorige = lead.opvolgen_op ? Object.fromEntries(Object.keys(GEEN_TERUGBELLEN).map((k) => [k, lead[k as keyof Terugbellen] ?? null])) as Terugbellen : null
  const notitieId = await belletje(admin, lead, ik, { uitkomst: 'geen_interesse', tekst: reden, vorige }, {
    geen_interesse_op: nu(), geen_interesse_door: ik.naam, geen_interesse_reden: reden, ...GEEN_TERUGBELLEN,
  })
  return { notitieId }
}

/** Uit de prullenmand terug in de lijst. */
export async function terugInLijst(admin: Admin, lead: BelLead, ik: Ik): Promise<void> {
  await update(admin, lead.id, { geen_interesse_op: null, geen_interesse_door: null, geen_interesse_reden: null })
  await noteer(admin, lead.id, ik, { tekst: 'Uit de prullenmand teruggezet.' })
}

function contactRegels(lead: BelLead, lijst: BelLijst | null): string[] {
  const tel = telefoonNummers(lead.telefoon).map((x) => x.weergave).join(' / ') || lead.telefoon
  return [
    `Bedrijf: ${lead.naam}`,
    lead.contactpersoon ? `Contact: ${lead.contactpersoon}${lead.functie ? ` (${lead.functie})` : ''}` : null,
    tel ? `Telefoon: ${tel}` : null,
    lead.email ? `E-mail: ${lead.email}` : null,
    lead.website ? `Website: ${lead.website}` : null,
    lead.adres || lead.gemeente ? `Adres: ${[lead.adres, lead.gemeente].filter(Boolean).join(', ')}` : null,
    lead.sector ? `Sector: ${lead.sector}` : null,
    lijst ? `Uit de bellijst: ${lijst.naam}` : null,
  ].filter((r): r is string => !!r)
}

/**
 * Later terugbellen: datum (en uur als je het weet) en waarom. De persoon die
 * belde krijgt een taak in de agenda ("Jan Peeters terugbellen") met de notitie
 * en de gegevens; een vorige open terugbeltaak van deze lead wordt afgevinkt.
 */
export async function terugbellen(admin: Admin, lead: BelLead & { lijst: BelLijst | null }, v: { datum: string; uur: string | null; notitie: string | null }, ik: Ik): Promise<{ taakId: string | null; taakFout: string | null }> {
  await sluitTerugbelTaak(admin, lead, ik)
  const notitieId = await belletje(admin, lead, ik, { uitkomst: 'terugbellen', tekst: v.notitie }, {
    opvolgen_op: v.datum, opvolgen_uur: v.uur, opvolgen_notitie: v.notitie, opvolgen_door: ik.naam, opvolgen_door_id: ik.userId, terugbel_taak_id: null,
  })
  // Niet gelezen wie je bent in de agenda: dan geen taak die bij niemand staat. Het vangnet (zorgVoorTerugbelTaken) zet ze bij jou.
  if (!ik.persoonId) return { taakId: null, taakFout: 'je agenda kon niet gelezen worden. De taak komt er binnen het kwartier vanzelf bij.' }
  return maakTerugbelTaak(admin, lead, { ...v, notitieId }, { naam: ik.naam, persoonId: ik.persoonId })
}

/** De taak "… terugbellen" in de agenda van wie belde, met de notitie en de gegevens. */
async function maakTerugbelTaak(
  admin: Admin, lead: BelLead & { lijst: BelLijst | null },
  v: { datum: string; uur: string | null; notitie: string | null; notitieId: string | null },
  wie: { naam: string; persoonId: string | null },
): Promise<{ taakId: string | null; taakFout: string | null }> {
  const titel = lead.contactpersoon ? `${lead.contactpersoon} terugbellen (${lead.naam})` : `${lead.naam} terugbellen`
  const link = `${APP_URL}/admin/bellijsten?lijst=${lead.lijst_id ?? ''}&lead=${lead.id}`
  const beschrijving = [v.notitie ? `Waarom: ${v.notitie}` : null, contactRegels(lead, lead.lijst).join('\n'), `Openen in de bellijst: ${link}`].filter(Boolean).join('\n\n')
  const bedrijf = isBelBedrijf(lead.bedrijf) ? lead.bedrijf : lead.lijst?.bedrijf ?? null
  try {
    const start = v.uur ? zoneNaarIso(v.datum, v.uur) : null
    const taakId = await maakAppTaak(admin as never, {
      bron_ref: `bellijst:${lead.id}:${v.notitieId ?? Date.now()}`, titel, beschrijving,
      deadline: v.datum, deadline_uur: v.uur ?? '17:00',
      start_op: start, eind_op: start ? new Date(Date.parse(start) + 15 * 60_000).toISOString() : null,
      lijst: (isBelBedrijf(bedrijf) ? bedrijf : 'algemeen') as LijstSoort, toegewezen: wie.persoonId ? [wie.persoonId] : [], gemaakt_door: wie.naam,
      velden: { bellijst: { lead_id: lead.id, lijst_id: lead.lijst_id } },
    })
    // De taak staat er. Kan de lead ze niet onthouden, dan legt het vangnet (zorgVoorTerugbelTaken) de koppeling.
    await update(admin, lead.id, { terugbel_taak_id: taakId }).catch(() => undefined)
    return { taakId, taakFout: null }
  } catch (e) {
    return { taakId: null, taakFout: e instanceof Error ? e.message : 'onbekende fout' }
  }
}

const LOPEND = new Set(['potentieel', 'offerte', 'geaccepteerd', 'contract'])

/**
 * Na het inplannen van de afspraak (Meeting Inplanner): de lead staat op
 * Afspraak, de meeting hangt aan een kaart in de Pipeline van het gekozen
 * bedrijf (een lopende kaart van dit bedrijf bij NextGenMedia of
 * NextGenSolutions, anders een nieuwe in Afspraak). Twee keer = één keer.
 */
export async function naAfspraak(admin: Admin, leadId: string, meetingId: string, ik: Ik, vast: string | null = null, gekozen: BelBedrijf | null = null, metKaart = true): Promise<{ opdrachtId: string | null; nieuweKaart: boolean; al: boolean }> {
  const lead = await laadLead(admin, leadId, vast)
  const bedrijf: BelBedrijf | null = gekozen ?? (isBelBedrijf(lead.bedrijf) ? lead.bedrijf : null) ?? (isBelBedrijf(lead.lijst?.bedrijf) ? lead.lijst!.bedrijf : null)
  // De lead staat pas op deze meeting na de laatste stap hieronder: dan is alles al gebeurd.
  if (lead.meeting_id === meetingId) { await bevestigAanvragen(admin, lead.id, meetingId, ik); return { opdrachtId: lead.opdracht_id, nieuweKaart: false, al: true } }
  const { data: m, error: mFout } = await admin.from('klant_meetings').select('id, titel, starts_at, project_id, client_id, bedrijf, created_by, created_by_email, organisator_email, deelnemers, klant_ontvangers').eq('id', meetingId).maybeSingle()
  nietTeLezen(mFout)
  const meeting = m as { id: string; titel: string; starts_at: string; project_id: string | null; client_id: string | null } & Parameters<typeof magMeetingZien>[1] | null
  if (!meeting) throw new BelFout('De meeting werd niet gevonden.', 404)
  // Wie aan één bedrijf vastzit: geen meeting of kaart van het andere bedrijf.
  if (vast && !((await magMeetingZien({ id: ik.userId, email: ik.email }, meeting)) && (!meeting.project_id || await magKaartZien(ik.userId, meeting.project_id)))) throw new BelFout('De meeting werd niet gevonden.', 404)

  const wanneer = new Date(meeting.starts_at).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const auteur = { id: ik.userId, email: ik.email, naam: ik.naam }
  const vroeger = [lead.notitie ? `Notitie uit de lijst: ${lead.notitie}` : null, lead.opvolgen_notitie ? `Terugbellen: ${lead.opvolgen_notitie}` : null].filter(Boolean).join('\n')
  const { opdrachtId, nieuweKaart, klantId } = await kaartVoorAfspraak(admin, lead, bedrijf, ik, {
    metKaart, kaartId: meeting.project_id, klantId: meeting.client_id,
    regel: `Afspraak gezet door ${ik.naam} vanuit de bellijst${lead.lijst ? ` "${lead.lijst.naam}"` : ''}.${vroeger ? `\n${vroeger}` : ''}`,
  })
  if (opdrachtId && !meeting.project_id) {
    const { error } = await admin.from('klant_meetings').update({ project_id: opdrachtId }).eq('id', meeting.id).is('project_id', null)
    if (error) throw new Error(error.message)
    await voegNotitieToe(admin as never, opdrachtId, `Meeting ingepland: ${meeting.titel}, ${wanneer}`, 'systeem', auteur)
  }
  // De meeting staat al vast: een terugbeltaak die niet afgevinkt raakt, houdt de rest niet tegen.
  await sluitTerugbelTaak(admin, lead, ik).catch(() => undefined)
  await belletje(admin, lead, ik, { uitkomst: 'afspraak', tekst: `${meeting.titel}, ${wanneer}` }, {
    afspraak_op: nu(), afspraak_door: ik.naam, afspraak_door_id: ik.userId, meeting_id: meeting.id, opdracht_id: opdrachtId ?? lead.opdracht_id,
    ...(bedrijf ? { bedrijf } : {}),
    client_id: klantId ?? lead.client_id, opvolgen_op: null, opvolgen_uur: null, opvolgen_notitie: null, opvolgen_door: null, opvolgen_door_id: null, terugbel_taak_id: null,
  })
  await bevestigAanvragen(admin, lead.id, meeting.id, ik)
  return { opdrachtId, nieuweKaart, al: false }
}

/**
 * De kaart in de Pipeline voor een afspraak uit de bellijst: de klant (wat de lead of de meeting al had,
 * anders een klant met hetzelfde btw-nummer, dezelfde website of e-mail) en de kaart (wat de meeting al had,
 * anders een lopende kaart van dit bedrijf, anders een nieuwe in Afspraak). Een kaart van Media krijgt nooit
 * een afspraak voor Solutions en omgekeerd. Op de kaart komt de regel die de afspraak uitlegt.
 */
async function kaartVoorAfspraak(
  admin: Admin, lead: BelLead & { lijst: BelLijst | null }, bedrijf: BelBedrijf | null, ik: Ik,
  v: { metKaart: boolean; kaartId: string | null; klantId: string | null; regel: string },
): Promise<{ opdrachtId: string | null; nieuweKaart: boolean; klantId: string | null }> {
  const s = sleutelsVan(lead)
  kaartCache = null // vers lezen: de kaart van een eerste poging die halverwege stopte, telt mee
  const [klanten, kaarten] = await Promise.all([klantRefs(admin), kaartRefs(admin)])
  const kIdx = new SleutelIndex<Ref>(); for (const k of klanten) kIdx.voeg(k, k.s)
  const gevonden = lead.client_id ?? v.klantId ?? kIdx.zoek(s).find((x) => x.reden === 'btw' || x.reden === 'web' || x.reden === 'mail')?.item.id ?? null
  // Een klant die wie belt niet mag koppelen (enkel van het andere bedrijf), komt niet op de kaart: dan de naam van de lead.
  const klantId = gevonden && (await magKlantKoppelen(ik.userId, gevonden)) ? gevonden : null
  let opdrachtId: string | null = v.metKaart ? v.kaartId ?? null : null
  if (!opdrachtId && v.metKaart) {
    const oIdx = new SleutelIndex<Ref>()
    for (const k of kaarten) if (LOPEND.has(kolomVan(k.status)) && (!bedrijf || k.bedrijf === bedrijf)) oIdx.voeg(k, k.s)
    opdrachtId = oIdx.zoek(s)[0]?.item.id ?? null
  }
  const auteur = { id: ik.userId, email: ik.email, naam: ik.naam }
  let nieuweKaart = false
  if (!opdrachtId && v.metKaart) {
    const inst = await leesInstellingen().catch(() => null)
    const domeinEigenaar = inst && bedrijf ? eigenaarVanDomein(inst.werking, bedrijf === 'nextgensolutions' ? 'solutions' : 'media') : null
    const verantwoordelijke = projectVerantwoordelijke(ik.naam) ?? projectVerantwoordelijke(domeinEigenaar) ?? 'Gezamenlijke lead'
    const rij: Record<string, unknown> = {
      client_id: klantId, klant_vrij: klantId ? null : lead.naam, titel: 'Kennismaking',
      omschrijving: contactRegels(lead, lead.lijst).join('\n'),
      status: 'open', status_bron: 'handmatig', status_gewijzigd_op: nu(), bron: 'outbound',
      merk: bedrijf, bedrijf, datum: brusselDag(), verantwoordelijke, aangemaakt_door_email: ik.email,
    }
    let ins = await admin.from('opdrachten').insert(rij).select('id').single()
    for (let i = 0; i < 4 && ins.error; i++) {
      const kol = ins.error.message.match(/Could not find the '([^']+)' column/)?.[1]
      if (!kol || !(kol in rij)) break
      delete rij[kol]
      ins = await admin.from('opdrachten').insert(rij).select('id').single()
    }
    if (ins.error || !ins.data) throw new Error(ins.error?.message ?? 'De kaart in de Pipeline lukte niet.')
    opdrachtId = String((ins.data as { id: string }).id)
    nieuweKaart = true
    kaartCache = null
  }
  if (opdrachtId) await voegNotitieToe(admin as never, opdrachtId, v.regel, 'systeem', auteur)
  return { opdrachtId, nieuweKaart, klantId }
}

/**
 * Afspraak ingepland via een andere weg (later teruggebeld, WhatsApp, zelf in de agenda gezet):
 * de lead staat op Afspraak en telt als afspraak gezet in de statistieken, met wat je erbij schrijft.
 * Zelfde bedrijfskeuze en kaart in de Pipeline als een afspraak via de agenda, maar zonder meeting.
 * Een open terugbeltaak wordt afgevinkt. Stond de lead al op Afspraak, dan gebeurt er niets (twee keer = één keer).
 */
export async function afspraakAndereWeg(admin: Admin, leadId: string, ik: Ik, vast: string | null, gekozen: BelBedrijf, metKaart: boolean, uitleg: string | null): Promise<{ opdrachtId: string | null; nieuweKaart: boolean; al: boolean }> {
  const lead = await laadLead(admin, leadId, vast)
  // De claim van hieronder zonder wie: er loopt net een poging, of een vorige bleef steken. Na een minuut neemt een nieuwe hem over.
  const claim = lead.afspraak_op && !lead.afspraak_door && !lead.meeting_id ? lead.afspraak_op : null
  if (claim && Date.now() - Date.parse(claim) < 60_000) throw new BelFout('Een vorige poging is nog bezig of bleef steken. Probeer het over een minuut opnieuw.', 409)
  if (!claim && (lead.afspraak_op || lead.meeting_id)) return { opdrachtId: lead.opdracht_id, nieuweKaart: false, al: true }
  if (lead.geen_interesse_op) throw new BelFout('Deze lead staat in de prullenmand. Zet hem eerst terug in de lijst.', 409)
  if (lead.gearchiveerd_op) throw new BelFout('Deze lead is gearchiveerd. Zet hem eerst terug in de lijst.', 409)
  // Eerst de lead claimen: twee klikken tegelijk geven zo één kaart en één belletje.
  const op = nu()
  const vrij = admin.from('abm_bedrijven').update({ afspraak_op: op, updated_at: op }).eq('id', lead.id).is('meeting_id', null)
  const { data: mijn, error } = await (claim ? vrij.eq('afspraak_op', claim).is('afspraak_door', null) : vrij.is('afspraak_op', null)).select('id')
  if (error) throw new Error(error.message)
  if (!mijn?.length) return { opdrachtId: (await laadLead(admin, leadId, vast)).opdracht_id, nieuweKaart: false, al: true }
  try {
    const tekst = `Ingepland via een andere weg${uitleg ? `: ${uitleg}` : ''}`
    const { opdrachtId, nieuweKaart, klantId } = await kaartVoorAfspraak(admin, lead, gekozen, ik, {
      metKaart, kaartId: null, klantId: null,
      regel: `Afspraak gezet door ${ik.naam} via een andere weg (bellijst${lead.lijst ? ` "${lead.lijst.naam}"` : ''}).${uitleg ? `\n${uitleg}` : ''}`,
    })
    await sluitTerugbelTaak(admin, lead, ik)
    await belletje(admin, lead, ik, { uitkomst: 'afspraak', tekst }, {
      afspraak_op: op, afspraak_door: ik.naam, afspraak_door_id: ik.userId, opdracht_id: opdrachtId ?? lead.opdracht_id,
      bedrijf: gekozen, client_id: klantId ?? lead.client_id, opvolgen_op: null, opvolgen_uur: null, opvolgen_notitie: null, opvolgen_door: null, opvolgen_door_id: null, terugbel_taak_id: null,
    })
    return { opdrachtId, nieuweKaart, al: false }
  } catch (e) {
    // Niet gelukt: de lead staat weer zoals ervoor, zodat je het opnieuw kan proberen.
    const { error: blijft } = await admin.from('abm_bedrijven').update({ afspraak_op: null }).eq('id', lead.id).eq('afspraak_op', op)
    if (blijft) throw new BelFout('Dat lukte maar half: de lead staat op Afspraak, de rest is niet bewaard. Probeer het over een minuut opnieuw.', 503)
    throw e
  }
}

/**
 * Een aangevraagde afspraak (via de mail uit de bellijst) is bevestigd zodra de lead een meeting
 * heeft: hoe die ook ingepland werd. Altijd de laatste stap: de afspraak zelf staat er dan al. Lukt het
 * ook een tweede keer niet, dan zeggen we dat de aanvraag nog open staat.
 */
async function bevestigAanvragen(admin: Admin, leadId: string, meetingId: string, ik: Ik): Promise<void> {
  const zet = () => admin.from('bel_afspraak_aanvragen').update({ status: 'bevestigd', meeting_id: meetingId, beslist_door: ik.naam, beslist_op: nu(), updated_at: nu() })
    .eq('lead_id', leadId).eq('status', 'aangevraagd')
  let { error } = await zet()
  if (error) ({ error } = await zet())
  if (error && !/does not exist|could not find/i.test(error.message)) {
    throw new BelFout('de aangevraagde afspraak staat nog open in Bellijsten. Bevestig ze niet nog eens: de afspraak staat al vast', 503)
  }
}

export async function notitie(admin: Admin, lead: BelLead, tekst: string, ik: Ik): Promise<void> {
  await noteer(admin, lead.id, ik, { tekst, soort: 'notitie' })
}

/** De gegevens van een lead aanpassen (bv. de juiste naam of het juiste nummer na het gesprek). */
export async function wijzigLead(admin: Admin, lead: BelLead, v: NieuweLead): Promise<void> {
  await update(admin, lead.id, {
    naam: v.naam, contactpersoon: v.contactpersoon, functie: v.functie, telefoon: v.telefoon, email: v.email, website: v.website,
    adres: v.adres, gemeente: v.gemeente, sector: v.sector, btw_nummer: v.btw_nummer, ...sleutelKolommen(sleutelsVan(v)),
  })
}

/**
 * Archiveren (of terug uit het archief): de lead staat enkel nog bij Archief,
 * blijft bestaan (geschiedenis, statistieken) en telt als duplicaat. Een open
 * terugbeltaak in de agenda blijft staan. Enkel leads uit lijsten die je ziet.
 */
export async function archiveer(admin: Admin, ids: string[], ik: Ik, terug: boolean, vast: string | null): Promise<{ aantal: number }> {
  const uniek = [...new Set(ids)]
  if (!uniek.length) return { aantal: 0 }
  // Per blok: honderden ids in één vraag maken de URL te lang, en dan lukt er niets.
  const rijen: { id: string; lijst_id: string | null }[] = []
  for (const blok of inBlokken(uniek)) {
    const { data, error } = await admin.from('abm_bedrijven').select('id, lijst_id').in('id', blok).is('verwijderd_op', null)
    if (error) throw new Error(error.message)
    rijen.push(...((data ?? []) as typeof rijen))
  }
  if (rijen.some((r) => !r.lijst_id)) throw new BelFout('Enkel leads uit een bellijst.', 400)
  // Elke lijst nakijken: wie aan één bedrijf vastzit, enkel lijsten van dat bedrijf.
  for (const lijstId of new Set(rijen.map((r) => r.lijst_id as string))) await laadLijstRij(admin, lijstId, vast)
  const velden = terug ? { gearchiveerd_op: null, gearchiveerd_door: null } : { gearchiveerd_op: nu(), gearchiveerd_door: ik.naam }
  for (const blok of inBlokken(rijen.map((r) => r.id))) {
    let q = admin.from('abm_bedrijven').update({ ...velden, updated_at: nu() }).in('id', blok)
    q = terug ? q.not('gearchiveerd_op', 'is', null) : q.is('gearchiveerd_op', null)
    const { error: e2 } = await q
    if (e2) throw new Error(e2.message)
  }
  return { aantal: rijen.length }
}

/** Uit de lijst halen (bv. een dubbel). Blijft bewaard; terugzetten kan. */
export async function weghalen(admin: Admin, lead: BelLead, terug: boolean): Promise<void> {
  await update(admin, lead.id, { verwijderd_op: terug ? null : nu(), verwijderd_reden: null })
}

/**
 * Mogelijke dubbel nagekeken: geen duplicaat. De ref komt bij de lead (het
 * driehoekje verdwijnt) en, bij een andere lead, ook omgekeerd.
 */
export async function geenDubbel(admin: Admin, lead: BelLead, refs: string[]): Promise<void> {
  const nieuw = [...new Set([...(lead.geen_dubbel ?? []), ...refs])].slice(-200)
  await update(admin, lead.id, { geen_dubbel: nieuw })
  const andere = refs.filter((r) => r.startsWith('lead:')).map((r) => r.slice(5)).filter((id) => id !== lead.id)
  if (!andere.length) return
  const { data } = await admin.from('abm_bedrijven').select('id, geen_dubbel').in('id', andere)
  await Promise.all(((data ?? []) as { id: string; geen_dubbel: string[] | null }[]).map((o) => {
    const lijst = [...new Set([...(o.geen_dubbel ?? []), `lead:${lead.id}`])].slice(-200)
    return admin.from('abm_bedrijven').update({ geen_dubbel: lijst }).eq('id', o.id)
  }))
}

/** Wel een duplicaat: de lead gaat uit de lijst (blijft bewaard, terugzetten kan). */
export async function welDubbel(admin: Admin, lead: BelLead, ik: Ik): Promise<void> {
  await sluitTerugbelTaak(admin, lead, ik)
  await update(admin, lead.id, { verwijderd_op: nu(), verwijderd_reden: 'dubbel' })
}

/** Een weggehaalde lead terug in de lijst. Moet je hem nog terugbellen, dan staat ook die taak weer open. */
export async function herstel(admin: Admin, lead: Pick<BelLead, 'id' | 'opvolgen_op' | 'terugbel_taak_id'> & { verwijderd_op: string | null }): Promise<void> {
  if (lead.opvolgen_op) await heropenTerugbelTaak(admin, lead.terugbel_taak_id, lead.verwijderd_op)
  await update(admin, lead.id, { verwijderd_op: null })
}

// ── Belklok: hoe lang iemand belt ───────────────────────────────────────────

export type KlokStand = { id: string; start_op: string; lijst_id: string | null } | null

export async function klokStand(admin: Admin, userId: string): Promise<KlokStand> {
  // Niet te lezen = een fout, niet "je klok loopt niet": anders lopen de uren door terwijl je denkt dat je gestopt bent.
  return (rijOfFout(await admin.from('bel_klok').select('id, start_op, lijst_id').eq('user_id', userId).is('eind_op', null).maybeSingle()) as KlokStand) ?? null
}

/** Start bellen. Loopt de klok al, dan blijft die lopen (twee keer start = één keer). */
export async function klokStart(admin: Admin, ik: Ik, lijstId: string | null): Promise<NonNullable<KlokStand>> {
  const al = await klokStand(admin, ik.userId)
  if (al) return al
  const { data, error } = await admin.from('bel_klok').insert({ user_id: ik.userId, naam: ik.naam, lijst_id: lijstId }).select('id, start_op, lijst_id').single()
  if (error) {
    const nogEens = await klokStand(admin, ik.userId)
    if (nogEens) return nogEens
    throw new Error(error.message)
  }
  return data as NonNullable<KlokStand>
}

/** Stop bellen. `seconden` = hoe lang er echt gebeld werd (als de klok te lang liep). */
export async function klokStop(admin: Admin, ik: Ik, seconden: number | null): Promise<{ seconden: number }> {
  const loopt = await klokStand(admin, ik.userId)
  if (!loopt) throw new BelFout('Je klok loopt niet.', 409)
  const echt = Math.max(0, Math.round((Date.now() - Date.parse(loopt.start_op)) / 1000))
  const duur = seconden !== null ? Math.min(echt, Math.max(0, Math.round(seconden))) : echt
  const { error } = await admin.from('bel_klok').update({ eind_op: nu(), seconden: duur }).eq('id', loopt.id).is('eind_op', null)
  if (error) throw new Error(error.message)
  return { seconden: duur }
}

/**
 * Ongedaan maken van het laatste belletje (niet opgenomen of geen interesse),
 * enkel je eigen en hoogstens 15 minuten oud.
 */
export async function ongedaan(admin: Admin, lead: BelLead, notitieId: string, ik: Ik): Promise<void> {
  const n = rijOfFout(await admin.from('abm_notities').select('*').eq('id', notitieId).maybeSingle()) as { id: string; abm_id: string; uitkomst: string | null; door_id: string | null; created_at: string; vorige?: Terugbellen | null } | null
  if (!n || n.abm_id !== lead.id || n.door_id !== ik.userId || Date.now() - Date.parse(n.created_at) > 15 * 60_000) throw new BelFout('Dit kan niet meer ongedaan gemaakt worden.', 409)
  if (n.uitkomst !== 'niet_opgenomen' && n.uitkomst !== 'geen_interesse') throw new BelFout('Dit kan niet ongedaan gemaakt worden.', 409)
  const velden: Record<string, unknown> = { gebeld_aantal: Math.max(0, Number(lead.gebeld_aantal ?? 0) - 1) }
  if (n.uitkomst === 'geen_interesse') {
    // Uit de prullenmand. Moest je hem terugbellen, dan staat dat er weer, met de taak die we toen afvinkten open in de agenda.
    Object.assign(velden, { geen_interesse_op: null, geen_interesse_door: null, geen_interesse_reden: null, ...n.vorige })
    await heropenTerugbelTaak(admin, n.vorige?.terugbel_taak_id, n.created_at)
  }
  const { error } = await admin.from('abm_notities').delete().eq('id', n.id)
  if (error) throw new Error(error.message)
  // Lukt de lead niet, dan komt het belletje terug: nog een klik maakt het af.
  try { await update(admin, lead.id, velden) } catch (e) { await admin.from('abm_notities').insert(n); throw e }
}

// ── Statistieken ────────────────────────────────────────────────────────────

export type StatsAntwoord = Stats & {
  personen: { sleutel: string; naam: string }[]
  jaren: number[]; jaar: number; maand: number; van: string; tot: string; start: string
  maanden: { waarde: number; label: string }[]; periode: string
  geclosed: GeclosedKlant[]
  /** Klantwaarde per persoon (afspraken die klant werden), enkel met recht op de financiën. */
  waardePerPersoon: Record<string, number> | null
  waardeTotaal: number | null
  uitkomstLabel: Record<string, string>
  /** Ranglijsten over iedereen (ook met een filter op één persoon). */
  ranglijst: Ranglijst[]
  /** Omzet per collega uit getekende contracten; enkel met recht op de financiën. */
  omzet: { perCollega: OmzetCollega[]; rijen: OmzetRij[]; totaal: number } | null
  /** Wat achter de tegels zit (afspraken, geen hit, terugbellen); enkel met `detail`. */
  detail?: StatDetail
}

type KlokRij = { user_id: string; naam: string; lijst_id: string | null; start_op: string; eind_op: string | null; seconden: number | null }

/** Klantwaarde over de hele looptijd van deze klanten (zelfde bronnen als Facturen). */
async function lifetimeVan(admin: Admin, klanten: string[]): Promise<Map<string, Ltv>> {
  if (!klanten.length) return new Map()
  type Factuur = LtvFactuur & { id: string; contract_id: string | null; voorstel_sleutel: string | null }
  const alleFacturen: Factuur[] = [], ruweReeksen: (LtvReeks & { contract_id: string | null })[] = []
  for (let i = 0; i < klanten.length; i += 150) {
    const stuk = klanten.slice(i, i + 150)
    const [f, r] = await Promise.all([
      alle<Factuur>((a, b) => admin.from('invoices').select('id, client_id, amount_excl, status, kind, contract_id, voorstel_sleutel').in('client_id', stuk).order('id').range(a, b)),
      alle<LtvReeks & { contract_id: string | null }>((a, b) => admin.from('recurring_invoices').select('id, client_id, start_month, end_month, amount_excl, active, deleted_at, contract_id').in('client_id', stuk).order('id').range(a, b)),
    ])
    alleFacturen.push(...f)
    ruweReeksen.push(...r)
  }
  const maanden: LtvMaand[] = []
  for (let i = 0; i < ruweReeksen.length; i += 150) {
    const stuk = ruweReeksen.slice(i, i + 150).map((x) => x.id)
    maanden.push(...await alle<LtvMaand>((a, b) => admin.from('recurring_invoice_months').select('recurring_id, month, status, amount_excl, invoice_id, verwijderd_op').in('recurring_id', stuk).order('id').range(a, b)))
  }
  // Wat nog open staat voor een contract zonder handtekening, telt nog niet (zoals in Facturen).
  const isOpen = (f: Factuur) => f.status === 'te_versturen'
  const metContract = metReeksContract(alleFacturen, ruweReeksen, maanden)
  const [open, lopend] = await Promise.all([zonderWachtend(admin, metContract.filter(isOpen)), zonderWachtend(admin, ruweReeksen)])
  const facturen = [...metContract.filter((f) => !isOpen(f)), ...open], loopt = new Set(lopend.map((r) => r.id))
  return lifetimeWaarden({ facturen, reeksen: ruweReeksen.map((r) => ({ ...r, wacht: !loopt.has(r.id) })), maanden, huidigeMaand: brusselDag().slice(0, 7) })
}

/**
 * Alle cijfers van een jaar of een maand, vanaf 1 januari 2027. Belletjes
 * uit de belnotities, uren uit de belklok, afspraken en closes uit de
 * Pipeline, klantwaarde uit Facturen (enkel met `metGeld`).
 */
export async function statistieken(admin: Admin, o: { jaar: number; maand: number; persoon: string | null; vast: string | null; metGeld: boolean; detail?: boolean }): Promise<StatsAntwoord> {
  const vandaag = brusselDag()
  const { van, tot } = statVenster(o.jaar, o.maand)
  const vanTs = zoneNaarIso(van, '00:00'), totTs = zoneNaarIso(tot, '00:00')
  const [notRuw, leadsRuw, lijstData, t, klokData, contractRuw, appMensen] = await Promise.all([
    van < tot
      ? alle<StatNotitie>((a, b) => admin.from('abm_notities').select('abm_id, uitkomst, door, door_id, created_at').not('uitkomst', 'is', null)
        .gte('created_at', vanTs).lt('created_at', totTs).order('created_at').order('id').range(a, b))
      : Promise.resolve([] as StatNotitie[]),
    alle<StatLead>((a, b) => admin.from('abm_bedrijven').select('id, lijst_id, opdracht_id, geen_interesse_op, afspraak_op, meeting_id, opvolgen_op, opvolgen_door, opvolgen_door_id, bedrijf, gearchiveerd_op')
      .is('verwijderd_op', null).or('gebeld_aantal.gt.0,geen_interesse_op.not.is.null,afspraak_op.not.is.null,opvolgen_op.not.is.null,opdracht_id.not.is.null')
      .order('id').range(a, b)),
    lijstOfFout<{ id: string; naam: string; bedrijf: string | null }>(admin.from('abm_lijsten').select('id, naam, bedrijf').is('verwijderd_op', null)),
    tellingen(admin, vandaag),
    van < tot
      ? alle<KlokRij>((a, b) => admin.from('bel_klok').select('user_id, naam, lijst_id, start_op, eind_op, seconden').lt('start_op', totTs).or(`eind_op.is.null,eind_op.gt.${new Date(vanTs).toISOString()}`).order('id').range(a, b))
      : Promise.resolve([] as KlokRij[]),
    // Getekende contracten in de periode (top closer en omzet per collega).
    van < tot
      ? alle<{ id: string; title: string | null; client_id: string | null; signed_at: string; contract_waarde_excl: number | null; bedrijf: string | null }>((a, b) => admin.from('contracts')
        .select('id, title, client_id, signed_at, contract_waarde_excl, bedrijf').eq('status', 'signed').gte('signed_at', vanTs).lt('signed_at', totTs).order('signed_at').order('id').range(a, b))
      : Promise.resolve([]),
    // Iedereen met een account (filter per persoon), ook wie nog niets deed.
    appPersonen(admin as never).catch(() => [] as AppPersoon[]),
  ])
  const lijsten = lijstData.filter((l) => magLijst(l, o.vast))
  const zichtbaar = new Set(lijsten.map((l) => l.id))
  const leads = o.vast ? leadsRuw.filter((l) => l.lijst_id && zichtbaar.has(l.lijst_id)) : leadsRuw
  const leadIds = new Set(leads.map((l) => l.id))
  const notities = o.vast ? notRuw.filter((n) => leadIds.has(n.abm_id)) : notRuw

  // Belklok, geknipt tot de periode (een lopende klok telt tot nu). Wie vastzit: enkel de klok op zijn lijsten.
  const vanMs = Date.parse(vanTs), totMs = Date.parse(totTs), nuMs = Date.now()
  const klok: StatKlok[] = klokData
    .filter((k) => !o.vast || (k.lijst_id && zichtbaar.has(k.lijst_id)))
    .map((k) => ({ user_id: k.user_id, naam: k.naam, seconden: klokSeconden(k, vanMs, totMs, nuMs) }))
    .filter((k) => k.seconden > 0)

  // De kaarten in de Pipeline waar een afspraak op landde.
  const kaartIds = [...new Set(leads.map((l) => l.opdracht_id).filter((x): x is string => !!x))]
  const kaartStatus = new Map<string, string>()
  const kaartInfo = new Map<string, { status: string; client_id: string | null; klant: string; verantwoordelijke: string | null }>()
  const klantIds = new Set<string>()
  const kaartRijen: { id: string; status: string; client_id: string | null; klant_vrij: string | null; titel: string | null; verantwoordelijke: string | null; created_at: string; merk: string | null; bedrijf: string | null; diensten: string[] | null }[] = []
  // Kan een kaart of een contract niet gelezen worden, dan een fout: anders staat er een gewone closing rate die niet klopt.
  for (let i = 0; i < kaartIds.length; i += 200) {
    kaartRijen.push(...await lijstOfFout<(typeof kaartRijen)[number]>(admin.from('opdrachten').select('id, status, client_id, klant_vrij, titel, verantwoordelijke, created_at, merk, bedrijf, diensten').in('id', kaartIds.slice(i, i + 200))))
  }
  for (const k of kaartRijen) if (k.client_id) klantIds.add(k.client_id)
  const klantNaam = new Map<string, string>()
  const kl = [...klantIds]
  for (let i = 0; i < kl.length; i += 200) {
    const data = await lijstOfFout(admin.from('clients').select('id, company_name, contact_name').in('id', kl.slice(i, i + 200)))
    for (const c of data as { id: string; company_name: string | null; contact_name: string | null }[]) klantNaam.set(c.id, c.company_name || c.contact_name || 'Klant')
  }
  // Geclosed = het contract is getekend. Meestal zet de Pipeline de kaart dan zelf op Contract getekend; hing het
  // contract niet aan deze kaart, dan telt een getekend contract van dezelfde klant en hetzelfde bedrijf na de afspraak ook.
  const getekend = new Set<string>()
  const open = kaartRijen.filter((k) => k.client_id && kaartUitkomst(k.status) !== 'gewonnen')
  const openKlanten = [...new Set(open.map((k) => k.client_id!))]
  for (let i = 0; i < openKlanten.length; i += 200) {
    const data = await lijstOfFout<{ client_id: string; signed_at: string | null; bedrijf: string | null }>(admin.from('contracts').select('client_id, signed_at, bedrijf').eq('status', 'signed').in('client_id', openKlanten.slice(i, i + 200)))
    for (const k of open) {
      const kb = bedrijfVanKaart({ merk: k.merk, bedrijf: k.bedrijf, diensten: k.diensten })
      if (data.some((c) => c.client_id === k.client_id && !!c.signed_at && c.signed_at >= k.created_at && (!c.bedrijf || c.bedrijf === kb))) getekend.add(k.id)
    }
  }
  for (const k of kaartRijen) {
    kaartStatus.set(k.id, getekend.has(k.id) ? 'getekend' : k.status)
    const verantw = projectVerantwoordelijke(k.verantwoordelijke)
    kaartInfo.set(k.id, {
      status: getekend.has(k.id) ? 'getekend' : k.status, client_id: k.client_id,
      klant: (k.client_id ? klantNaam.get(k.client_id) : null) || k.klant_vrij || k.titel || 'Klant',
      verantwoordelijke: verantw ?? (k.verantwoordelijke || null),
    })
  }

  const telMap = new Map([...t].map(([id, x]) => [id, { leads: x.leads, teBellen: x.teBellen, terugbellen: x.terugbellen, prullenmand: x.prullenmand }]))
  const basis = { notities, leads, kaarten: kaartStatus, lijsten, vandaag, tellingen: telMap, klok }
  const alleStats = verkoopStats(basis)
  // Iedereen met een account, plus wie belde zonder account in de agenda (enkel een naam).
  const personenMap = new Map<string, string>()
  for (const m of appMensen) if (m.user_id) personenMap.set(persoonSleutel(m.user_id, m.naam), m.naam)
  for (const pp of alleStats.perPersoon) if (!personenMap.has(pp.sleutel)) personenMap.set(pp.sleutel, pp.naam)
  const personen = [...personenMap].map(([sleutel, naam]) => ({ sleutel, naam })).sort((a, b) => a.naam.localeCompare(b.naam))

  // Getekende contracten: wie haalde ze binnen (de verantwoordelijke van de projectkaart). Enkel echte projecten:
  // een contract zonder projectkaart (de testklant) telt niet. Wie aan één bedrijf vastzit: enkel dat bedrijf.
  const cIds = contractRuw.map((c) => c.id)
  const kaartVanContract = new Map<string, { verantwoordelijke: string | null; bedrijf: string | null }>()
  for (let i = 0; i < cIds.length; i += 200) {
    for (const k of await lijstOfFout<{ contract_id: string; verantwoordelijke: string | null; merk: string | null; bedrijf: string | null; diensten: string[] | null }>(
      admin.from('opdrachten').select('contract_id, verantwoordelijke, merk, bedrijf, diensten').in('contract_id', cIds.slice(i, i + 200)))) {
      kaartVanContract.set(k.contract_id, { verantwoordelijke: projectVerantwoordelijke(k.verantwoordelijke) ?? (k.verantwoordelijke || null), bedrijf: bedrijfVanKaart({ merk: k.merk, bedrijf: k.bedrijf, diensten: k.diensten }) })
    }
  }
  const echte = contractRuw.filter((c) => kaartVanContract.has(c.id) && (!o.vast || (c.bedrijf ?? kaartVanContract.get(c.id)?.bedrijf) === o.vast))
  const cKlanten = [...new Set(echte.map((c) => c.client_id).filter((x): x is string => !!x && !klantNaam.has(x)))]
  for (let i = 0; i < cKlanten.length; i += 200) {
    const data = await lijstOfFout(admin.from('clients').select('id, company_name, contact_name').in('id', cKlanten.slice(i, i + 200)))
    for (const c of data as { id: string; company_name: string | null; contact_name: string | null }[]) klantNaam.set(c.id, c.company_name || c.contact_name || 'Klant')
  }
  const omzet = omzetPerCollega(echte.map((c) => ({
    id: c.id, titel: c.title || 'Contract', klant: (c.client_id ? klantNaam.get(c.client_id) : null) || 'Klant', clientId: c.client_id,
    getekendOp: c.signed_at, waarde: o.metGeld && c.contract_waarde_excl && Number(c.contract_waarde_excl) > 0 ? Number(c.contract_waarde_excl) : null,
    verantwoordelijke: kaartVanContract.get(c.id)?.verantwoordelijke ?? null,
  })))
  const ranglijst = ranglijsten(alleStats.perPersoon, omzet.perCollega)
  const stats = o.persoon ? verkoopStats({ ...basis, persoon: o.persoon }) : alleStats

  // Geclosed via cold calling, met de klantwaarde over de hele looptijd.
  const leadMap = new Map(leads.map((l) => [l.id, l]))
  const rijen = geclosedeKlanten(notities, leadMap, kaartInfo, o.persoon)
  const ltv = o.metGeld ? await lifetimeVan(admin, [...new Set(rijen.map((r) => r.clientId).filter((x): x is string => !!x))]) : new Map()
  const geclosed: GeclosedKlant[] = rijen.map((r) => ({ ...r, waarde: o.metGeld && r.clientId ? ltv.get(r.clientId) ?? { gefactureerd: 0, teFactureren: 0, totaal: 0 } : null }))
  let waardePerPersoon: Record<string, number> | null = null
  let waardeTotaal: number | null = null
  if (o.metGeld) {
    waardePerPersoon = {}
    const geteld = new Set<string>()
    waardeTotaal = 0
    for (const r of geclosed) {
      const w = r.waarde?.totaal ?? 0
      waardePerPersoon[r.setterSleutel] = Math.round(((waardePerPersoon[r.setterSleutel] ?? 0) + w) * 100) / 100
      const sleutel = r.clientId ?? r.kaartId
      if (!geteld.has(sleutel)) { geteld.add(sleutel); waardeTotaal += w }
    }
    waardeTotaal = Math.round(waardeTotaal * 100) / 100
  }
  const detail = o.detail ? await laadDetail(admin, { van, tot, vanTs, totTs, leads, vast: o.vast, kaarten: kaartStatus, vandaag, persoon: o.persoon }) : undefined
  return {
    ...stats, personen, jaren: statJaren(vandaag), jaar: o.jaar, maand: o.maand, van, tot, start: STAT_START, detail,
    maanden: statMaanden(o.jaar), periode: periodeNaam(o.jaar, o.maand),
    geclosed, waardePerPersoon, waardeTotaal, uitkomstLabel: UITKOMST_LABEL,
    ranglijst,
    // Bedragen enkel voor wie de financiën mag zien; het aantal contracten (top closer) voor iedereen hier.
    omzet: o.metGeld ? omzet : null,
  }
}

/**
 * De rijen achter de tegels (op vraag, bij een klik): de belletjes met afspraak
 * of geen interesse van de periode (met hun tekst) en wie nog teruggebeld moet
 * worden, met naam, contact en telefoon van de lead.
 */
async function laadDetail(admin: Admin, v: { van: string; tot: string; vanTs: string; totTs: string; leads: StatLead[]; vast: string | null; kaarten: Map<string, string>; vandaag: string; persoon: string | null }): Promise<StatDetail> {
  const zichtbaar = new Set(v.leads.map((l) => l.id))
  const notRuw = v.van < v.tot
    ? await alle<DetailNotitie>((a, b) => admin.from('abm_notities').select('abm_id, uitkomst, door, door_id, created_at, tekst').in('uitkomst', ['afspraak', 'geen_interesse'])
      .gte('created_at', v.vanTs).lt('created_at', v.totTs).order('created_at').order('id').range(a, b))
    : []
  const notities = v.vast ? notRuw.filter((n) => zichtbaar.has(n.abm_id)) : notRuw
  const ids = [...new Set([...notities.map((n) => n.abm_id), ...v.leads.filter(moetTerugbellen).map((l) => l.id)])]
  const leads = new Map<string, DetailLead & { verwijderd_op: string | null }>()
  for (let i = 0; i < ids.length; i += 200) {
    for (const l of await lijstOfFout<DetailLead & { verwijderd_op: string | null }>(admin.from('abm_bedrijven')
      .select('id, lijst_id, opdracht_id, geen_interesse_op, afspraak_op, meeting_id, opvolgen_op, opvolgen_door, opvolgen_door_id, gearchiveerd_op, verwijderd_op, naam, contactpersoon, telefoon, opvolgen_uur, opvolgen_notitie, terugbel_taak_id')
      .in('id', ids.slice(i, i + 200)))) leads.set(l.id, l)
  }
  // Een lead die uit de lijst ging (wel een duplicaat) moet niet meer teruggebeld worden; zijn belletjes blijven wel staan.
  const terug = new Map([...leads].map(([id, l]) => [id, l.verwijderd_op ? { ...l, opvolgen_op: null } : l]))
  return statDetail({ notities, leads: terug, kaarten: v.kaarten, vandaag: v.vandaag, persoon: v.persoon })
}

/** De lead uit de bellijst achter een meeting: alles wat in de lijst stond, plus de notities. */
export type MeetingLead = {
  id: string; lijstId: string | null; lijst: string | null
  naam: string; contactpersoon: string | null; functie: string | null; telefoon: string | null; email: string | null; website: string | null
  adres: string | null; gemeente: string | null; sector: string | null; btw: string | null; notitie: string | null
  extra: { kop: string; waarde: string }[]
  afspraakDoor: string | null
  notities: { tekst: string | null; uitkomst: string | null; door: string | null; op: string }[]
}

/**
 * Een meeting die vanuit de bellijst gepland werd (16 dec 2026): de lead met
 * zijn gegevens, zodat het meetingvenster in de agenda toont wat er in de lijst
 * stond (website, telefoon, e-mail, contact, notities). Wie aan één bedrijf
 * vastzit: enkel een lead van een lijst van dat bedrijf. Niets wordt gekopieerd
 * of naar Google gestuurd; het blijft in de bellijst.
 */
export async function leadVoorMeeting(admin: Admin, meetingId: string, vast: string | null): Promise<MeetingLead | null> {
  const { data } = await admin.from('abm_bedrijven').select(LEAD_VELDEN).eq('meeting_id', meetingId).is('verwijderd_op', null).order('afspraak_op', { ascending: false }).limit(1)
  const lead = ((data ?? []) as unknown as BelLead[])[0]
  if (!lead) return null
  const lijst = lead.lijst_id ? await laadLijstRij(admin, lead.lijst_id, vast).catch(geenLijst) : null
  if (vast && !lijst) return null
  const { data: n } = await admin.from('abm_notities').select('tekst, uitkomst, door, created_at').eq('abm_id', lead.id).order('created_at', { ascending: false }).limit(10)
  const leeg = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null)
  return {
    id: lead.id, lijstId: lead.lijst_id, lijst: lijst?.naam ?? null,
    naam: lead.naam, contactpersoon: leeg(lead.contactpersoon), functie: leeg(lead.functie), telefoon: leeg(lead.telefoon), email: leeg(lead.email), website: leeg(lead.website),
    adres: leeg(lead.adres), gemeente: leeg(lead.gemeente), sector: leeg(lead.sector), btw: leeg(lead.btw_nummer), notitie: leeg(lead.notitie),
    extra: Object.entries(lead.extra ?? {}).filter(([k, v]) => k.trim() && String(v ?? '').trim()).slice(0, 30).map(([kop, waarde]) => ({ kop: kop.slice(0, 80), waarde: String(waarde).slice(0, 500) })),
    afspraakDoor: leeg(lead.afspraak_door),
    notities: ((n ?? []) as { tekst: string | null; uitkomst: string | null; door: string | null; created_at: string }[])
      .filter((x) => leeg(x.tekst) || x.uitkomst).map((x) => ({ tekst: leeg(x.tekst), uitkomst: x.uitkomst, door: x.door, op: x.created_at })),
  }
}

/**
 * Vangnet: elke lead die nog teruggebeld moet worden, staat als taak in de
 * agenda van wie moet terugbellen, op de dag van terugbellen (ook een dag die
 * al voorbij is, bv. uit een import). Een vaste sleutel per lead en dag, dus
 * nooit dubbel; niets wordt verwijderd, verplaatst of heropend (een taak die
 * iemand afvinkte, blijft af).
 */
export async function zorgVoorTerugbelTaken(admin: Admin, max = 25): Promise<{ gemaakt: number; mislukt: number }> {
  const { data } = await admin.from('abm_bedrijven').select('id')
    .is('verwijderd_op', null).is('gearchiveerd_op', null).is('geen_interesse_op', null).is('afspraak_op', null).is('meeting_id', null).is('opdracht_id', null)
    .not('opvolgen_op', 'is', null).is('terugbel_taak_id', null)
    .order('opvolgen_op').limit(max)
  const rijen = (data ?? []) as { id: string }[]
  if (!rijen.length) return { gemaakt: 0, mislukt: 0 }
  // Niet te lezen = deze ronde niets: een taak die bij niemand staat, zet een volgende ronde niet meer recht.
  const personen = await appPersonen(admin as never)
  let gemaakt = 0, mislukt = 0
  for (const { id } of rijen) {
    try {
      const lead = await laadLead(admin, id, null)
      if (!lead.opvolgen_op) continue
      // Staat er al een open taak voor deze lead en ontbrak enkel de koppeling, dan die: nooit een tweede.
      const { data: al, error: alFout } = await admin.from('ag_items').select('id').like('bron_ref', `bellijst:${id}:%`).is('verwijderd_op', null).neq('status', 'klaar').limit(1)
      if (alFout) throw new Error(alFout.message)
      if (al?.length) { await update(admin, id, { terugbel_taak_id: String((al[0] as { id: string }).id) }); continue }
      const persoonId = kiesPersoon(personen, { userId: lead.opvolgen_door_id ?? null, naam: lead.opvolgen_door })
      const p = persoonId ? personen.find((x) => x.id === persoonId) : null
      const r = await maakTerugbelTaak(admin, lead, { datum: lead.opvolgen_op, uur: lead.opvolgen_uur, notitie: lead.opvolgen_notitie, notitieId: `sync-${lead.opvolgen_op}` }, { naam: p?.naam ?? (lead.opvolgen_door || 'Bellijst'), persoonId })
      if (r.taakId) gemaakt++; else mislukt++
    } catch { mislukt++ }
  }
  return { gemaakt, mislukt }
}

export { persoonSleutel }
