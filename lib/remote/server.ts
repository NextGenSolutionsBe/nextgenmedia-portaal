import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { getStaffRow, getUserRole } from '@/lib/supabase/server'
import { leesActorNamen } from '@/lib/actor-namen'
import { logAudit } from '@/lib/audit'
import {
  CODE_GELDIG_MS, MAX_ACTIEVE_CODES, codeLeesbaar, isGeldigeCode, isMachineHash, isPlatform, isVersie, laptopStatus,
  maakCode, normaliseerCode, opschonenNaam, rechtenOk, vergelijkVersie,
  type ApparaatKaart, type LaptopStatus, type Platform, type RemoteOverzicht, type SessieFout, type SessieStart,
} from './model'
import { SIGNAAL, TIJD, kanaalVoor, type EindeReden, type Scherm } from './protocol'
import { ZEGEL_VANAF, metZegel } from './zegel'
import { nietTeLezen } from '@/lib/leesfout'

/**
 * Remote control op de server: koppelen, sessies, TURN, ontkoppelen, toegang,
 * downloads. Alles via de service role, gekeyd op de nagekeken gebruiker of
 * het nagekeken apparaat. Zie docs/remote-control.md.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any>

export class RemoteFout extends Error {
  constructor(message: string, public status = 400, public code: string = 'fout', public extra: Record<string, unknown> = {}) {
    super(message)
  }
}

export const BUCKET = 'remote-agent-releases'
const INSTELLING = 'remote_agent'
const APPARAAT_ROL = 'remote_apparaat'

// ── Wie vraagt het? ──────────────────────────────────────────────────────────

export type Ik = { id: string; email: string | null; admin: boolean; naam: string }

/** Admin, of actieve medewerker met de module remote. null = geen toegang. */
export async function wieBenIk(user: User): Promise<Ik | null> {
  const rol = await getUserRole(user.id)
  const admin = rol === 'admin'
  let naamStaff: string | null = null
  if (!admin) {
    const staff = await getStaffRow(user.id)
    if (!staff || staff.active === false) return null
    if (!(staff.permissions ?? []).includes('remote')) return null
    naamStaff = staff.name ?? null
  }
  const meta = (user.user_metadata ?? {}) as { full_name?: string; name?: string }
  const naam = (meta.full_name || meta.name || naamStaff || (user.email ?? '').split('@')[0] || 'Onbekend').trim()
  return { id: user.id, email: user.email ?? null, admin, naam }
}

/** Teamleden die remote control kunnen gebruiken (voor toegang delen en namen). */
export async function teamLeden(admin: Db): Promise<{ id: string; naam: string }[]> {
  const [rollen, staff] = await Promise.all([
    admin.from('user_roles').select('user_id').eq('role', 'admin'),
    admin.from('staff_members').select('auth_user_id, name, active, permissions'),
  ])
  const ids = new Set<string>(((rollen.data ?? []) as { user_id: string }[]).map((r) => r.user_id))
  const staffNaam = new Map<string, string>()
  for (const s of (staff.data ?? []) as { auth_user_id: string | null; name: string | null; active: boolean | null; permissions: string[] | null }[]) {
    if (!s.auth_user_id || s.active === false) continue
    if (s.name) staffNaam.set(s.auth_user_id, s.name)
    if ((s.permissions ?? []).includes('remote')) ids.add(s.auth_user_id)
  }
  const namen = await leesActorNamen(admin, [...ids])
  return [...ids]
    .map((id) => ({ id, naam: staffNaam.get(id) || namen[id]?.naam || 'Onbekend' }))
    .filter((l) => !namen[l.id]?.gedeeld)
    .sort((a, b) => a.naam.localeCompare(b.naam, 'nl'))
}

async function namenVan(admin: Db, ids: string[]): Promise<Record<string, string>> {
  const uniek = [...new Set(ids.filter(Boolean))]
  if (!uniek.length) return {}
  const [namen, staff] = await Promise.all([
    leesActorNamen(admin, uniek),
    admin.from('staff_members').select('auth_user_id, name').in('auth_user_id', uniek),
  ])
  const uit: Record<string, string> = {}
  for (const id of uniek) uit[id] = namen[id]?.naam ?? 'Onbekend'
  for (const s of (staff.data ?? []) as { auth_user_id: string; name: string | null }[]) if (s.name) uit[s.auth_user_id] = s.name
  return uit
}

const voornaam = (naam: string) => naam.split(' ')[0] || naam

// ── Versies ──────────────────────────────────────────────────────────────────

export type ReleaseInfo = {
  nieuwste: string | null
  minimum: string | null
  mac?: { versie: string; installer: string; bestanden: string[]; op: string } | null
  windows?: { versie: string; installer: string; bestanden: string[]; op: string } | null
}

/** `streng`: lukt het lezen niet, dan een fout. Zonder antwoord weten we niet of er een minimumversie geldt. */
export async function leesRelease(admin: Db, streng = false): Promise<ReleaseInfo> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', INSTELLING).maybeSingle()
  if (error && streng) throw new RemoteFout('Even niet bereikbaar. Probeer opnieuw.', 503, 'tijdelijk')
  const v = ((data as { value?: unknown } | null)?.value ?? {}) as Partial<ReleaseInfo>
  return {
    nieuwste: isVersie(v.nieuwste) ? v.nieuwste : null,
    minimum: isVersie(v.minimum) ? v.minimum : null,
    mac: v.mac ?? null,
    windows: v.windows ?? null,
  }
}

// ── Opruimen (lui, bij elke lezing) ──────────────────────────────────────────

/**
 * Een aanvraag die na 60 s nog niet verbonden is, is mislukt. Een verbonden
 * sessie van een laptop die al 2 minuten geen heartbeat stuurde, is gestopt.
 */
