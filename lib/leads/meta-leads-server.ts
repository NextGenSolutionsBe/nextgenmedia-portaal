import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { voegNotitieToe } from '@/lib/opdrachten-notities'
import { raadDiensten, projectVerantwoordelijke, type DienstKey } from '@/lib/opdrachten-kanban'
import { dienstenVoorSite } from '@/lib/sales/website-site'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { eigenaarVanDomein } from '@/lib/werking/instellingen'
import { bevatAdres, klantVoorLead } from '@/lib/leads/bestaand'
import { geldigToken, leesBlad } from '@/lib/leads/google-sheets-server'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import {
  leesMetaRijen, nieuwGenoeg, telSleutel, klantNaam, kaartTitel, contactRegels, leadNotitie, leadDag,
  type MetaLead,
} from '@/lib/leads/meta-sheet'

/**
 * Meta-leads uit een Google-blad naar de Pipeline (8 dec 2026). Elke lead wordt
 * één keer bekeken (`lead_bron_rijen`, uniek per blad en lead-id van Meta):
 * een nieuwe kaart in Afspraak (status open, bron Meta-advertentie, bedrijf van
 * het blad, verantwoordelijke van dat domein uit Instellingen → Werking), of een
 * notitie op een lopende kaart met hetzelfde e-mailadres of telefoonnummer.
 * Nooit een mail, nooit iets verwijderd. Testleads van Meta en leads van vóór
 * de startdatum van het blad komen niet op het bord.
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>

export type LeadBron = {
  id: string; naam: string; sheet_id: string; tab_gid: number; bedrijf: 'nextgenmedia' | 'nextgensolutions'
  vanaf: string | null; actief: boolean; account_email: string | null
  access_token: string | null; refresh_token: string | null; token_verloopt_op: string | null
  laatst_gelezen_op: string | null; laatste_fout: string | null; rijen_gezien: number | null
}

const LOPEND = ['open', 'voorstel_gevraagd', 'voorstel_bezig', 'voorstel_klaar', 'voorstel_voorgelegd', 'interesse']
const MAX_PER_RONDE = 40
const MAX_POGINGEN = 5

type Lopend = { id: string; email: string; tel: string[] }

async function lopendeKaarten(admin: Admin): Promise<Lopend[]> {
  const { data, error } = await admin.from('opdrachten').select('id, omschrijving')
    .in('status', LOPEND).order('created_at', { ascending: false }).limit(800)
  if (error) throw new Error(error.message) // anders krijgt iemand met een lopende kaart er een tweede
  return ((data ?? []) as { id: string; omschrijving: string | null }[]).map((o) => {
    const t = String(o.omschrijving ?? '')
    return {
      id: o.id,
      email: t.toLowerCase(),
      tel: t.split('\n').map((r) => telSleutel(r)).filter(Boolean),
    }
  })
}

/** Een lopende kaart van dezelfde persoon (zelfde e-mail of telefoon). */
export function zoekLopend(lopend: Lopend[], l: Pick<MetaLead, 'email' | 'telefoon'>): string | null {
  const tel = telSleutel(l.telefoon)
  return lopend.find((o) => bevatAdres(o.email, l.email) || (tel && o.tel.includes(tel)))?.id ?? null
}

const NOTITIE_NIET_BEWAARD = 'De notitie bij de lead kon niet bewaard worden.'

