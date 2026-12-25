import 'server-only'
import { waitUntil } from '@vercel/functions'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { alleRijen } from '@/lib/alle-rijen'
import { appPersonen, kiesPersoon, maakAppTaak, notitieBijAppTaak, type AppPersoon } from '@/lib/agenda/app-taken-server'
import {
  AKKOORD_SOORTEN, BRON_PREFIX, DOOR_APP, SLOT, deadlineUur, euro, lijstTekst, maandNaam, planAkkoordTaken, taakBeschrijving, taakTitel,
  vandaagBrussel, vingerafdruk, type AkkoordItem, type AkkoordSoort, type BestaandeTaak, type Plan,
} from '@/lib/agenda/akkoord-taken'
import { nieuweBeschrijving } from '@/lib/agenda/eigen-tekst'
import { VENNOTEN, VENNOTEN_SLEUTEL, leesVennoten, type Vennoot, type VennotenInstelling } from '@/lib/vesting-akkoord'
import { tekenStandVoor } from '@/lib/regels-akkoord'
import { laadVestingRegels } from '@/lib/vesting-regels-server'
import { laadVestingData } from '@/lib/vesting-data-server'
import { laadVennotenData, type VennotenData } from '@/lib/vennoot-uitgaven-server'
import { extraTekst, openAkkoorden, tekenStand, terugkerendTekst, uitgaveTekst } from '@/lib/vennoot-uitgaven'
import { algemeneTeTekenen, tegentekenContracten } from '@/lib/te-tekenen-server'
import { wieTekentTegen } from '@/lib/contracten/verantwoordelijke'
import { wieMoetNog } from '@/lib/algemene-contracten/model'
import { tegentekenSleutel } from '@/lib/contracten/tegenhandtekening-server'
import { aankoopRegels } from '@/lib/aankopen/goedkeuring-server'
import { goedkeurderVan } from '@/lib/werking/medewerkers'

/**
 * Akkoorden en handtekeningen → Agenda (10 dec 2026). Leest per soort wat op
 * Marco, Bram of Chiara wacht en zet het als privétaak in hun agenda, op de dag
 * dat het binnenkwam. Regels in akkoord-taken.ts. Loopt na elke wijziging
 * (op de achtergrond, enkel de soorten die het raakt) en om het kwartier in de
 * planner. Lukt het lezen van een soort niet, dan blijven die taken onaangeroerd.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; auth: any }

const nu = () => new Date().toISOString()
/** Hoogstens zoveel taken maken of bijwerken per ronde (de rest volgt de volgende keer). */
const MAX_PER_RONDE = 40
/** Taken van langer geleden spelen geen rol meer (wat nog wacht, krijgt dan een nieuwe taak). */
const TERUG_DAGEN = 400

type Ctx = { admin: Admin; personen: AppPersoon[]; vennoten: VennotenInstelling; vennotenData?: Promise<VennotenData> }

const VERWIJZING = { uitgaven: '/admin/vennoten?akkoord=1', aankopen: '/admin/purchases', verlof: '/admin/personeel?tab=beslissen', vesting: '/admin/vesting?tekenen=1' }
const PER: Record<string, string> = { maand: 'per maand', kwartaal: 'per kwartaal', jaar: 'per jaar' }

function persoonVanVennoot(c: Ctx, k: Vennoot): string | null {
  for (const u of c.vennoten[k].user_ids) { const p = kiesPersoon(c.personen, { userId: u }); if (p) return p }
  return kiesPersoon(c.personen, { naam: c.vennoten[k].naam })
}
const voornaam = (c: Ctx, k: Vennoot) => c.vennoten[k].naam.trim().split(/\s+/)[0] || k
// `streng` in deze lezers: een mislukte lezing mag nooit lijken op "alles getekend". Dan blijft het soort onaangeroerd.
const vennotenData = (c: Ctx) => (c.vennotenData ??= laadVennotenData(c.admin as never, null, { streng: true }))

// ── Wat wacht er, per soort ─────────────────────────────────────────────────