export async function ruimSessiesOp(admin: Db, apparaatIds?: string[]): Promise<void> {
  const grens = new Date(Date.now() - TIJD.aanvraagGeldigMs).toISOString()
  let q = admin.from('remote_sessies').update({ status: 'mislukt', beeindigd_op: new Date().toISOString(), einde_reden: 'niet_verbonden' })
    .eq('status', 'aangevraagd').lt('gestart_op', grens)
  if (apparaatIds) q = q.in('apparaat_id', apparaatIds)
  await q
  let v = admin.from('remote_sessies').select('id, apparaat_id').eq('status', 'verbonden')
  if (apparaatIds) v = v.in('apparaat_id', apparaatIds)
  const { data: verbonden } = await v
  const lijst = (verbonden ?? []) as { id: string; apparaat_id: string }[]
  if (!lijst.length) return
  const { data: app } = await admin.from('remote_apparaten').select('id, laatst_gezien, ingetrokken_op').in('id', [...new Set(lijst.map((s) => s.apparaat_id))])
  const dood = new Set(((app ?? []) as { id: string; laatst_gezien: string | null; ingetrokken_op: string | null }[])
    .filter((a) => a.ingetrokken_op || !a.laatst_gezien || Date.now() - Date.parse(a.laatst_gezien) > 120_000).map((a) => a.id))
  const weg = lijst.filter((s) => dood.has(s.apparaat_id)).map((s) => s.id)
  if (weg.length) {
    await admin.from('remote_sessies').update({ status: 'beeindigd', beeindigd_op: new Date().toISOString(), einde_reden: 'offline' })
      .in('id', weg).eq('status', 'verbonden')
  }
}

// ── Overzicht ────────────────────────────────────────────────────────────────

type ApparaatRij = {
  id: string; eigenaar_id: string; naam: string; platform: Platform; os_versie: string | null; agent_versie: string | null
  schermen: unknown; remote_aan: boolean; vergrendeld: boolean; rechten: unknown; laatst_gezien: string | null; gekoppeld_op: string
  apparaat_user_id: string | null; ingetrokken_op: string | null
}
type SessieRij = {
  id: string; apparaat_id: string; gebruiker_id: string; gebruiker_naam: string | null; status: string
  gestart_op: string; verbonden_op: string | null; beeindigd_op: string | null; einde_reden: string | null
  verbindingstype: string | null; statistieken: unknown; ip?: string | null
}

const APPARAAT_VELDEN = 'id, eigenaar_id, naam, platform, os_versie, agent_versie, schermen, remote_aan, vergrendeld, rechten, laatst_gezien, gekoppeld_op, apparaat_user_id, ingetrokken_op'

function schermenUit(v: unknown): Scherm[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, 8).flatMap((s) => {
    if (!s || typeof s !== 'object') return []
    const x = s as Record<string, unknown>
    if (typeof x.id !== 'string') return []
    return [{
      id: x.id.slice(0, 40), naam: typeof x.naam === 'string' ? x.naam.slice(0, 60) : 'Scherm',
      breedte: Number(x.breedte) || 0, hoogte: Number(x.hoogte) || 0, schaal: Number(x.schaal) || 1, hoofd: x.hoofd === true,
    }]
  })
}

export async function laadOverzicht(admin: Db, ik: Ik, opts: { apparaat?: string } = {}): Promise<RemoteOverzicht> {
  const toegangQ = await admin.from('remote_toegang').select('apparaat_id').eq('gebruiker_id', ik.id)
  const gedeeld = ((toegangQ.data ?? []) as { apparaat_id: string }[]).map((t) => t.apparaat_id)

  let q = admin.from('remote_apparaten').select(APPARAAT_VELDEN).is('ingetrokken_op', null).order('gekoppeld_op', { ascending: true })
  if (opts.apparaat) q = q.eq('id', opts.apparaat)
  if (!ik.admin) {
    // Wie geen admin is, ziet enkel eigen laptops en wat met hem gedeeld werd.
    q = gedeeld.length ? q.or(`eigenaar_id.eq.${ik.id},id.in.(${gedeeld.join(',')})`) : q.eq('eigenaar_id', ik.id)
  }
  const [{ data: rijen }, release, team] = await Promise.all([q, leesRelease(admin), teamLeden(admin)])
  const apparaten = (rijen ?? []) as ApparaatRij[]
  const ids = apparaten.map((a) => a.id)

  if (ids.length) await ruimSessiesOp(admin, ids)
  const [sessiesQ, toegangAlleQ] = await Promise.all([
    ids.length ? admin.from('remote_sessies').select('id, apparaat_id, gebruiker_id, gebruiker_naam, status, gestart_op, verbonden_op')
      .in('apparaat_id', ids).in('status', ['aangevraagd', 'verbonden']) : Promise.resolve({ data: [] }),
    ids.length ? admin.from('remote_toegang').select('apparaat_id, gebruiker_id').in('apparaat_id', ids) : Promise.resolve({ data: [] }),
  ])
  const sessies = new Map(((sessiesQ.data ?? []) as SessieRij[]).map((s) => [s.apparaat_id, s]))
  const toegangAlle = (toegangAlleQ.data ?? []) as { apparaat_id: string; gebruiker_id: string }[]
  const namen = await namenVan(admin, [...apparaten.map((a) => a.eigenaar_id), ...toegangAlle.map((t) => t.gebruiker_id)])
  const gedeeldSet = new Set(gedeeld)

  const kaarten: ApparaatKaart[] = apparaten.map((a) => {
    const eigen = a.eigenaar_id === ik.id
    const s = sessies.get(a.id) ?? null
    const rechten = (a.rechten && typeof a.rechten === 'object' ? a.rechten : null) as ApparaatKaart['rechten']
    const status: LaptopStatus = laptopStatus(
      { laatst_gezien: a.laatst_gezien, remote_aan: a.remote_aan, vergrendeld: a.vergrendeld, rechten, agent_versie: a.agent_versie },
      { actieveSessie: !!s, minimumVersie: release.minimum },
    )
    return {
      id: a.id, naam: a.naam, platform: a.platform, os_versie: a.os_versie, agent_versie: a.agent_versie,
      laatst_gezien: a.laatst_gezien, gekoppeld_op: a.gekoppeld_op, remote_aan: a.remote_aan, vergrendeld: a.vergrendeld,
      rechten, schermen: schermenUit(a.schermen),
      eigenaar: { id: a.eigenaar_id, naam: namen[a.eigenaar_id] ?? 'Onbekend' },
      eigen,
      mag_overnemen: eigen || gedeeldSet.has(a.id),
      mag_beheren: eigen,
      sessie: s ? {
        id: s.id, gebruiker_id: s.gebruiker_id, gebruiker_naam: s.gebruiker_naam,
        status: s.status as 'aangevraagd' | 'verbonden', gestart_op: s.gestart_op, verbonden_op: s.verbonden_op,
      } : null,
      toegang: eigen ? toegangAlle.filter((t) => t.apparaat_id === a.id).map((t) => ({ gebruiker_id: t.gebruiker_id, naam: namen[t.gebruiker_id] ?? 'Onbekend' })) : [],
      status,
    }
  })
  // Eigen laptops eerst, dan per eigenaar.
  kaarten.sort((x, y) => (x.eigen === y.eigen ? x.eigenaar.naam.localeCompare(y.eigenaar.naam, 'nl') || x.naam.localeCompare(y.naam, 'nl') : x.eigen ? -1 : 1))
  return {
    ik: { id: ik.id, naam: ik.naam, admin: ik.admin },
    versie: { nieuwste: release.nieuwste, minimum: release.minimum },
    apparaten: kaarten,
    team: team.filter((t) => t.id !== ik.id),
  }
}

