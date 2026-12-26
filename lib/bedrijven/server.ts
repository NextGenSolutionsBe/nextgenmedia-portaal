import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { logAudit } from '@/lib/audit'
import {
  STANDAARD_CATALOGUS, KLASSIFICATIE_TABELLEN, controleerDienst, controleerKeuze, controleerBedrijf, vindBedrijf, vindDienst, type BedrijfInvoer,
  type Catalogus, type BedrijfRij, type DienstRij, type DienstInvoer, type KlassificatieRij, type KlassificatieVeld,
} from './model'
import { leesDeliverables, netteDeliverables, type Deliverable } from './deliverables'
import { lijstOfFout, nietTeLezen } from '@/lib/leesfout'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export type Actor = { userId: string; email: string | null; naam: string | null; ip?: string | null; userAgent?: string | null }

// ── Catalogus: per serverinstantie 5 minuten onthouden (voor iedereen gelijk) ──

let cache: { op: number; waarde: Catalogus } | null = null
const CACHE_MS = 5 * 60_000

export function vergeetCatalogus(): void { cache = null }

export async function laadCatalogus(admin: Admin = createAdminSupabaseClient()): Promise<Catalogus> {
  if (cache && Date.now() - cache.op < CACHE_MS) return cache.waarde
  try {
    const [b, d] = await Promise.all([
      admin.from('bedrijven').select('*').order('volgorde'),
      admin.from('diensten_catalogus').select('slug, naam, bedrijf, parent_slug, omschrijving, inbegrepen, niet_inbegrepen, eenheid, terugkerend, actief, volgorde, kleur, min_prijs, min_marge_pct').order('volgorde'),
    ])
    if (b.error || d.error || !b.data?.length) return STANDAARD_CATALOGUS
    const waarde: Catalogus = {
      bedrijven: b.data as BedrijfRij[],
      diensten: ((d.data ?? []) as DienstRij[]).map((x) => ({
        ...x,
        inbegrepen: x.inbegrepen ?? [], niet_inbegrepen: x.niet_inbegrepen ?? [],
        min_prijs: x.min_prijs === null ? null : Number(x.min_prijs),
        min_marge_pct: x.min_marge_pct === null ? null : Number(x.min_marge_pct),
      })),
    }
    cache = { op: Date.now(), waarde }
    return waarde
  } catch {
    return STANDAARD_CATALOGUS
  }
}

/** De standaardlijst uit de code vult nooit iets aan: dan zou ze over de echte gegevens komen. */
const NIET_GELADEN = 'De diensten konden niet geladen worden. Herlaad de pagina.'

export async function bewaarDienst(admin: Admin, invoer: DienstInvoer, bestaand: string | null, actor: Actor): Promise<{ ok: true; dienst: DienstRij } | { ok: false; fout: string }> {
  vergeetCatalogus()
  const cat = await laadCatalogus(admin)
  if (bestaand && cat === STANDAARD_CATALOGUS) return { ok: false, fout: NIET_GELADEN }
  const oud = bestaand ? vindDienst(cat, bestaand) : null
  if (bestaand && !oud) return { ok: false, fout: 'Die dienst bestaat niet meer.' }
  // Het venster stuurt enkel wat er veranderde: de rest blijft zoals het nu bewaard staat.
  const c = controleerDienst({ ...(oud ?? {}), ...invoer }, cat, bestaand)
  if (!c.ok) return c
  const rij = { ...c.waarde, updated_at: new Date().toISOString() }
  const { error } = bestaand
    ? await admin.from('diensten_catalogus').update(rij).eq('slug', bestaand)
    : await admin.from('diensten_catalogus').insert(rij)
  if (error) return { ok: false, fout: error.message }
  vergeetCatalogus()
  await logAudit({
    action: bestaand ? 'dienst.wijzig' : 'dienst.nieuw', entityType: 'dienst', entityId: c.waarde.slug,
    summary: `${bestaand ? 'Dienst aangepast' : 'Dienst toegevoegd'}: ${c.waarde.naam}`,
    actorUserId: actor.userId, actorEmail: actor.email, ip: actor.ip, userAgent: actor.userAgent,
    metadata: { oud: oud ? { naam: oud.naam, bedrijf: oud.bedrijf, actief: oud.actief, eenheid: oud.eenheid } : null, nieuw: { naam: c.waarde.naam, bedrijf: c.waarde.bedrijf, actief: c.waarde.actief, eenheid: c.waarde.eenheid } },
  })
  return { ok: true, dienst: c.waarde }
}