/** Eén lead op de Pipeline zetten. Geeft de kaart en of het een nieuwe kaart was. */
async function zetOpPipeline(admin: Admin, l: MetaLead, bron: LeadBron, lopend: Lopend[], verantwoordelijke: string | null): Promise<{ opdrachtId: string; nieuw: boolean }> {
  const bestaand = zoekLopend(lopend, l)
  if (bestaand) {
    // De antwoorden van de lead staan enkel in deze notitie: niet bewaard = de volgende ronde opnieuw.
    if (!(await voegNotitieToe(admin, bestaand, leadNotitie(l, true), 'systeem', null))) throw new Error(NOTITIE_NIET_BEWAARD)
    return { opdrachtId: bestaand, nieuw: false }
  }
  const clientId = await klantVoorLead(admin, l)
  const site = bron.bedrijf
  const diensten = dienstenVoorSite<DienstKey>(site, raadDiensten(l.antwoorden.map((a) => a.antwoord).join(' ')), 'ngs' as DienstKey)
  const rij: Record<string, unknown> = {
    client_id: clientId, klant_vrij: clientId ? null : klantNaam(l),
    titel: kaartTitel(l), omschrijving: contactRegels(l).join('\n') || null,
    status: 'open', status_bron: 'handmatig', status_gewijzigd_op: new Date().toISOString(),
    bron: 'meta_ads', diensten, merk: site, bedrijf: site, datum: leadDag(l),
    ...(verantwoordelijke ? { verantwoordelijke } : {}),
  }
  let { data, error } = await admin.from('opdrachten').insert(rij).select('id').single()
  // Vóór de migratie kent de databank de bron "meta_ads" nog niet: dan als "Inbound website".
  if (error && /bron_check|check constraint/i.test(error.message)) {
    rij.bron = 'inbound_website'
    ;({ data, error } = await admin.from('opdrachten').insert(rij).select('id').single())
  }
  if (error && /merk|datum|bedrijf|could not find|column/i.test(error.message)) {
    delete rij.merk; delete rij.datum; delete rij.bedrijf
    ;({ data, error } = await admin.from('opdrachten').insert(rij).select('id').single())
  }
  if (error) throw new Error(error.message)
  const id = String((data as { id: string }).id)
  lopend.unshift({ id, email: String(rij.omschrijving ?? '').toLowerCase(), tel: l.telefoon ? [telSleutel(l.telefoon)] : [] })
  const bewaard = await voegNotitieToe(admin, id, leadNotitie(l), 'systeem', null)
  // Enkel opnieuw als de volgende ronde deze kaart terugvindt (e-mail of telefoon): anders kwam er telkens een kaart bij.
  if (!bewaard && zoekLopend(lopend, l) === id) throw new Error(NOTITIE_NIET_BEWAARD)
  return { opdrachtId: id, nieuw: true }
}

type Rij = { extern_id: string; status: string; pogingen: number | null; updated_at: string | null }

async function bekendeRijen(admin: Admin, bronId: string, ids: string[]): Promise<Map<string, Rij>> {
  const uit = new Map<string, Rij>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin.from('lead_bron_rijen').select('extern_id, status, pogingen, updated_at')
      .eq('bron_id', bronId).in('extern_id', ids.slice(i, i + 200))
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as Rij[]) uit.set(r.extern_id, r)
  }
  return uit
}

/** Mag deze lead (opnieuw) verwerkt worden? Nieuw, een fout die nog een kans krijgt, of blijven hangen. */
export function teVerwerken(r: Pick<Rij, 'status' | 'pogingen' | 'updated_at'> | undefined, nu = Date.now()): boolean {
  if (!r) return true
  if (r.status === 'fout') return (r.pogingen ?? 0) < MAX_POGINGEN
  if (r.status === 'bezig') return !r.updated_at || nu - new Date(r.updated_at).getTime() > 10 * 60_000
  return false
}

export type LeesUitkomst = { bron: string; gelezen: number; kaarten: number; notities: number; overgeslagen: number; fouten: number; fout?: string }