export async function sessieGeschiedenis(admin: Db, ik: Ik, apparaatId: string) {
  const { data: a, error: aFout } = await admin.from('remote_apparaten').select('id, eigenaar_id').eq('id', apparaatId).maybeSingle()
  nietTeLezen(aFout)
  if (!a) throw new RemoteFout('Laptop niet gevonden', 404, 'niet_gevonden')
  const eigen = (a as { eigenaar_id: string }).eigenaar_id === ik.id
  let q = admin.from('remote_sessies').select('id, gebruiker_id, gebruiker_naam, status, gestart_op, verbonden_op, beeindigd_op, einde_reden, verbindingstype')
    .eq('apparaat_id', apparaatId).order('gestart_op', { ascending: false }).limit(40)
  if (!eigen) q = q.eq('gebruiker_id', ik.id)
  const { data } = await q
  return (data ?? []) as SessieRij[]
}

// ── Koppelcodes ──────────────────────────────────────────────────────────────

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

export async function maakKoppelcode(admin: Db, ik: Ik): Promise<{ code: string; leesbaar: string; id: string; verloopt_op: string; link: string }> {
  const nu = new Date()
  const { count, error: telFout } = await admin.from('remote_koppelcodes').select('code_hash', { count: 'exact', head: true })
    .eq('eigenaar_id', ik.id).is('gebruikt_op', null).gt('verloopt_op', nu.toISOString())
  if (telFout) throw new RemoteFout('Kon geen code maken. Probeer opnieuw.', 503, 'tijdelijk')
  if ((count ?? 0) >= MAX_ACTIEVE_CODES) {
    throw new RemoteFout('Je hebt al 3 codes die nog lopen. Gebruik er een of wacht 10 minuten.', 429, 'te_veel_codes')
  }
  for (let poging = 0; poging < 3; poging++) {
    const code = maakCode(randomBytes(8))
    const hash = sha256(code)
    const verloopt = new Date(nu.getTime() + CODE_GELDIG_MS).toISOString()
    const { error } = await admin.from('remote_koppelcodes').insert({ code_hash: hash, eigenaar_id: ik.id, verloopt_op: verloopt })
    if (!error) {
      return { code, leesbaar: codeLeesbaar(code), id: hash.slice(0, 24), verloopt_op: verloopt, link: `ngm-remote://koppel?code=${codeLeesbaar(code)}` }
    }
  }
  throw new RemoteFout('Kon geen code maken. Probeer opnieuw.', 500)
}

/** Is de code (eerste 24 tekens van de hash) al gebruikt? Enkel voor de eigenaar. */
export async function koppelcodeStand(admin: Db, ik: Ik, id: string) {
  if (!/^[0-9a-f]{24}$/.test(id)) throw new RemoteFout('Onbekende code', 400)
  const { data } = await admin.from('remote_koppelcodes').select('code_hash, verloopt_op, gebruikt_op, apparaat_id')
    .eq('eigenaar_id', ik.id).like('code_hash', `${id}%`).limit(1).maybeSingle()
  const r = data as { verloopt_op: string; gebruikt_op: string | null; apparaat_id: string | null } | null
  if (!r) throw new RemoteFout('Onbekende code', 404)
  let apparaat: { id: string; naam: string; online: boolean } | null = null
  if (r.apparaat_id) {
    const { data: a } = await admin.from('remote_apparaten').select('id, naam, laatst_gezien').eq('id', r.apparaat_id).maybeSingle()
    const x = a as { id: string; naam: string; laatst_gezien: string | null } | null
    if (x) apparaat = { id: x.id, naam: x.naam, online: !!x.laatst_gezien && Date.now() - Date.parse(x.laatst_gezien) < TIJD.offlineNaMs }
  }
  return { gebruikt: !!r.gebruikt_op, verlopen: !r.gebruikt_op && Date.parse(r.verloopt_op) < Date.now(), apparaat }
}

// ── Koppelen (door de agent, met de code) ────────────────────────────────────

export type KoppelInvoer = {
  code: unknown; naam: unknown; platform: unknown; os_versie: unknown; agent_versie: unknown; schermen: unknown; machine_id: unknown
}

const apparaatEmail = (id: string) => `remote-${id}@apparaten.nextgenmedia.be`
const nieuwWachtwoord = () => randomBytes(48).toString('base64url')

/**
 * Het nieuwe account kon niet aan de laptop gehangen worden: dan doet het niets, en met hetzelfde
 * adres kan er nooit meer een gemaakt worden. Dus weer weg (met de rij, als die er net bij kwam).
 */
async function koppelenMislukt(admin: Db, userId: string, nieuweRij?: string): Promise<never> {
  await admin.auth.admin.deleteUser(userId).catch(() => null)
  if (nieuweRij) await admin.from('remote_apparaten').delete().eq('id', nieuweRij)
  throw new RemoteFout('Koppelen mislukt. Probeer opnieuw.', 500)
}