/** Merkgegevens van één bedrijf bewaren (Instellingen → Diensten → Bedrijven). */
export async function bewaarBedrijf(admin: Admin, slug: string, invoer: BedrijfInvoer, actor: Actor): Promise<{ ok: true } | { ok: false; fout: string }> {
  vergeetCatalogus()
  const cat = await laadCatalogus(admin)
  if (cat === STANDAARD_CATALOGUS) return { ok: false, fout: NIET_GELADEN }
  const oud = vindBedrijf(cat, slug)
  if (!oud) return { ok: false, fout: 'Dat bedrijf bestaat niet.' }
  const c = controleerBedrijf({ ...oud, ...invoer })
  if (!c.ok) return c
  const { error } = await admin.from('bedrijven').update({ ...c.waarde, updated_at: new Date().toISOString() }).eq('slug', slug)
  if (error) return { ok: false, fout: error.message }
  vergeetCatalogus()
  await logAudit({
    action: 'bedrijf.merk', entityType: 'bedrijf', entityId: slug, summary: `Merkgegevens aangepast: ${c.waarde.naam}`,
    actorUserId: actor.userId, actorEmail: actor.email, ip: actor.ip, userAgent: actor.userAgent,
    metadata: { oud: { naam: oud.naam, handelsnaam: oud.handelsnaam, website: oud.website ?? null, email: oud.email ?? null, antwoord_email: oud.antwoord_email ?? null }, nieuw: c.waarde },
  })
  return { ok: true }
}

// ── Te classificeren ────────────────────────────────────────────────────────

type Ruw = { id: string; tabel: string; rij_id: string; veld: KlassificatieVeld; voorstel: string | null; reden: string | null; aangemaakt_op: string }