async function uitgaven(c: Ctx): Promise<AkkoordItem[]> {
  const d = await vennotenData(c)
  const uit: AkkoordItem[] = []
  for (const k of VENNOTEN) {
    const persoonId = persoonVanVennoot(c, k)
    if (!persoonId) continue
    const open = openAkkoorden(d, k)
    for (const u of open.uitgaven) {
      const voor = u.verdeling && Object.keys(u.verdeling).length > 1 ? (Object.keys(u.verdeling) as Vennoot[]) : [u.vennoot]
      uit.push({ sleutel: `uitgave:${u.id}:${vingerafdruk(uitgaveTekst(u))}`, soort: 'uitgaven', persoonId, href: VERWIJZING.uitgaven, label: `${u.omschrijving}, ${euro(u.bedrag)} voor ${lijstTekst(voor.map((v) => voornaam(c, v)))}` })
    }
    for (const e of open.extras) {
      uit.push({ sleutel: `extra:${e.id}:${vingerafdruk(extraTekst(e))}`, soort: 'uitgaven', persoonId, href: VERWIJZING.uitgaven, label: e.soort === 'vanaf'
        ? `budget vanaf ${maandNaam(e.maand)}, ${euro(e.bedrag)} per maand voor ${lijstTekst(e.vennoten.map((v) => voornaam(c, v)))}`
        : `extra budget ${maandNaam(e.maand)}, ${euro(e.bedrag)} voor ${lijstTekst(e.vennoten.map((v) => voornaam(c, v)))}` })
    }
    for (const t of open.terugkerend) {
      uit.push({ sleutel: `terugkerend:${t.id}:${vingerafdruk(terugkerendTekst(t))}`, soort: 'uitgaven', persoonId, href: VERWIJZING.uitgaven, label: `${t.omschrijving}, ${euro(t.bedrag)} ${PER[t.frequentie] ?? ''} voor ${voornaam(c, t.vennoot)}`.trim() })
    }
  }
  return uit
}

async function regels(c: Ctx): Promise<AkkoordItem[]> {
  const [vesting, d] = await Promise.all([laadVestingRegels(c.admin as never, null, { streng: true }), vennotenData(c)])
  const uit: AkkoordItem[] = []
  if (vesting.versie) {
    const stand = tekenStandVoor('vesting', vesting.versie, vesting.handtekeningen)
    for (const k of VENNOTEN) {
      const persoonId = !stand[k] ? persoonVanVennoot(c, k) : null
      if (persoonId) uit.push({ sleutel: `regels_vesting:${vesting.versie.versie}`, soort: 'regels', persoonId, href: '/admin/vesting?regels=1', label: `Regels vesting tekenen (versie ${vesting.versie.versie})` })
    }
  }
  if (d.regels) {
    const stand = tekenStand(d.regels, d.handtekeningen)
    for (const k of VENNOTEN) {
      const persoonId = !stand[k] ? persoonVanVennoot(c, k) : null
      if (persoonId) uit.push({ sleutel: `regels_vennoten:${d.regels.versie}`, soort: 'regels', persoonId, href: '/admin/vennoten?regels=1', label: `Regels uitgaven vennoten tekenen (versie ${d.regels.versie})` })
    }
  }
  return uit
}