export async function koppel(admin: Db, invoer: KoppelInvoer, ip: string | null) {
  const code = normaliseerCode(invoer.code)
  if (!isGeldigeCode(code)) throw new RemoteFout('Die code klopt niet. Kijk ze na in de app.', 400, 'code_fout')
  const platform = invoer.platform
  if (!isPlatform(platform)) throw new RemoteFout('Onbekend besturingssysteem', 400)
  if (!isMachineHash(invoer.machine_id)) throw new RemoteFout('Deze computer kon niet herkend worden', 400)
  const machine = invoer.machine_id
  const naam = opschonenNaam(invoer.naam) ?? (platform === 'mac' ? 'Mac' : 'Windows-laptop')
  const osVersie = opschonenNaam(invoer.os_versie, 80)
  const agentVersie = isVersie(invoer.agent_versie) ? invoer.agent_versie : null
  const schermen = schermenUit(invoer.schermen)

  const hash = sha256(code)
  const { data: codeRij } = await admin.from('remote_koppelcodes').select('code_hash, eigenaar_id, verloopt_op, gebruikt_op, pogingen')
    .eq('code_hash', hash).maybeSingle()
  const c = codeRij as { eigenaar_id: string; verloopt_op: string; gebruikt_op: string | null; pogingen: number } | null
  if (!c || c.gebruikt_op || Date.parse(c.verloopt_op) < Date.now() || c.pogingen >= 5) {
    throw new RemoteFout('Die code is niet (meer) geldig. Maak een nieuwe in de app.', 400, 'code_fout')
  }
  // De eigenaar moet nog bij het team horen.
  const { data: team } = await admin.rpc('remote_is_team', { p_uid: c.eigenaar_id })
  if (team !== true) throw new RemoteFout('Dit account kan geen laptops koppelen.', 403, 'geen_team')

  // Eén computer, één account.
  const { data: bestaand } = await admin.from('remote_apparaten').select('id, eigenaar_id, apparaat_user_id')
    .eq('machine_hash', machine).is('ingetrokken_op', null).maybeSingle()
  const b = bestaand as { id: string; eigenaar_id: string; apparaat_user_id: string | null } | null
  if (b && b.eigenaar_id !== c.eigenaar_id) {
    await admin.from('remote_koppelcodes').update({ pogingen: c.pogingen + 1 }).eq('code_hash', hash)
    const namen = await namenVan(admin, [b.eigenaar_id])
    const wie = namen[b.eigenaar_id] ?? 'iemand anders'
    await logAudit({ action: 'remote.koppel_geweigerd', entityType: 'remote_apparaat', entityId: b.id, summary: `Computer is al gekoppeld aan ${wie}`, actorUserId: c.eigenaar_id, ip })
    throw new RemoteFout(`Deze computer is al gekoppeld aan ${wie}. Die moet hem eerst ontkoppelen.`, 409, 'al_gekoppeld', { eigenaar_naam: voornaam(wie) })
  }

  // De code eenmalig opeisen (twee tegelijk = één).
  const { data: opgeeist } = await admin.from('remote_koppelcodes').update({ gebruikt_op: new Date().toISOString() })
    .eq('code_hash', hash).is('gebruikt_op', null).select('code_hash')
  if (!opgeeist || !(opgeeist as unknown[]).length) throw new RemoteFout('Die code is net gebruikt. Maak een nieuwe in de app.', 400, 'code_fout')

  const wachtwoord = nieuwWachtwoord()
  let apparaatId: string
  let opnieuw = false
  if (b) {
    // Dezelfde eigenaar koppelt opnieuw (nieuwe installatie): zelfde laptop, nieuwe inloggegevens.
    opnieuw = true
    apparaatId = b.id
    let userId = b.apparaat_user_id
    if (userId) {
      const { error } = await admin.auth.admin.updateUserById(userId, { password: wachtwoord, app_metadata: { rol: APPARAAT_ROL, apparaat_id: apparaatId } })
      if (error) userId = null
    }
    if (!userId) {
      const { data: u, error } = await admin.auth.admin.createUser({
        email: apparaatEmail(apparaatId), password: wachtwoord, email_confirm: true,
        app_metadata: { rol: APPARAAT_ROL, apparaat_id: apparaatId }, user_metadata: { full_name: `Laptop: ${naam}` },
      })
      if (error || !u.user) throw new RemoteFout('Koppelen mislukt. Probeer opnieuw.', 500)
      userId = u.user.id
    }
    const { error: koppelFout } = await admin.from('remote_apparaten').update({
      apparaat_user_id: userId, naam, platform, os_versie: osVersie, agent_versie: agentVersie, schermen, gekoppeld_op: new Date().toISOString(),
    }).eq('id', apparaatId)
    if (koppelFout && userId !== b.apparaat_user_id) await koppelenMislukt(admin, userId)
  } else {
    const { data: nieuw, error } = await admin.from('remote_apparaten').insert({
      eigenaar_id: c.eigenaar_id, machine_hash: machine, naam, platform, os_versie: osVersie, agent_versie: agentVersie, schermen,
    }).select('id').single()
    if (error || !nieuw) {
      // Unieke index op machine_hash: net tegelijk gekoppeld.
      throw new RemoteFout('Deze computer is net gekoppeld. Kijk het na in de app.', 409, 'al_gekoppeld')
    }
    apparaatId = (nieuw as { id: string }).id
    const { data: u, error: uFout } = await admin.auth.admin.createUser({
      email: apparaatEmail(apparaatId), password: wachtwoord, email_confirm: true,
      app_metadata: { rol: APPARAAT_ROL, apparaat_id: apparaatId }, user_metadata: { full_name: `Laptop: ${naam}` },
    })
    if (uFout || !u.user) {
      await admin.from('remote_apparaten').delete().eq('id', apparaatId)
      throw new RemoteFout('Koppelen mislukt. Probeer opnieuw.', 500)
    }
    const { error: koppelFout } = await admin.from('remote_apparaten').update({ apparaat_user_id: u.user.id }).eq('id', apparaatId)
    if (koppelFout) await koppelenMislukt(admin, u.user.id, apparaatId)
  }
  await admin.from('remote_koppelcodes').update({ apparaat_id: apparaatId }).eq('code_hash', hash)

  const namen = await namenVan(admin, [c.eigenaar_id])
  await logAudit({
    action: 'remote.koppel', entityType: 'remote_apparaat', entityId: apparaatId,
    summary: `${naam} (${platform === 'mac' ? 'Mac' : 'Windows'}) gekoppeld aan ${namen[c.eigenaar_id] ?? 'onbekend'}${opnieuw ? ' (opnieuw)' : ''}`,
    actorUserId: c.eigenaar_id, metadata: { platform, agent_versie: agentVersie, opnieuw }, ip,
  })
  return {
    apparaat_id: apparaatId,
    naam,
    eigenaar_naam: voornaam(namen[c.eigenaar_id] ?? ''),
    email: apparaatEmail(apparaatId),
    wachtwoord,
    supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    supabase_key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  }
}

// ── Het apparaat achter een token ────────────────────────────────────────────

export type Apparaat = { id: string; eigenaar_id: string; naam: string; apparaat_user_id: string }