/** De open vragen met wat er op het scherm moet staan (titel, klant, datum). */
export async function klassificatieLijst(admin: Admin = createAdminSupabaseClient()): Promise<KlassificatieRij[]> {
  const rijen = (await lijstOfFout<Ruw>(admin.from('te_classificeren')
    .select('id, tabel, rij_id, veld, voorstel, reden, aangemaakt_op')
    .is('opgelost_op', null).order('aangemaakt_op', { ascending: true }).limit(500))).filter((r) => r.tabel in KLASSIFICATIE_TABELLEN)

  const perTabel = new Map<string, string[]>()
  for (const r of rijen) perTabel.set(r.tabel, [...(perTabel.get(r.tabel) ?? []), r.rij_id])

  const SELECT: Record<string, { kolommen: string; titel: (x: Record<string, unknown>) => string; datum: (x: Record<string, unknown>) => string | null }> = {
    opdrachten: { kolommen: 'id, titel, client_id, datum, created_at', titel: (x) => String(x.titel ?? 'Projectkaart'), datum: (x) => (x.datum as string) ?? (x.created_at as string) },
    contracts: { kolommen: 'id, title, client_id, created_at', titel: (x) => String(x.title ?? 'Contract'), datum: (x) => x.created_at as string },
    invoices: { kolommen: 'id, description, client_id, invoice_month, amount_excl', titel: (x) => String(x.description || `Factuur ${String(x.invoice_month ?? '').slice(0, 7)}`), datum: (x) => x.invoice_month as string },
    recurring_invoices: { kolommen: 'id, description, client_id, created_at', titel: (x) => String(x.description || 'Maandreeks'), datum: (x) => x.created_at as string },
    klant_meetings: { kolommen: 'id, titel, klant_naam, client_id, starts_at', titel: (x) => String(x.titel ?? 'Meeting'), datum: (x) => x.starts_at as string },
    purchases: { kolommen: 'id, title, created_at', titel: (x) => String(x.title ?? 'Aankoop'), datum: (x) => x.created_at as string },
    cost_entries: { kolommen: 'id, type, client_id, created_at, amount_excl', titel: (x) => `Kost${x.type ? ` (${x.type})` : ''}`, datum: (x) => x.created_at as string },
    klant_aanvragen: { kolommen: 'id, soort, type, wat, client_id, created_at', titel: (x) => String(x.wat || `${x.soort}: ${x.type}`).slice(0, 90), datum: (x) => x.created_at as string },
    opleveringen: { kolommen: 'id, titel, client_id, created_at', titel: (x) => String(x.titel ?? 'Oplevering'), datum: (x) => x.created_at as string },
  }

  const info = new Map<string, Record<string, unknown>>()
  await Promise.all([...perTabel.entries()].map(async ([tabel, ids]) => {
    const s = SELECT[tabel]
    if (!s) return
    // Niet te lezen is niet weg: anders verdwijnen de vragen van dit soort uit de lijst.
    for (const x of await lijstOfFout<Record<string, unknown>>(admin.from(tabel).select(s.kolommen).in('id', ids))) info.set(`${tabel}:${x.id}`, x)
  }))

  const klantIds = [...new Set([...info.values()].map((x) => x.client_id).filter((v): v is string => typeof v === 'string'))]
  const klanten = new Map<string, string>()
  if (klantIds.length) {
    for (const x of await lijstOfFout<{ id: string; company_name: string | null }>(admin.from('clients').select('id, company_name').in('id', klantIds))) klanten.set(x.id, x.company_name ?? '')
  }

  return rijen
    .filter((r) => info.has(`${r.tabel}:${r.rij_id}`))
    .map((r) => {
      const x = info.get(`${r.tabel}:${r.rij_id}`)!
      const s = SELECT[r.tabel]
      return {
        ...r,
        titel: s.titel(x),
        klant: (typeof x.client_id === 'string' ? klanten.get(x.client_id) : null) || (x.klant_naam as string | null) || null,
        datum: s.datum(x) ?? null,
        link: KLASSIFICATIE_TABELLEN[r.tabel].link(r.rij_id),
      }
    })
}

/** Aantal open vragen (voor het Command Center, zonder de hele lijst te laden). Zoals de lijst: een vraag over iets dat weg is, telt niet. */
export async function aantalTeClassificeren(admin: Admin = createAdminSupabaseClient()): Promise<number> {
  try {
    const perTabel = new Map<string, string[]>()
    for (const r of await lijstOfFout<{ tabel: string; rij_id: string }>(admin.from('te_classificeren').select('tabel, rij_id')
      .is('opgelost_op', null).order('aangemaakt_op', { ascending: true }).limit(500))) {
      if (r.tabel in KLASSIFICATIE_TABELLEN) perTabel.set(r.tabel, [...(perTabel.get(r.tabel) ?? []), r.rij_id])
    }
    const tellingen = await Promise.all([...perTabel].map(async ([tabel, ids]) => {
      const er = new Set((await lijstOfFout<{ id: string }>(admin.from(tabel).select('id').in('id', ids))).map((x) => x.id))
      return ids.filter((id) => er.has(id)).length
    }))
    return tellingen.reduce((n, x) => n + x, 0)
  } catch { return 0 }
}

/**
 * Een bedrijf of dienst zetten op een record, met wat ervan afhangt:
 * - een contract geeft zijn bedrijf door aan zijn facturen en maandreeksen die nog geen hebben;
 * - een factuur aan zijn regels en kosten die nog geen hebben;
 * - bij een projectkaart komt een gekozen dienst bij de catalogusdiensten (de oude waarden blijven).
 * Overschrijft nooit iets in een ander record dat al een bedrijf heeft.
 */
