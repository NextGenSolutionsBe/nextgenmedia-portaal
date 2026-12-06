import 'server-only'
import { metricoolConfigured, mcSchrijf, ruweGeplandePosts } from '@/lib/metricool'
import { leesWerking } from '@/lib/werking/instellingen'
import {
  kiesConcept, doelMoment, alsTijdstip, netwerkenVan, inplanBody, conceptBody, datumVan, soortVan, verdeelNetwerken,
  MOET_TERUG, type AppPost, type McPost,
} from './metricool-plannen'

/**
 * Goedgekeurde posts inplannen in Metricool (werking versie 3, fase 7). De
 * scheduler (`/api/cron/metricool-plannen`, pg_cron elke 10 minuten) en de knop
 * "Nu inplannen" roepen `planRonde` op. Regels in `metricool-plannen.ts`.
 *
 * - Goedgekeurd (ook zonder reactie): het concept in Metricool wordt ingepland
 *   op de dag, het uur en de kanalen van de app; de post in de app wordt Ingepland.
 * - Dag of uur in de app veranderd na het inplannen: Metricool schuift mee.
 * - Niet meer goedgekeurd (terug naar concept of feedback): terug naar concept in Metricool.
 * - Lukt het niet, dan staat de reden op de post en meldt het belletje het.
 * Nooit een mail, nooit iets nieuws in Metricool: enkel de concepten die er al staan.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
type Rij = AppPost & {
  client_id: string; status: string
  metricool_post_id: string | null; metricool_uuid: string | null; metricool_status: string | null
  metricool_gepland_voor: string | null; metricool_poging_op: string | null
}

const KOLOMMEN = 'id, client_id, status, content_type, platform, platforms, planned_date, scheduled_date, planned_time, title, caption, body, metricool_post_id, metricool_uuid, metricool_status, metricool_gepland_voor, metricool_poging_op'
const nu = () => new Date().toISOString()
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const plusDagen = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const veilig = (s: string) => s.replace(/[A-Za-z0-9_-]{32,}/g, '…').slice(0, 300)

async function bewaar(admin: Admin, id: string, velden: Record<string, unknown>, alsStatus?: string) {
  let q = admin.from('social_content_items').update({ ...velden, metricool_poging_op: nu() }).eq('id', id)
  if (alsStatus) q = q.eq('status', alsStatus)
  await q
}

/** Moet deze post nu iets in Metricool? */
function teDoen(r: Rij, minuten: number, nuMs: number): 'plannen' | 'bijwerken' | 'terug' | null {
  const herprobeer = !r.metricool_poging_op || nuMs - Date.parse(r.metricool_poging_op) > minuten * 60_000
  const gepland = r.metricool_status === 'ingepland' || r.metricool_status === 'al_ingepland'
  if (r.status === 'approved' && !gepland) {
    if (!r.metricool_status || r.metricool_status === 'teruggezet') return 'plannen'
    if (['geen_concept', 'twijfel', 'fout'].includes(r.metricool_status) && herprobeer) return 'plannen'
    return null
  }
  if ((r.status === 'approved' || r.status === 'scheduled') && gepland && r.metricool_gepland_voor) {
    const dag = datumVan(r)
    const uur = (r.planned_time ?? '').slice(0, 5)
    const oud = r.metricool_gepland_voor
    const veranderd = (dag && dag !== oud.slice(0, 10)) || (/^\d{2}:\d{2}$/.test(uur) && uur !== oud.slice(11, 16))
    return veranderd ? 'bijwerken' : null
  }
  if ((MOET_TERUG as readonly string[]).includes(r.status) && r.metricool_status === 'ingepland') return 'terug'
  return null
}

export type RondeUitkomst = { bekeken: number; ingepland: number; bijgewerkt: number; teruggezet: number; problemen: number; overgeslagen?: string }