/** Kijkt de Bearer-token van de agent na bij Supabase Auth. */
export async function apparaatUitVerzoek(admin: Db, req: Request): Promise<Apparaat> {
  const h = req.headers.get('authorization') ?? ''
  const token = h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : ''
  if (!token || token.length > 4000) throw new RemoteFout('Niet ingelogd', 401, 'geen_token')
  const { data, error } = await admin.auth.getUser(token)
  const u = data?.user
  if (error || !u) {
    // Een storing is geen ontkoppeling: de agent wist zijn gegevens op zo'n antwoord.
    const e = error as { code?: string; status?: number } | null
    if (e?.code === 'user_not_found') throw new RemoteFout('Deze laptop is ontkoppeld', 403, 'ingetrokken')
    if (e && (!e.status || e.status >= 500 || e.status === 429)) throw new RemoteFout('Even niet bereikbaar', 503, 'tijdelijk')
    throw new RemoteFout('Niet ingelogd', 401, 'geen_token')
  }
  const meta = (u.app_metadata ?? {}) as { rol?: string; apparaat_id?: string }
  if (meta.rol !== APPARAAT_ROL || !meta.apparaat_id) throw new RemoteFout('Geen toegang', 403)
  const { data: a, error: leesFout } = await admin.from('remote_apparaten').select('id, eigenaar_id, naam, apparaat_user_id')
    .eq('id', meta.apparaat_id).eq('apparaat_user_id', u.id).is('ingetrokken_op', null).maybeSingle()
  if (leesFout) throw new RemoteFout('Even niet bereikbaar', 503, 'tijdelijk')
  if (!a) throw new RemoteFout('Deze laptop is ontkoppeld', 403, 'ingetrokken')
  return a as Apparaat
}

// ── TURN (Cloudflare Realtime) ───────────────────────────────────────────────

const STUN: SessieStart['ice_servers'] = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]

/** Verse, kortlevende TURN-gegevens (2 uur). Zonder sleutel: enkel STUN. */
export async function iceServers(): Promise<{ ice_servers: SessieStart['ice_servers']; relay: boolean }> {
  const id = process.env.CLOUDFLARE_TURN_KEY_ID
  const token = process.env.CLOUDFLARE_TURN_KEY_API_TOKEN
  if (!id || !token) return { ice_servers: STUN, relay: false }
  try {
    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 7200 }),
      signal: AbortSignal.timeout(5000),
      cache: 'no-store',
    })
    if (!res.ok) return { ice_servers: STUN, relay: false }
    const j = await res.json() as { iceServers?: { urls: string | string[]; username?: string; credential?: string }[] }
    // Browsers weigeren poort 53 (Cloudflare raadt aan die eruit te halen).
    const lijst = (j.iceServers ?? []).map((s) => ({
      ...s,
      urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)),
    })).filter((s) => s.urls.length)
    if (!lijst.length) return { ice_servers: STUN, relay: false }
    return { ice_servers: lijst, relay: lijst.some((s) => (s.urls as string[]).some((u) => u.startsWith('turn'))) }
  } catch {
    return { ice_servers: STUN, relay: false }
  }
}

// ── Berichten op het kanaal vanuit de server ─────────────────────────────────

/** Broadcast via de Realtime REST-API met de service role (omzeilt RLS, enkel hier). Mislukt het, dan nog één keer. */
export async function zendOpKanaal(apparaatId: string, event: string, payload: Record<string, unknown>): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return
  for (let poging = 0; poging < 2; poging++) {
    try {
      const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ topic: kanaalVoor(apparaatId), event, payload, private: true }] }),
        signal: AbortSignal.timeout(2500),
      })
      if (res.ok) return
    } catch { /* de agent kijkt een lopende sessie ook zelf na in de databank */ }
  }
}

/** Stopbericht voor een sessie. `sleutel` ontbreekt zolang de kolom er niet is. */
async function zendStop(apparaatId: string, s: { id: string; sleutel?: string | null }, reden: EindeReden): Promise<void> {
  await zendOpKanaal(apparaatId, SIGNAAL.stop, await metZegel(s.sleutel ?? null, SIGNAAL.stop, { sessie_id: s.id, van: 'server', reden }))
}

// ── Sessies ──────────────────────────────────────────────────────────────────

const WEIGERING: Partial<Record<LaptopStatus, { code: SessieFout; tekst: string }>> = {
  offline: { code: 'offline', tekst: 'De laptop is uit of slaapt.' },
  gepauzeerd: { code: 'remote_uit', tekst: 'Remote control staat uit op de laptop.' },
  vergrendeld: { code: 'vergrendeld', tekst: 'De laptop is vergrendeld. Ontgrendel hem eerst.' },
  rechten_nodig: { code: 'rechten_nodig', tekst: 'Op de laptop ontbreken rechten. Open het menu van NGM Remote op de laptop.' },
  update_nodig: { code: 'update_nodig', tekst: 'De app op de laptop is te oud. Update hem eerst.' },
}