async function vesting(c: Ctx): Promise<AkkoordItem[]> {
  const data = await laadVestingData(c.admin as never, { streng: true })
  const kaarten = [
    ...Array.from(data.akkoordContract.entries()).map(([id, a]) => ({ id, a, onderwerp: 'contract' })),
    ...Array.from(data.akkoordWam.entries()).map(([id, a]) => ({ id, a, onderwerp: 'wam' })),
    ...Array.from(data.akkoordRegistratie.entries()).map(([id, a]) => ({ id, a, onderwerp: String(a.inhoud.soort) })),
  ]
  const label = (x: (typeof kaarten)[number]): string => {
    const i = x.a.inhoud
    if (i.soort === 'contract') return [i.klant, i.contract].filter(Boolean).join(', ') || `contract ${i.nr}`
    if (i.soort === 'wam') return `WAM-contract ${i.nr} ${i.klant}`.trim()
    return `${i.soort === 'inkomst' ? 'inkomst' : 'kost'} ${i.omschrijving}, ${euro(i.bedrag)}`
  }
  const uit: AkkoordItem[] = []
  for (const k of VENNOTEN) {
    const persoonId = persoonVanVennoot(c, k)
    if (!persoonId) continue
    for (const x of kaarten) {
      if (x.a.stand.per[k].stand === 'getekend') continue
      uit.push({ sleutel: `vesting:${x.onderwerp}:${x.id}:${vingerafdruk(x.a.tekst)}`, soort: 'vesting', persoonId, href: VERWIJZING.vesting, label: label(x) })
    }
  }
  return uit
}

async function tegentekenen(c: Ctx): Promise<AkkoordItem[]> {
  const contracten = await tegentekenContracten(c.admin as never)
  if (!contracten.length) return []
  // Heeft de verantwoordelijke al de taak "Contract tegentekenen – klant" (bij het tekenen van de klant gemaakt)? Dan niet nog eens.
  const sleutels = new Map(contracten.map((x) => [tegentekenSleutel(x.id), x.id]))
  const { data: bestaand, error } = await c.admin.from('opdracht_taken').select('aanvraag_sleutel, persoon_id').in('aanvraag_sleutel', [...sleutels.keys()])
  if (error) throw new Error(error.message)
  const alTaak = new Set(((bestaand ?? []) as { aanvraag_sleutel: string; persoon_id: string | null }[])
    .filter((r) => r.persoon_id).map((r) => `${sleutels.get(r.aanvraag_sleutel)}|${r.persoon_id}`))
  const uit: AkkoordItem[] = []
  for (const x of contracten) {
    for (const wie of wieTekentTegen(x.verantwoordelijke)) {
      const persoonId = kiesPersoon(c.personen, { naam: wie })
      if (!persoonId || alTaak.has(`${x.id}|${persoonId}`)) continue
      uit.push({ sleutel: `tegentekenen:${x.id}`, soort: 'tegentekenen', persoonId, href: `/admin/contracts/${x.id}/tegentekenen?van=${wie}`, label: [x.klant, x.titel].filter(Boolean).join(', ') })
    }
  }
  return uit
}

async function bibliotheek(c: Ctx): Promise<AkkoordItem[]> {
  const rijen = await algemeneTeTekenen(c.admin as never)
  const uit: AkkoordItem[] = []
  for (const r of rijen) {
    const nog = wieMoetNog({ ons_nodig: r.ons_nodig ?? true, ondertekenaar: r.ondertekenaar, ons_tekenaars: r.ons_tekenaars, ons_handtekeningen: r.ons_handtekeningen, ons_getekend_op: r.ons_getekend_op ?? null, ons_getekend_door: r.ons_getekend_door ?? null, ons_zone: r.ons_zone ?? null })
    for (const wie of nog) {
      const persoonId = kiesPersoon(c.personen, { naam: wie })
      if (persoonId) uit.push({ sleutel: `bibliotheek:${r.id}`, soort: 'bibliotheek', persoonId, href: `/admin/algemene-contracten/${r.id}/tekenen`, label: [r.tegenpartij, r.titel].filter(Boolean).join(', ') })
    }
  }
  return uit
}