export async function planRonde(admin: Admin, opties: { itemIds?: string[]; maxKlanten?: number } = {}): Promise<RondeUitkomst> {
  const uit: RondeUitkomst = { bekeken: 0, ingepland: 0, bijgewerkt: 0, teruggezet: 0, problemen: 0 }
  const { data: ws } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  const inst = leesWerking(ws?.value).metricool
  if (!inst.inplannen && !opties.itemIds) return { ...uit, overgeslagen: 'Inplannen in Metricool staat uit (Instellingen → Werking).' }
  if (!metricoolConfigured()) return { ...uit, overgeslagen: 'Geen Metricool-sleutel op de server.' }

  const dag = vandaag()
  let q = admin.from('social_content_items').select(KOLOMMEN).limit(400)
  if (opties.itemIds?.length) q = q.in('id', opties.itemIds)
  else q = q.or('status.eq.approved,metricool_status.not.is.null').or(`planned_date.gte.${dag},scheduled_date.gte.${dag}`)
  const { data, error } = await q
  if (error) {
    if (/metricool_/.test(error.message)) return { ...uit, overgeslagen: 'De kolommen voor Metricool bestaan nog niet (migratie).' }
    throw new Error(error.message)
  }
  const nuMs = Date.now()
  const rijen = ((data ?? []) as Rij[]).filter((r) => { const d = datumVan(r); return !!d && d >= dag })
  const werk = rijen.map((r) => ({ r, wat: opties.itemIds ? (r.status === 'approved' || r.status === 'scheduled' ? (r.metricool_status === 'ingepland' || r.metricool_status === 'al_ingepland' ? 'bijwerken' : 'plannen') : teDoen(r, 30, nuMs)) : teDoen(r, 30, nuMs) }))
    .filter((x): x is { r: Rij; wat: 'plannen' | 'bijwerken' | 'terug' } => !!x.wat)
  uit.bekeken = werk.length
  if (!werk.length) return uit

  const klantIds = [...new Set(werk.map((x) => x.r.client_id))]
  const { data: kl } = await admin.from('clients').select('id, metricool_blog_id').in('id', klantIds)
  const blogVan = new Map(((kl ?? []) as { id: string; metricool_blog_id: string | null }[]).map((k) => [k.id, k.metricool_blog_id]))
  const perKlant = new Map<string, typeof werk>()
  for (const x of werk) perKlant.set(x.r.client_id, [...(perKlant.get(x.r.client_id) ?? []), x])

  let klanten = 0
  for (const [klant, lijst] of perKlant) {
    const blog = blogVan.get(klant)
    if (!blog) {
      for (const { r } of lijst) if (r.metricool_status !== 'geen_merk') await bewaar(admin, r.id, { metricool_status: 'geen_merk', metricool_fout: null })
      continue
    }
    if (++klanten > (opties.maxKlanten ?? 12)) break
    const data = lijst.map((x) => datumVan(x.r)!).sort()
    let posts: McPost[]
    try { posts = (await ruweGeplandePosts(blog, plusDagen(data[0], -7), plusDagen(data[data.length - 1], 7))) as McPost[] }
    catch (e) {
      for (const { r } of lijst) { uit.problemen++; await bewaar(admin, r.id, { metricool_status: 'fout', metricool_fout: veilig(`Metricool niet bereikbaar: ${e instanceof Error ? e.message : 'fout'}`) }) }
      continue
    }
    // Een concept dat al aan een andere post van de app hangt, kiest de app nooit opnieuw.
    const { data: gekoppeld } = await admin.from('social_content_items').select('id, metricool_uuid').eq('client_id', klant).not('metricool_uuid', 'is', null)
    const eigenIds = new Set(lijst.map((x) => x.r.id))
    const gebruikt = new Set<string>(((gekoppeld ?? []) as { id: string; metricool_uuid: string }[]).filter((g) => !eigenIds.has(g.id)).flatMap((g) => uuidsVan(g.metricool_uuid)))
    for (const { r, wat } of lijst) {
      const bewaard = uuidsVan(r.metricool_uuid)
      const eigen = posts.filter((p) => bewaard.includes(String(p.uuid)))
      if (wat === 'terug') {
        if (!eigen.length) { await bewaar(admin, r.id, { metricool_status: 'teruggezet', metricool_fout: 'De post staat niet meer in Metricool.' }); continue }
        let fout: string | null = null
        for (const p of eigen) {
          const res = await mcSchrijf('PUT', `/v2/scheduler/posts/${p.id}`, { blogId: blog }, conceptBody(p))
          if (!res.ok) fout = veilig(`Terugzetten mislukt (${res.status}): ${res.tekst}`)
        }
        if (fout) { uit.problemen++; await bewaar(admin, r.id, { metricool_fout: fout }) }
        else { uit.teruggezet++; await bewaar(admin, r.id, { metricool_status: 'teruggezet', metricool_fout: null }) }
        continue
      }
      let set = eigen
      let alIngepland = eigen.length ? eigen.every((p) => p.draft !== true) : false
      if (!set.length) {
        const keuze = kiesConcept(r, posts.filter((p) => !gebruikt.has(String(p.uuid))))
        if (!keuze.ok) { uit.problemen++; await bewaar(admin, r.id, { metricool_status: keuze.reden, metricool_fout: keuze.uitleg }); continue }
        set = keuze.posts; alIngepland = keuze.alIngepland
      }
      for (const p of set) gebruikt.add(String(p.uuid))
      const uuids = set.map((p) => String(p.uuid)).join(',')
      const moment = doelMoment(r, set[0], inst.standaard_uur)
      if (!moment) { uit.problemen++; await bewaar(admin, r.id, { metricool_status: 'geen_concept', metricool_fout: 'De post heeft geen datum in de app.' }); continue }
      if (alsTijdstip(moment) < nuMs + inst.min_minuten_vooraf * 60_000) {
        uit.problemen++; await bewaar(admin, r.id, { metricool_status: 'te_laat', metricool_fout: 'Het moment is voorbij of te dichtbij om nog in te plannen.', metricool_uuid: uuids, metricool_post_id: String(set[0].id) }); continue
      }
      const verdeling = verdeelNetwerken(set, netwerkenVan(r))
      const zelfde = alIngepland && set.every((p, i) => {
        const nw = verdeling[i]
        const huidige = (p.providers ?? []).map((x) => x.network).sort().join(',')
        return p.publicationDate?.dateTime?.slice(0, 16) === moment.slice(0, 16) && (!nw || [...nw].sort().join(',') === huidige)
      })
      if (zelfde) {
        await bewaar(admin, r.id, { metricool_status: 'al_ingepland', metricool_post_id: String(set[0].id), metricool_uuid: uuids, metricool_gepland_voor: moment, metricool_fout: null })
        if (r.status === 'approved') await bewaar(admin, r.id, { status: 'scheduled' }, 'approved')
        continue
      }
      let fout: string | null = null
      const gelukt: string[] = []
      const netwerkenAlles: string[] = []
      for (const [i, p] of set.entries()) {
        const nw = verdeling[i]
        if (!nw) continue // dit concept hoort bij een kanaal dat de app niet vraagt: laten zoals het is
        const plan = inplanBody(p, moment, nw)
        if (!plan.ok) { fout = plan.uitleg; continue }
        const res = await mcSchrijf('PUT', `/v2/scheduler/posts/${p.id}`, { blogId: blog }, plan.body)
        if (!res.ok) { fout = veilig(`Metricool weigerde (${res.status}): ${res.tekst}`); continue }
        gelukt.push(nieuwId(res.json) ?? String(p.id)); netwerkenAlles.push(...plan.netwerken)
      }
      if (!gelukt.length) { uit.problemen++; await bewaar(admin, r.id, { metricool_status: 'fout', metricool_fout: fout ?? 'Niets om in te plannen.', metricool_uuid: uuids, metricool_post_id: String(set[0].id) }); continue }
      if (wat === 'bijwerken') uit.bijgewerkt++; else uit.ingepland++
      await bewaar(admin, r.id, {
        metricool_status: fout ? 'fout' : 'ingepland', metricool_post_id: gelukt.join(','), metricool_uuid: uuids,
        metricool_gepland_voor: moment, metricool_netwerken: netwerkenAlles, metricool_fout: fout ? `Deels ingepland. ${fout}` : null,
      })
      if (r.status === 'approved') await bewaar(admin, r.id, { status: 'scheduled' }, 'approved')
    }
  }
  return uit
}