export async function startSessie(admin: Db, ik: Ik, apparaatId: string, ip: string | null): Promise<SessieStart> {
  const { data, error: leesFout } = await admin.from('remote_apparaten').select(APPARAAT_VELDEN).eq('id', apparaatId).is('ingetrokken_op', null).maybeSingle()
  nietTeLezen(leesFout)
  const a = data as ApparaatRij | null
  if (!a) throw new RemoteFout('Laptop niet gevonden', 404, 'geen_toegang')
  const eigen = a.eigenaar_id === ik.id
  if (!eigen) {
    const { data: t } = await admin.from('remote_toegang').select('apparaat_id').eq('apparaat_id', a.id).eq('gebruiker_id', ik.id).maybeSingle()
    if (!t) throw new RemoteFout('Je hebt geen toegang tot deze laptop.', 403, 'geen_toegang')
  }
  const release = await leesRelease(admin, true)
  const status = laptopStatus(
    { laatst_gezien: a.laatst_gezien, remote_aan: a.remote_aan, vergrendeld: a.vergrendeld, rechten: a.rechten as ApparaatKaart['rechten'], agent_versie: a.agent_versie },
    { minimumVersie: release.minimum },
  )
  const w = WEIGERING[status]
  if (w) throw new RemoteFout(w.tekst, 409, w.code)
  if (!rechtenOk(a.rechten as ApparaatKaart['rechten'])) throw new RemoteFout(WEIGERING.rechten_nodig!.tekst, 409, 'rechten_nodig')
  if (release.minimum && a.agent_versie && vergelijkVersie(a.agent_versie, release.minimum) < 0) throw new RemoteFout(WEIGERING.update_nodig!.tekst, 409, 'update_nodig')

  await ruimSessiesOp(admin, [a.id])
  // Alle kolommen: de sleutel bestaat pas na de migratie, en gaat nooit naar buiten.
  const { data: lopend } = await admin.from('remote_sessies').select('*')
    .eq('apparaat_id', a.id).in('status', ['aangevraagd', 'verbonden']).maybeSingle()
  const l = lopend as { id: string; gebruiker_id: string; gebruiker_naam: string | null; sleutel?: string | null } | null
  if (l) {
    if (!eigen) throw new RemoteFout(`${l.gebruiker_naam ?? 'Iemand'} gebruikt deze laptop nu.`, 409, 'bezet')
    await admin.from('remote_sessies').update({ status: 'beeindigd', beeindigd_op: new Date().toISOString(), einde_reden: 'overgenomen' satisfies EindeReden })
      .eq('id', l.id).in('status', ['aangevraagd', 'verbonden'])
    await zendStop(a.id, l, 'overgenomen')
    await logAudit({ action: 'remote.sessie_overgenomen', entityType: 'remote_sessie', entityId: l.id, summary: `${ik.naam} nam ${a.naam} over`, actorUserId: ik.id, actorEmail: ik.email, ip })
  }

  const rij: Record<string, unknown> = { apparaat_id: a.id, gebruiker_id: ik.id, gebruiker_naam: voornaam(ik.naam), status: 'aangevraagd', ip }
  let sleutel = a.agent_versie && vergelijkVersie(a.agent_versie, ZEGEL_VANAF) >= 0 ? randomBytes(32).toString('base64url') : null
  let { data: nieuw, error } = await admin.from('remote_sessies').insert(sleutel ? { ...rij, sleutel } : rij).select('id').single()
  if (error && sleutel && ['42703', 'PGRST204'].includes(String(error.code))) {
    sleutel = null
    ;({ data: nieuw, error } = await admin.from('remote_sessies').insert(rij).select('id').single())
  }
  if (error || !nieuw) throw new RemoteFout('Er loopt net een andere sessie. Probeer opnieuw.', 409, 'bezet')
  const sessieId = (nieuw as { id: string }).id
  const ice = await iceServers()
  await logAudit({
    action: 'remote.sessie_start', entityType: 'remote_sessie', entityId: sessieId,
    summary: `${ik.naam} start een sessie op ${a.naam}`, actorUserId: ik.id, actorEmail: ik.email,
    actorRole: ik.admin ? 'admin' : 'employee', metadata: { apparaat_id: a.id, eigen, relay_beschikbaar: ice.relay }, ip,
  })
  return { sessie_id: sessieId, kanaal: kanaalVoor(a.id), ice_servers: ice.ice_servers, relay: ice.relay, platform: a.platform, sleutel }
}

const STOP_REDENEN = new Set<EindeReden>(['gestopt_gsm', 'achtergrond', 'verbinding_weg', 'gestopt_eigenaar', 'niet_verbonden'])

/** Stoppen door wie de sessie startte, of door de eigenaar van de laptop. */
export async function stopSessie(admin: Db, ik: Ik, sessieId: string, reden: unknown, ip: string | null) {
  const { data, error: leesFout } = await admin.from('remote_sessies').select('*').eq('id', sessieId).maybeSingle()
  nietTeLezen(leesFout)
  const s = data as (SessieRij & { sleutel?: string | null }) | null
  if (!s) throw new RemoteFout('Sessie niet gevonden', 404)
  let eigenaar = false
  if (s.gebruiker_id !== ik.id) {
    const { data: a } = await admin.from('remote_apparaten').select('eigenaar_id').eq('id', s.apparaat_id).maybeSingle()
    eigenaar = (a as { eigenaar_id: string } | null)?.eigenaar_id === ik.id
    if (!eigenaar) throw new RemoteFout('Geen toegang', 403)
  }
  const r: EindeReden = eigenaar ? 'gestopt_eigenaar' : (typeof reden === 'string' && STOP_REDENEN.has(reden as EindeReden) ? reden as EindeReden : 'gestopt_gsm')
  if (s.status === 'aangevraagd' || s.status === 'verbonden') {
    const { error } = await admin.from('remote_sessies').update({ status: s.status === 'aangevraagd' ? 'mislukt' : 'beeindigd', beeindigd_op: new Date().toISOString(), einde_reden: r })
      .eq('id', s.id).in('status', ['aangevraagd', 'verbonden'])
    // Het bericht vertrekt altijd, maar enkel met de rij erbij stopt ze zeker: de laptop kijkt ze daar na.
    await zendStop(s.apparaat_id, s, r)
    if (error) throw new RemoteFout('Stoppen lukte niet. Probeer opnieuw.', 503, 'tijdelijk')
    const duur = s.verbonden_op ? Date.now() - Date.parse(s.verbonden_op) : 0
    await logAudit({
      action: 'remote.sessie_stop', entityType: 'remote_sessie', entityId: s.id,
      summary: `Sessie gestopt (${r})`, actorUserId: ik.id, actorEmail: ik.email,
      metadata: { apparaat_id: s.apparaat_id, duur_s: Math.round(duur / 1000), verbindingstype: s.verbindingstype, reden: r }, ip,
    })
  }
  return { ok: true }
}

/** Verse TURN-gegevens voor een lopende sessie, voor de gsm of de laptop van die sessie. */
export async function turnVoorSessie(admin: Db, sessieId: string, wie: { gebruiker?: string; apparaat?: string }) {
  if (!/^[0-9a-f-]{36}$/i.test(sessieId)) throw new RemoteFout('Onbekende sessie', 400)
  const { data, error: leesFout } = await admin.from('remote_sessies').select('id, apparaat_id, gebruiker_id, status').eq('id', sessieId).maybeSingle()
  nietTeLezen(leesFout)
  const s = data as { apparaat_id: string; gebruiker_id: string; status: string } | null
  if (!s || !['aangevraagd', 'verbonden'].includes(s.status)) throw new RemoteFout('Deze sessie loopt niet meer', 404, 'sessie_weg')
  if (wie.gebruiker && s.gebruiker_id !== wie.gebruiker) throw new RemoteFout('Geen toegang', 403)
  if (wie.apparaat && s.apparaat_id !== wie.apparaat) throw new RemoteFout('Geen toegang', 403)
  const ice = await iceServers()
  return { ice_servers: ice.ice_servers, relay: ice.relay }
}

// ── Beheer door de eigenaar ──────────────────────────────────────────────────