async function aankopen(c: Ctx): Promise<AkkoordItem[]> {
  const { data, error } = await c.admin.from('purchases').select('id, title, amount_excl, vat_pct, requester_user_id, requester_email, version')
    .eq('status', 'pending').is('deleted_at', null).limit(50)
  if (error) throw new Error(error.message)
  const rijen = (data ?? []) as { id: string; title: string | null; amount_excl: number | null; vat_pct: number | null; requester_user_id: string | null; requester_email: string | null; version: number | null }[]
  if (!rijen.length) return []
  const { data: besl, error: e2 } = await c.admin.from('purchase_approvals').select('purchase_id, approver_email, decision').in('purchase_id', rijen.map((r) => r.id))
  if (e2) throw new Error(e2.message)
  const beslist = new Set(((besl ?? []) as { purchase_id: string; approver_email: string | null; decision: string | null }[])
    .filter((b) => b.decision).map((b) => `${b.purchase_id}|${(b.approver_email ?? '').toLowerCase()}`))
  const uit: AkkoordItem[] = []
  for (const p of rijen) {
    const r = await aankoopRegels(c.admin, { userId: p.requester_user_id, email: p.requester_email }, { streng: true })
    const incl = Math.round((Number(p.amount_excl) || 0) * (1 + (Number(p.vat_pct) || 0) / 100) * 100) / 100
    for (const email of r.goedkeurders) {
      if (beslist.has(`${p.id}|${email}`)) continue
      const persoonId = kiesPersoon(c.personen, { email })
      if (persoonId) uit.push({ sleutel: `aankoop:${p.id}:${p.version ?? 1}`, soort: 'aankopen', persoonId, href: VERWIJZING.aankopen, label: `${p.title || 'Aankoop'}, ${euro(incl)} incl. btw` })
    }
  }
  return uit
}

async function verlof(c: Ctx): Promise<AkkoordItem[]> {
  const { data, error } = await c.admin.from('personeel_afwezigheid').select('id, personeel_id, van, tot, goedkeurder_user_id')
    .eq('soort', 'verlof').eq('status', 'aangevraagd').limit(100)
  if (error) throw new Error(error.message)
  const rijen = (data ?? []) as { id: string; personeel_id: string; van: string; tot: string; goedkeurder_user_id: string | null }[]
  if (!rijen.length) return []
  const { data: pers, error: e2 } = await c.admin.from('personeel').select('id, voornaam, achternaam, een_op_een_door, verlof_goedkeurder').in('id', [...new Set(rijen.map((r) => r.personeel_id))])
  if (e2) throw new Error(e2.message)
  const perId = new Map(((pers ?? []) as { id: string; voornaam: string | null; achternaam: string | null; een_op_een_door: string | null; verlof_goedkeurder: string | null }[]).map((p) => [p.id, p]))
  const dag = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })
  const alleVennoten = VENNOTEN.map((k) => persoonVanVennoot(c, k)).filter((x): x is string => !!x)
  const uit: AkkoordItem[] = []
  for (const r of rijen) {
    const p = perId.get(r.personeel_id)
    const g = (p ? goedkeurderVan(p) : null) ?? r.goedkeurder_user_id
    // De goedkeurder van de medewerker; zonder goedkeurder mag elke zaakvoerder (dan bij de drie).
    const wie = g ? [kiesPersoon(c.personen, { userId: g })].filter((x): x is string => !!x) : alleVennoten
    const naam = p ? [p.voornaam, p.achternaam].filter(Boolean).join(' ') : 'Medewerker'
    for (const persoonId of wie) uit.push({ sleutel: `verlof:${r.id}`, soort: 'verlof', persoonId, href: VERWIJZING.verlof, label: `${naam}, ${r.van === r.tot ? dag(r.van) : `${dag(r.van)} tot ${dag(r.tot)}`}` })
  }
  return uit
}

const LEZERS: Record<AkkoordSoort, (c: Ctx) => Promise<AkkoordItem[]>> = { uitgaven, aankopen, tegentekenen, bibliotheek, vesting, regels, verlof }