export async function zetBedrijfOfDienst(admin: Admin, tabel: string, id: string, veld: KlassificatieVeld, keuze: string, actor: Actor, bron = 'classificatie'): Promise<{ ok: true } | { ok: false; fout: string }> {
  if (!(tabel in KLASSIFICATIE_TABELLEN)) return { ok: false, fout: 'Onbekend soort record.' }
  const cat = await laadCatalogus(admin)
  const fout = controleerKeuze(cat, veld, keuze)
  if (fout) return { ok: false, fout }
  if (veld === 'dienst' && !KLASSIFICATIE_TABELLEN[tabel].metDienst) return { ok: false, fout: 'Hier hoort geen dienst bij.' }

  const kolommen = tabel === 'opdrachten' ? 'id, bedrijf, dienst_slugs' : veld === 'dienst' ? 'id, bedrijf, dienst' : 'id, bedrijf'
  const { data: oud, error: leesFout } = await admin.from(tabel).select(kolommen).eq('id', id).maybeSingle()
  if (leesFout) return { ok: false, fout: leesFout.message }
  if (!oud) return { ok: false, fout: 'Dat record bestaat niet meer.' }

  const wijziging: Record<string, unknown> = {}
  if (veld === 'bedrijf') wijziging.bedrijf = keuze
  else if (tabel === 'opdrachten') {
    const huidige: string[] = Array.isArray(oud.dienst_slugs) ? oud.dienst_slugs : []
    wijziging.dienst_slugs = [...new Set([...huidige, keuze])].sort()
    if (!oud.bedrijf) wijziging.bedrijf = vindDienst(cat, keuze)?.bedrijf ?? null
  } else {
    wijziging.dienst = keuze
    if (!oud.bedrijf) wijziging.bedrijf = vindDienst(cat, keuze)?.bedrijf ?? null
  }
  // Eerst wat ervan afhangt, dan het record zelf: dat sluit de open vraag. Lukt er iets niet, dan kies je gewoon opnieuw.
  const nieuwBedrijf = (wijziging.bedrijf as string | undefined) ?? null
  if (nieuwBedrijf) {
    const mee = tabel === 'contracts' ? ['invoices', 'recurring_invoices', 'invoice_lines'] : tabel === 'invoices' ? ['invoice_lines', 'invoice_costs'] : []
    const kolom = tabel === 'contracts' ? 'contract_id' : 'invoice_id'
    for (const t of mee) {
      const leeg = (wat: Record<string, string>) => admin.from(t).update(wat).eq(kolom, id).is('bedrijf', null)
      // Een gekozen dienst gaat mee naar wat er nog geen heeft (kosten kennen geen dienst): de databank neemt ze over
      // van het contract of de factuur, en daar staat ze nu nog niet.
      const metDienst = veld === 'dienst' && t !== 'invoice_costs' ? await leeg({ bedrijf: nieuwBedrijf, dienst: keuze }).is('dienst', null) : null
      const { error } = metDienst?.error ? metDienst : await leeg({ bedrijf: nieuwBedrijf })
      if (error) { console.error('[bedrijf doorgeven]', t, error.message); return { ok: false, fout: 'Het bedrijf kon niet overal bewaard worden. Probeer het opnieuw.' } }
    }
  }
  const { error } = await admin.from(tabel).update(wijziging).eq('id', id)
  if (error) return { ok: false, fout: error.message }

  // De open vraag zelf afsluiten (de trigger doet dat ook voor bedrijf en enkelvoudige dienst).
  const nu = new Date().toISOString()
  await admin.from('te_classificeren')
    .update({ opgelost_op: nu, opgelost_door: actor.userId, opgelost_door_naam: actor.naam ?? actor.email, keuze })
    .eq('tabel', tabel).eq('rij_id', id).eq('veld', veld).is('opgelost_op', null)
  // Wie de trigger afsloot, krijgt hier nog de naam erbij.
  await admin.from('te_classificeren')
    .update({ opgelost_door: actor.userId, opgelost_door_naam: actor.naam ?? actor.email })
    .eq('tabel', tabel).eq('rij_id', id).is('opgelost_door', null).not('opgelost_op', 'is', null)

  const label = veld === 'bedrijf' ? (vindBedrijf(cat, keuze)?.naam ?? keuze) : (vindDienst(cat, keuze)?.naam ?? keuze)
  await logAudit({
    action: veld === 'bedrijf' ? 'bedrijf.zet' : 'dienst.zet', entityType: tabel, entityId: id,
    summary: `${KLASSIFICATIE_TABELLEN[tabel].label}: ${veld} = ${label}`,
    actorUserId: actor.userId, actorEmail: actor.email, ip: actor.ip, userAgent: actor.userAgent,
    metadata: { veld, oud: veld === 'bedrijf' ? oud.bedrijf ?? null : (tabel === 'opdrachten' ? oud.dienst_slugs ?? null : oud.dienst ?? null), nieuw: keuze, bron },
  })
  return { ok: true }
}