async function eigenApparaat(admin: Db, ik: Ik, id: string): Promise<ApparaatRij> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new RemoteFout('Onbekende laptop', 400)
  const { data, error: leesFout } = await admin.from('remote_apparaten').select(APPARAAT_VELDEN).eq('id', id).is('ingetrokken_op', null).maybeSingle()
  nietTeLezen(leesFout)
  const a = data as ApparaatRij | null
  if (!a) throw new RemoteFout('Laptop niet gevonden', 404)
  if (a.eigenaar_id !== ik.id) throw new RemoteFout('Enkel de eigenaar kan dit.', 403)
  return a
}

export async function hernoem(admin: Db, ik: Ik, id: string, naam: unknown) {
  const a = await eigenApparaat(admin, ik, id)
  const n = opschonenNaam(naam)
  if (!n) throw new RemoteFout('Geef een naam', 400)
  const { error } = await admin.from('remote_apparaten').update({ naam: n }).eq('id', a.id)
  if (error) throw new RemoteFout('Bewaren lukte niet. Probeer opnieuw.', 503, 'tijdelijk')
  return { ok: true, naam: n }
}

/** Ontkoppelen: laptop ingetrokken, sessie gestopt, technisch account weg, agent wist zijn gegevens. */
export async function ontkoppel(admin: Db, a: { id: string; naam: string; apparaat_user_id: string | null; eigenaar_id: string }, door: { id: string | null; email?: string | null; via: 'app' | 'agent' }, ip: string | null) {
  const nu = new Date().toISOString()
  const { data: gedaan, error } = await admin.from('remote_apparaten').update({ ingetrokken_op: nu, ingetrokken_door: door.id })
    .eq('id', a.id).is('ingetrokken_op', null).select('id')
  if (error) throw new RemoteFout('Ontkoppelen lukte niet. Probeer opnieuw.', 503, 'tijdelijk')
  if (!gedaan || !(gedaan as unknown[]).length) return { ok: true }
  const { data: lopend } = await admin.from('remote_sessies').update({ status: 'beeindigd', beeindigd_op: nu, einde_reden: 'ontkoppeld' })
    .eq('apparaat_id', a.id).in('status', ['aangevraagd', 'verbonden']).select('*')
  for (const s of (lopend ?? []) as { id: string; sleutel?: string | null }[]) await zendStop(a.id, s, 'ontkoppeld')
  await zendOpKanaal(a.id, SIGNAAL.ingetrokken, { apparaat_id: a.id, van: 'server' })
  await admin.from('remote_toegang').delete().eq('apparaat_id', a.id)
  if (a.apparaat_user_id) {
    try { await admin.auth.admin.deleteUser(a.apparaat_user_id) } catch { /* rij is al ingetrokken: het account kan niets meer */ }
  }
  await logAudit({
    action: 'remote.ontkoppel', entityType: 'remote_apparaat', entityId: a.id,
    summary: `${a.naam} ontkoppeld (${door.via === 'agent' ? 'op de laptop' : 'in de app'})`,
    actorUserId: door.id ?? a.eigenaar_id, actorEmail: door.email ?? null, metadata: { via: door.via }, ip,
  })
  return { ok: true }
}

export async function ontkoppelDoorEigenaar(admin: Db, ik: Ik, id: string, ip: string | null) {
  const a = await eigenApparaat(admin, ik, id)
  return ontkoppel(admin, a, { id: ik.id, email: ik.email, via: 'app' }, ip)
}

/**
 * De lopende sessies van iemand stoppen: zijn toegang tot één laptop is weg, of (zonder
 * laptop) hij mag niets meer overnemen. Mislukt het, dan houdt dat de rest nooit tegen (false).
 */
export async function stopSessiesVan(admin: Db, gebruikerId: string, apparaatId?: string): Promise<boolean> {
  try {
    let q = admin.from('remote_sessies').update({ status: 'beeindigd', beeindigd_op: new Date().toISOString(), einde_reden: 'gestopt_eigenaar' })
      .eq('gebruiker_id', gebruikerId).in('status', ['aangevraagd', 'verbonden'])
    if (apparaatId) q = q.eq('apparaat_id', apparaatId)
    const { data, error } = await q.select('*')
    if (error) throw new Error(error.message)
    for (const s of (data ?? []) as { id: string; apparaat_id: string; sleutel?: string | null }[]) await zendStop(s.apparaat_id, s, 'gestopt_eigenaar')
    return true
  } catch (e) { console.error('[remote] sessies stoppen', (e as Error).message); return false }
}

export async function zetToegang(admin: Db, ik: Ik, id: string, gebruikerId: unknown, actie: unknown, ip: string | null) {
  const a = await eigenApparaat(admin, ik, id)
  if (typeof gebruikerId !== 'string' || !/^[0-9a-f-]{36}$/i.test(gebruikerId)) throw new RemoteFout('Kies een teamlid', 400)
  if (gebruikerId === ik.id) throw new RemoteFout('Je hebt zelf al toegang', 400)
  let gestopt = true
  if (actie === 'geef') {
    const team = await teamLeden(admin)
    if (!team.some((t) => t.id === gebruikerId)) throw new RemoteFout('Enkel teamleden met Remote control', 400)
    const { error } = await admin.from('remote_toegang').upsert({ apparaat_id: a.id, gebruiker_id: gebruikerId, toegekend_door: ik.id }, { onConflict: 'apparaat_id,gebruiker_id' })
    if (error) throw new RemoteFout('Toegang geven lukte niet. Probeer opnieuw.', 503, 'tijdelijk')
  } else if (actie === 'neem') {
    const { error } = await admin.from('remote_toegang').delete().eq('apparaat_id', a.id).eq('gebruiker_id', gebruikerId)
    if (error) throw new RemoteFout('Toegang intrekken lukte niet. Probeer opnieuw.', 503, 'tijdelijk')
    // Loopt er een sessie van die persoon, dan stopt ze.
    gestopt = await stopSessiesVan(admin, gebruikerId, a.id)
  } else {
    throw new RemoteFout('Onbekende actie', 400)
  }
  const namen = await namenVan(admin, [gebruikerId])
  await logAudit({
    action: actie === 'geef' ? 'remote.toegang_gegeven' : 'remote.toegang_ingetrokken', entityType: 'remote_apparaat', entityId: a.id,
    summary: `${actie === 'geef' ? 'Toegang gegeven aan' : 'Toegang ingetrokken voor'} ${namen[gebruikerId]} op ${a.naam}`,
    actorUserId: ik.id, actorEmail: ik.email, metadata: { gebruiker_id: gebruikerId }, ip,
  })
  if (!gestopt) throw new RemoteFout('De toegang is weg, maar een lopende sessie stoppen lukte niet. Klik nog eens.', 503, 'tijdelijk')
  return { ok: true }
}