/** Wat wacht er, voor deze soorten. `gelukt` = de soorten die volledig gelezen konden worden. */
export async function verzamelAkkoorden(admin: Admin, soorten: readonly AkkoordSoort[]): Promise<{ items: AkkoordItem[]; gelukt: AkkoordSoort[]; mislukt: AkkoordSoort[] }> {
  const [{ data: inst, error }, personen] = await Promise.all([
    admin.from('app_settings').select('value').eq('key', VENNOTEN_SLEUTEL).maybeSingle(),
    appPersonen(admin).catch(() => []),
  ])
  // Zonder de personen of de koppeling van de vennoten zou er voor niemand iets wachten: dan blijft alles zoals het is.
  if (error || !personen.length) return { items: [], gelukt: [], mislukt: [...soorten] }
  const c: Ctx = { admin, personen, vennoten: leesVennoten((inst as { value?: unknown } | null)?.value) }
  const res = await Promise.all(soorten.map(async (s) => {
    try { return { s, items: await LEZERS[s](c), ok: true } } catch (e) {
      console.warn(`[akkoord-taken] ${s}:`, e instanceof Error ? e.message : e)
      return { s, items: [] as AkkoordItem[], ok: false }
    }
  }))
  return { items: res.flatMap((r) => r.items), gelukt: res.filter((r) => r.ok).map((r) => r.s), mislukt: res.filter((r) => !r.ok).map((r) => r.s) }
}

// ── De taken in de agenda ───────────────────────────────────────────────────

export type AkkoordTelling = { gemaakt: number; bijgewerkt: number; afgevinkt: number; heropend: number; mislukt: string[] }

export async function syncAkkoordTaken(admin: Admin, soorten: readonly AkkoordSoort[] = AKKOORD_SOORTEN, opties: { proef?: boolean } = {}): Promise<AkkoordTelling & { plan?: { ref: string; actie: string; titel: string; open: number }[] }> {
  const telling: AkkoordTelling = { gemaakt: 0, bijgewerkt: 0, afgevinkt: 0, heropend: 0, mislukt: [] }
  // Uit te zetten zonder nieuwe versie: app_settings `akkoord_taken` = { "aan": false }. Zonder rij staat het aan.
  if (!opties.proef) {
    const { data: inst, error } = await admin.from('app_settings').select('value').eq('key', 'akkoord_taken').maybeSingle()
    // Kan de schakelaar niet gelezen worden, dan deze ronde niets: ze kan uit staan.
    if (error) return { ...telling, mislukt: [...soorten] }
    if ((inst as { value?: { aan?: unknown } } | null)?.value?.aan === false) return telling
  }
  const vandaag = vandaagBrussel()
  const sinds = new Date(Date.now() - TERUG_DAGEN * 86_400_000).toISOString()

  type Rij = Gelezen & { id: string; bron_ref: string; status: string; afgerond_door: string | null; velden: BestaandeTaak['velden']; verwijderd_op: string | null }
  // Alle taken of een fout: met een half antwoord zou de app denken dat er nog geen taak is.
  const [alle, verzameld] = await Promise.all([
    alleRijen<Rij>((a, b) => admin.from('ag_items').select('id, bron_ref, status, afgerond_door, velden, verwijderd_op, beschrijving, updated_at')
      .like('bron_ref', `${BRON_PREFIX}%`).gte('created_at', sinds).order('id').range(a, b)),
    verzamelAkkoorden(admin, soorten),
  ])
  telling.mislukt = verzameld.mislukt
  const taken: BestaandeTaak[] = alle.map((r) => ({ id: r.id, bron_ref: r.bron_ref, status: r.status, afgerond_door: r.afgerond_door, verwijderd: !!r.verwijderd_op, velden: r.velden }))
  const gelezen = new Map<string, Gelezen>(alle.map((r) => [r.id, r]))

  const plannen = planAkkoordTaken(verzameld.items, taken, vandaag, verzameld.gelukt)
  if (opties.proef) {
    return { ...telling, plan: plannen.filter((p) => p.actie.soort !== 'niets').map((p) => ({ ref: p.ref, actie: p.actie.soort === 'werk_bij' ? (p.actie.sluit ? 'afvinken' : p.actie.heropen ? 'heropenen' : 'bijwerken') : p.actie.soort, titel: taakTitel(p.soort, p.stand.items, p.stand.open), open: p.stand.open.length })) }
  }

  let werk = 0
  for (const p of plannen) {
    if (p.actie.soort === 'niets') continue
    if (werk++ >= MAX_PER_RONDE) break
    try { await voerUit(admin, p, gelezen, telling) } catch (e) { console.warn('[akkoord-taken]', p.ref, e instanceof Error ? e.message : e) }
  }
  return telling
}