/** De uuid's van de posts in Metricool die bij een post van de app horen (komma's). */
const uuidsVan = (v: string | null | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)

function nieuwId(json: unknown): string | null {
  const d = (json as { data?: { id?: unknown } } | null)?.data
  return d && (typeof d.id === 'number' || typeof d.id === 'string') ? String(d.id) : null
}

/** De concepten in Metricool rond de dag van een post, om er zelf één te kiezen. */
export async function conceptenVoor(admin: Admin, itemId: string): Promise<{ uuid: string; dag: string; uur: string; soort: string; concept: boolean; tekst: string; beeld: string | null; netwerken: string[] }[]> {
  const { data: r } = await admin.from('social_content_items').select(KOLOMMEN).eq('id', itemId).maybeSingle()
  if (!r) return []
  const { data: k } = await admin.from('clients').select('metricool_blog_id').eq('id', (r as Rij).client_id).maybeSingle()
  const blog = (k as { metricool_blog_id?: string | null } | null)?.metricool_blog_id
  const dag = datumVan(r as Rij)
  if (!blog || !dag || !metricoolConfigured()) return []
  const posts = (await ruweGeplandePosts(blog, plusDagen(dag, -7), plusDagen(dag, 7))) as McPost[]
  return posts.map((p) => ({
    uuid: String(p.uuid), dag: (p.publicationDate?.dateTime ?? '').slice(0, 10), uur: (p.publicationDate?.dateTime ?? '').slice(11, 16),
    soort: soortVan(p), concept: p.draft === true, tekst: (p.text ?? '').slice(0, 160),
    beeld: (p as { videoThumbnailUrl?: string }).videoThumbnailUrl ?? (p.media ?? []).find((m) => /\.(jpe?g|png|webp)$/i.test(m)) ?? null,
    netwerken: (p.providers ?? []).map((x) => x.network),
  })).sort((a, b) => (a.dag + a.uur).localeCompare(b.dag + b.uur))
}