// ── Downloads en updates ─────────────────────────────────────────────────────

export async function downloadLink(admin: Db, ik: Ik, platform: unknown, ip: string | null) {
  if (!isPlatform(platform)) throw new RemoteFout('Kies Mac of Windows', 400)
  const release = await leesRelease(admin)
  const r = release[platform]
  if (!r?.installer) throw new RemoteFout('Er is nog geen installer voor ' + (platform === 'mac' ? 'Mac' : 'Windows') + '.', 404, 'geen_release')
  const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(`${r.versie}/${r.installer}`, 300, { download: r.installer })
  if (error || !data?.signedUrl) throw new RemoteFout('De installer kon niet geladen worden.', 500)
  await logAudit({ action: 'remote.download', entityType: 'remote_release', entityId: null, summary: `Installer ${platform} ${r.versie} gedownload`, actorUserId: ik.id, actorEmail: ik.email, metadata: { platform, versie: r.versie }, ip })
  return { url: data.signedUrl, naam: r.installer, versie: r.versie }
}

const BESTANDSNAAM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/

/** Een bestand uit de feed van electron-updater: yml als tekst, de rest als korte link. */
export async function updateBestand(admin: Db, naam: string): Promise<{ yml: string } | { url: string }> {
  if (!BESTANDSNAAM.test(naam)) throw new RemoteFout('Niet gevonden', 404)
  const release = await leesRelease(admin)
  const kandidaten = [release.mac, release.windows].filter(Boolean) as NonNullable<ReleaseInfo['mac']>[]
  const r = naam === 'latest-mac.yml' ? release.mac : naam === 'latest.yml' ? release.windows : kandidaten.find((k) => k.bestanden.includes(naam))
  if (!r || !r.bestanden.includes(naam)) throw new RemoteFout('Niet gevonden', 404)
  const pad = `${r.versie}/${naam}`
  if (naam.endsWith('.yml')) {
    const { data, error } = await admin.storage.from(BUCKET).download(pad)
    if (error || !data) throw new RemoteFout('Niet gevonden', 404)
    return { yml: await data.text() }
  }
  const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(pad, 300)
  if (error || !data?.signedUrl) throw new RemoteFout('Niet gevonden', 404)
  return { url: data.signedUrl }
}

// ── Release vanuit GitHub Actions ────────────────────────────────────────────

const RELEASE_EXT = /\.(dmg|zip|exe|blockmap|yml)$/i

export function controleerBestanden(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length || v.length > 16) throw new RemoteFout('Geef de bestanden', 400)
  const lijst = v.map((x) => String(x))
  for (const n of lijst) if (!BESTANDSNAAM.test(n) || !RELEASE_EXT.test(n)) throw new RemoteFout(`Ongeldige bestandsnaam: ${n.slice(0, 60)}`, 400)
  return [...new Set(lijst)]
}

export async function releaseUploads(admin: Db, versie: unknown, platform: unknown, bestanden: unknown) {
  if (!isVersie(versie)) throw new RemoteFout('Ongeldige versie', 400)
  if (!isPlatform(platform)) throw new RemoteFout('Ongeldig platform', 400)
  const lijst = controleerBestanden(bestanden)
  const uploads: { naam: string; url: string }[] = []
  for (const naam of lijst) {
    const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(`${versie}/${naam}`, { upsert: true })
    if (error || !data?.signedUrl) throw new RemoteFout(`Geen uploadlink voor ${naam}`, 500)
    uploads.push({ naam, url: data.signedUrl })
  }
  return { uploads }
}

export async function releaseKlaar(admin: Db, versie: unknown, platform: unknown, installer: unknown, bestanden: unknown, door: string) {
  if (!isVersie(versie)) throw new RemoteFout('Ongeldige versie', 400)
  if (!isPlatform(platform)) throw new RemoteFout('Ongeldig platform', 400)
  const lijst = controleerBestanden(bestanden)
  if (typeof installer !== 'string' || !lijst.includes(installer)) throw new RemoteFout('De installer staat niet in de bestanden', 400)
  const yml = platform === 'mac' ? 'latest-mac.yml' : 'latest.yml'
  if (!lijst.includes(yml)) throw new RemoteFout(`${yml} ontbreekt`, 400)
  const { data: opgeladen } = await admin.storage.from(BUCKET).list(versie, { limit: 100 })
  const aanwezig = new Set(((opgeladen ?? []) as { name: string }[]).map((f) => f.name))
  const mist = lijst.filter((n) => !aanwezig.has(n))
  if (mist.length) throw new RemoteFout(`Nog niet opgeladen: ${mist.join(', ').slice(0, 200)}`, 400)

  // Mac en Windows kunnen tegelijk klaar zijn: enkel schrijven op de stand die we lazen, anders opnieuw lezen.
  let bewaard = false
  for (let poging = 0; poging < 4 && !bewaard; poging++) {
    const { data, error: leesFout } = await admin.from('app_settings').select('value, updated_at').eq('key', INSTELLING).maybeSingle()
    if (leesFout) throw new RemoteFout('Kon de vorige versie niet lezen', 503)
    const rij = data as { value?: unknown; updated_at: string } | null
    const huidig = (rij?.value ?? {}) as Record<string, unknown>
    const nieuwste = isVersie(huidig.nieuwste) && vergelijkVersie(huidig.nieuwste, versie) > 0 ? huidig.nieuwste : versie
    const waarde = { ...huidig, nieuwste, [platform]: { versie, installer, bestanden: lijst, op: new Date().toISOString() } }
    const velden = { value: waarde, updated_at: new Date().toISOString(), updated_by_email: door }
    // updated_at gaat terug zoals het gelezen werd: een Date zou de microseconden verliezen.
    const { data: gedaan, error } = rij
      ? await admin.from('app_settings').update(velden).eq('key', INSTELLING).eq('updated_at', rij.updated_at).select('key')
      : await admin.from('app_settings').insert({ key: INSTELLING, ...velden }).select('key')
    bewaard = !error && !!(gedaan as unknown[] | null)?.length
  }
  if (!bewaard) throw new RemoteFout('Kon de versie niet bewaren', 500)
  await logAudit({ action: 'remote.release', entityType: 'remote_release', entityId: null, summary: `NGM Remote ${versie} voor ${platform} gepubliceerd`, actorEmail: door, metadata: { versie, platform, installer } })
  return { ok: true }
}