/** De taak zoals ze bij het begin van de ronde stond. */
type Gelezen = { beschrijving: string | null; updated_at: string }

async function voerUit(admin: Admin, p: Plan, gelezen: Map<string, Gelezen>, telling: AkkoordTelling): Promise<void> {
  const titel = taakTitel(p.soort, p.stand.items, p.stand.open)
  const tekst = taakBeschrijving(p.soort, p.stand.items, p.stand.open)
  if (p.actie.soort === 'maak') {
    await maakAppTaak(admin, {
      bron_ref: p.ref, titel, beschrijving: tekst, deadline: p.datum, deadline_uur: deadlineUur(),
      lijst: 'algemeen', toegewezen: [p.persoonId], gemaakt_door: DOOR_APP, prive: true,
      velden: { akkoord: p.stand },
    })
    telling.gemaakt++
    return
  }
  const b = p.bestaand, zoals = b && gelezen.get(b.id)
  if (!zoals || p.actie.soort !== 'werk_bij') return
  const was = b.velden?.akkoord
  const vorige = was?.items && was.open ? taakBeschrijving(p.soort, was.items, was.open) : null
  const patch: Record<string, unknown> = {
    titel, ...nieuweBeschrijving(tekst, zoals.beschrijving, SLOT, vorige),
    velden: { ...(b.velden ?? {}), akkoord: p.stand },
    in_app_gewijzigd_op: nu(), updated_at: nu(),
  }
  if (p.actie.sluit) { patch.status = 'klaar'; patch.afgerond_op = nu(); patch.afgerond_door = DOOR_APP }
  if (p.actie.heropen) { patch.status = 'open'; patch.afgerond_op = null; patch.afgerond_door = null }
  // Enkel als de taak nog is zoals ze gelezen werd: typte iemand er intussen iets bij (Dag afsluiten,
  // Nog nodig), dan volgt ze de volgende ronde, met die tekst erbij.
  const { data } = await admin.from('ag_items').update(patch).eq('id', b.id).eq('updated_at', zoals.updated_at).is('verwijderd_op', null).select('id')
  if (!data?.length) return
  if (p.actie.reden && (p.actie.sluit || p.actie.heropen)) await notitieBijAppTaak(admin, b.id, p.actie.reden)
  if (p.actie.sluit) telling.afgevinkt++
  else if (p.actie.heropen) telling.heropend++
  else telling.bijgewerkt++
}

// ── Na een wijziging ────────────────────────────────────────────────────────
// Eén ronde tegelijk per serverinstantie; wat intussen gevraagd wordt, volgt
// in één ronde erna (nooit tien na elkaar).
let bezig: Promise<void> | null = null
const wachtend = new Set<AkkoordSoort>()

function ronde(): Promise<void> {
  if (bezig) return bezig.then(() => (wachtend.size ? ronde() : undefined))
  bezig = (async () => {
    try {
      while (wachtend.size) {
        const soorten = [...wachtend]
        wachtend.clear()
        await syncAkkoordTaken(createAdminSupabaseClient() as unknown as Admin, soorten).catch((e) => console.error('[akkoord-taken]', e))
      }
    } finally { bezig = null }
  })()
  return bezig
}

/** Op de achtergrond, na het antwoord: de agenda volgt wat op een akkoord of handtekening wacht. */
export function naAkkoordWijziging(soorten: readonly AkkoordSoort[]): void {
  for (const s of soorten) wachtend.add(s)
  try { waitUntil(ronde()) } catch { void ronde() }
}

/** Een route-handler die na een geslaagde schrijfactie de agenda laat volgen. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function metAkkoordTaken<A extends any[]>(soorten: readonly AkkoordSoort[], handler: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const res = await handler(...args)
    if (res.ok) naAkkoordWijziging(soorten)
    return res
  }
}