/** Eén blad lezen en wat nieuw is op de Pipeline zetten. */
export async function leesBron(admin: Admin, bron: LeadBron, opties: { deadline?: number } = {}): Promise<LeesUitkomst> {
  const uit: LeesUitkomst = { bron: bron.id, gelezen: 0, kaarten: 0, notities: 0, overgeslagen: 0, fouten: 0 }
  const deadline = opties.deadline ?? Date.now() + 45_000
  try {
    const { token, nieuw } = await geldigToken(bron)
    if (nieuw) await admin.from('lead_bronnen').update({ ...nieuw, updated_at: new Date().toISOString() }).eq('id', bron.id)
    const blad = await leesBlad(token, bron.sheet_id, bron.tab_gid ?? 0)
    const leads = leesMetaRijen(blad.rijen)
    uit.gelezen = leads.length
    const bekend = await bekendeRijen(admin, bron.id, leads.map((l) => l.id))
    const open = leads.filter((l) => teVerwerken(bekend.get(l.id)))

    let lopend: Lopend[] | null = null
    let verantwoordelijke: string | null | undefined
    let gedaan = 0
    for (const l of open) {
      if (gedaan >= MAX_PER_RONDE || Date.now() > deadline) break
      const vorige = bekend.get(l.id)
      const basis = { bron_id: bron.id, extern_id: l.id, naam: klantNaam(l), lead_op: l.aangemaakt, updated_at: new Date().toISOString() }
      // Testleads en oude leads: één keer noteren, nooit op het bord.
      if (!vorige && (l.test || !nieuwGenoeg(l, bron.vanaf))) {
        await admin.from('lead_bron_rijen').upsert({ ...basis, status: l.test ? 'test' : 'te_oud' }, { onConflict: 'bron_id,extern_id', ignoreDuplicates: true })
        uit.overgeslagen++
        continue
      }
      // Claimen: wie de rij eerst op "bezig" zet, verwerkt de lead (nooit twee kaarten).
      if (!vorige) {
        const { data } = await admin.from('lead_bron_rijen').upsert({ ...basis, status: 'bezig', pogingen: 0 }, { onConflict: 'bron_id,extern_id', ignoreDuplicates: true }).select('id')
        if (!data || !(data as unknown[]).length) continue
      } else {
        const { data } = await admin.from('lead_bron_rijen').update({ status: 'bezig', updated_at: basis.updated_at })
          .eq('bron_id', bron.id).eq('extern_id', l.id).eq('status', vorige.status).select('id')
        if (!data || !(data as unknown[]).length) continue
      }
      gedaan++
      try {
        lopend ??= await lopendeKaarten(admin)
        if (verantwoordelijke === undefined) {
          const domein = bron.bedrijf === 'nextgensolutions' ? 'solutions' : 'media'
          verantwoordelijke = projectVerantwoordelijke(await leesInstellingen().then((i) => eigenaarVanDomein(i.werking, domein)).catch(() => null))
        }
        const r = await zetOpPipeline(admin, l, bron, lopend, verantwoordelijke)
        await admin.from('lead_bron_rijen').update({ status: r.nieuw ? 'kaart' : 'notitie', opdracht_id: r.opdrachtId, fout: null, updated_at: new Date().toISOString() })
          .eq('bron_id', bron.id).eq('extern_id', l.id)
        if (r.nieuw) uit.kaarten++; else uit.notities++
      } catch (e) {
        uit.fouten++
        await admin.from('lead_bron_rijen').update({
          status: 'fout', fout: (e instanceof Error ? e.message : 'Onbekende fout').slice(0, 500),
          pogingen: (vorige?.pogingen ?? 0) + 1, updated_at: new Date().toISOString(),
        }).eq('bron_id', bron.id).eq('extern_id', l.id)
      }
    }
    await admin.from('lead_bronnen').update({
      laatst_gelezen_op: new Date().toISOString(), laatste_fout: null, rijen_gezien: Math.max(0, blad.rijen.length - 1), updated_at: new Date().toISOString(),
    }).eq('id', bron.id)
  } catch (e) {
    uit.fout = e instanceof Error ? e.message : 'Lezen mislukt'
    await admin.from('lead_bronnen').update({ laatste_fout: uit.fout.slice(0, 500), laatste_fout_op: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', bron.id)
  }
  return uit
}

const BRON_VELDEN = 'id, naam, sheet_id, tab_gid, bedrijf, vanaf, actief, account_email, access_token, refresh_token, token_verloopt_op, laatst_gelezen_op, laatste_fout, rijen_gezien'

/** Alle gekoppelde, actieve bladen lezen (scheduler). */
export async function leesAlleBronnen(admin: Admin, budgetMs = 50_000): Promise<LeesUitkomst[]> {
  const { data, error } = await admin.from('lead_bronnen').select(BRON_VELDEN).eq('actief', true).not('refresh_token', 'is', null)
  if (error) {
    if (/does not exist|could not find/i.test(error.message)) return []
    throw new Error(error.message)
  }
  const deadline = Date.now() + budgetMs
  const uit: LeesUitkomst[] = []
  for (const b of (data ?? []) as LeadBron[]) {
    if (Date.now() > deadline) break
    uit.push(await leesBron(admin, b, { deadline }))
  }
  return uit
}

export async function laadBron(admin: Admin, id: string): Promise<LeadBron | null> {
  return (rijOfFout(await admin.from('lead_bronnen').select(BRON_VELDEN).eq('id', id).maybeSingle()) as LeadBron | null) ?? null
}

/** Wat het scherm ziet: nooit een token, enkel of er een koppeling is. */
export type BronOverzicht = {
  id: string; naam: string; link: string; bedrijf: string; vanaf: string | null; actief: boolean
  gekoppeld: boolean; account_email: string | null; laatst_gelezen_op: string | null; laatste_fout: string | null
  rijen_gezien: number | null
  telling: Record<string, number>
  recent: { naam: string | null; status: string; opdracht_id: string | null; lead_op: string | null; fout: string | null }[]
}

export async function bronnenOverzicht(admin: Admin): Promise<BronOverzicht[]> {
  const { data, error } = await admin.from('lead_bronnen').select(BRON_VELDEN).order('created_at')
  if (error) {
    if (/does not exist|could not find/i.test(error.message)) return []
    throw new Error(error.message)
  }
  const bronnen = (data ?? []) as LeadBron[]
  return Promise.all(bronnen.map(async (b) => {
    const [recent, alle] = await Promise.all([
      admin.from('lead_bron_rijen').select('naam, status, opdracht_id, lead_op, fout').eq('bron_id', b.id).order('created_at', { ascending: false }).limit(12),
      admin.from('lead_bron_rijen').select('status').eq('bron_id', b.id).limit(5000),
    ])
    stopBijLeesfout(recent, alle)
    const telling: Record<string, number> = {}
    for (const r of (alle.data ?? []) as { status: string }[]) telling[r.status] = (telling[r.status] ?? 0) + 1
    return {
      id: b.id, naam: b.naam, link: `https://docs.google.com/spreadsheets/d/${b.sheet_id}/edit#gid=${b.tab_gid ?? 0}`,
      bedrijf: b.bedrijf, vanaf: b.vanaf, actief: b.actief, gekoppeld: !!b.refresh_token, account_email: b.account_email,
      laatst_gelezen_op: b.laatst_gelezen_op, laatste_fout: b.laatste_fout, rijen_gezien: b.rijen_gezien, telling,
      recent: (recent.data ?? []) as BronOverzicht['recent'],
    }
  }))
}

/** Meldingen: nieuwe leads die nog in Afspraak staan, en een blad dat niet (meer) leest. */
export async function leadMeldingen(admin: Admin): Promise<{ nieuw: { opdracht_id: string; naam: string | null; op: string }[]; probleem: { naam: string; tekst: string }[] }> {
  const sinds = new Date(Date.now() - 2 * 86_400_000).toISOString()
  const [{ data: rijen }, { data: bronnen }] = await Promise.all([
    admin.from('lead_bron_rijen').select('opdracht_id, naam, created_at').eq('status', 'kaart').gte('created_at', sinds).order('created_at', { ascending: false }).limit(30),
    admin.from('lead_bronnen').select('naam, actief, refresh_token, laatste_fout').eq('actief', true),
  ])
  const kandidaten = ((rijen ?? []) as { opdracht_id: string | null; naam: string | null; created_at: string }[]).filter((r) => r.opdracht_id)
  let nieuw: { opdracht_id: string; naam: string | null; op: string }[] = []
  if (kandidaten.length) {
    const { data: kaarten } = await admin.from('opdrachten').select('id, status').in('id', kandidaten.map((r) => r.opdracht_id as string))
    const open = new Set(((kaarten ?? []) as { id: string; status: string }[]).filter((k) => k.status === 'open').map((k) => k.id))
    nieuw = kandidaten.filter((r) => open.has(r.opdracht_id as string)).map((r) => ({ opdracht_id: r.opdracht_id as string, naam: r.naam, op: r.created_at }))
  }
  const probleem = ((bronnen ?? []) as { naam: string; refresh_token: string | null; laatste_fout: string | null }[])
    .filter((b) => !b.refresh_token || b.laatste_fout)
    .map((b) => ({ naam: b.naam, tekst: !b.refresh_token ? 'nog niet gekoppeld met Google' : String(b.laatste_fout) }))
  return { nieuw, probleem }
}