/** Eén vraag uit de wachtrij beantwoorden. */
export async function klassificeer(admin: Admin, vraagId: string, keuze: string, actor: Actor): Promise<{ ok: true } | { ok: false; fout: string }> {
  const { data: v, error: vFout } = await admin.from('te_classificeren').select('id, tabel, rij_id, veld, opgelost_op').eq('id', vraagId).maybeSingle()
  nietTeLezen(vFout)
  if (!v) return { ok: false, fout: 'Die vraag bestaat niet meer.' }
  if (v.opgelost_op) return { ok: true }
  return zetBedrijfOfDienst(admin, v.tabel, v.rij_id, v.veld, keuze, actor)
}

/** Alle open voorstellen van één soort in één keer bevestigen. */
export async function bevestigVoorstellen(admin: Admin, tabel: string, veld: KlassificatieVeld, actor: Actor): Promise<{ ok: true; aantal: number; mislukt: number }> {
  const open = await lijstOfFout<{ id: string; voorstel: string }>(admin.from('te_classificeren').select('id, voorstel')
    .eq('tabel', tabel).eq('veld', veld).is('opgelost_op', null).not('voorstel', 'is', null).limit(500))
  let aantal = 0
  let mislukt = 0
  for (const v of open) {
    // Eén vraag die niet lukt, houdt de andere niet tegen.
    const r = await klassificeer(admin, v.id, v.voorstel, actor).catch(() => ({ ok: false as const }))
    if (r.ok) aantal++; else mislukt++
  }
  return { ok: true, aantal, mislukt }
}

// ── Standaard-deliverables per dienst (fase 6, punt 65) ─────────────────────
// Aparte vraag, zodat de catalogus blijft werken vóór de migratie.

/** Per dienst de standaard-deliverables. Kolom ontbreekt = leeg; niet te lezen = een fout, anders lijkt er niets afgesproken en bewaar je er leeg over. */
export async function laadDeliverables(admin: Admin = createAdminSupabaseClient()): Promise<Record<string, Deliverable[]>> {
  const uit: Record<string, Deliverable[]> = {}
  for (const r of await lijstOfFout<{ slug: string; deliverables: unknown }>(admin.from('diensten_catalogus').select('slug, deliverables'))) {
    const l = netteDeliverables(r.deliverables)
    if (l.length) uit[r.slug] = l
  }
  return uit
}

export async function bewaarDeliverables(admin: Admin, slug: string, tekst: string, actor: Actor): Promise<{ ok: true; deliverables: Deliverable[] } | { ok: false; fout: string }> {
  const cat = await laadCatalogus(admin)
  const dienst = vindDienst(cat, slug)
  if (!dienst) return { ok: false, fout: cat === STANDAARD_CATALOGUS ? NIET_GELADEN : 'Die dienst bestaat niet meer.' }
  const lijst = leesDeliverables(tekst)
  const { error } = await admin.from('diensten_catalogus').update({ deliverables: lijst, updated_at: new Date().toISOString() }).eq('slug', slug)
  if (error) return { ok: false, fout: /deliverables/.test(error.message) ? 'De databank kent de deliverables nog niet (migratie).' : error.message }
  await logAudit({
    action: 'dienst.deliverables', entityType: 'dienst', entityId: slug, summary: `Deliverables aangepast: ${dienst.naam}`,
    actorUserId: actor.userId, actorEmail: actor.email, ip: actor.ip, userAgent: actor.userAgent,
    metadata: { deliverables: lijst },
  })
  return { ok: true, deliverables: lijst }
}