/** Zelf het concept kiezen en meteen inplannen. */
export async function koppelEnPlan(admin: Admin, itemId: string, uuid: string): Promise<RondeUitkomst> {
  await admin.from('social_content_items').update({ metricool_uuid: uuid, metricool_status: null, metricool_fout: null, metricool_poging_op: null }).eq('id', itemId)
  return planRonde(admin, { itemIds: [itemId] })
}

/** Voor het belletje: goedgekeurde posts van de komende 14 dagen die niet ingepland raakten, per klant. */
export async function metricoolProblemen(admin: Admin): Promise<{ client_id: string; klant: string; aantal: number; eerste: string; reden: string }[]> {
  const dag = vandaag()
  const { data, error } = await admin.from('social_content_items').select('client_id, planned_date, scheduled_date, metricool_status, metricool_fout, clients(company_name)')
    .eq('status', 'approved').in('metricool_status', ['geen_concept', 'twijfel', 'fout', 'te_laat']).limit(300)
  if (error) return []
  const tot = plusDagen(dag, 14)
  const per = new Map<string, { client_id: string; klant: string; aantal: number; eerste: string; reden: string }>()
  for (const r of (data ?? []) as { client_id: string; planned_date: string | null; scheduled_date: string | null; metricool_fout: string | null; clients: { company_name?: string } | null }[]) {
    const d = (r.planned_date ?? r.scheduled_date ?? '').slice(0, 10)
    if (!d || d < dag || d > tot) continue
    const x = per.get(r.client_id) ?? { client_id: r.client_id, klant: r.clients?.company_name ?? 'Klant', aantal: 0, eerste: d, reden: r.metricool_fout ?? '' }
    x.aantal++; if (d < x.eerste) { x.eerste = d; x.reden = r.metricool_fout ?? x.reden }
    per.set(r.client_id, x)
  }
  return [...per.values()].sort((a, b) => a.eerste.localeCompare(b.eerste))
}
