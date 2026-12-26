import 'server-only'
import { listBrands, metricoolConfigured, mcSchrijf, ruweGeplandePosts } from '@/lib/metricool'
import { leesWerking } from '@/lib/werking/instellingen'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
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
  metricool_gepland_voor: string | null; metricool_netwerken: string[] | null; metricool_poging_op: string | null
  metricool_fout: string | null
}

const KOLOMMEN = 'id, client_id, status, content_type, platform, platforms, planned_date, scheduled_date, planned_time, title, caption, body, metricool_post_id, metricool_uuid, metricool_status, metricool_gepland_voor, metricool_netwerken, metricool_poging_op, metricool_fout'
const nu = () => new Date().toISOString()
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const plusDagen = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const veilig = (s: string) => s.replace(/[A-Za-z0-9_-]{32,}/g, '…').slice(0, 300)
/** Een ronde stopt ruim voor de limiet van de functie (60 s): wat niet meer paste, volgt later. */
const WERKTIJD_MS = 40_000

async function bewaar(admin: Admin, id: string, velden: Record<string, unknown>, alsStatus?: string) {
  const schrijf = () => {
    const q = admin.from('social_content_items').update({ ...velden, metricool_poging_op: nu() }).eq('id', id)
    return alsStatus ? q.eq('status', alsStatus) : q
  }
  // Raakt de stand niet bewaard, dan vergeet de app wat ze net in Metricool deed: nog één keer proberen.
  const fout = (await schrijf()).error && (await schrijf()).error
  if (fout) console.error('[metricool:bewaren]', fout.message)
}

/**
 * Vooraf opschrijven dat de app deze post zelf inplant: raakt de uitkomst straks niet bewaard, dan weet ze nog dat hij van
 * haar is en haalt ze hem bij feedback terug. Lukt dat niet, of begon een andere ronde er intussen aan: false, en dan niets doen.
 */
async function schrijfVooraf(admin: Admin, r: Rij, velden: Record<string, unknown>): Promise<boolean> {
  const q = admin.from('social_content_items').update({ ...velden, metricool_status: 'fout', metricool_poging_op: nu() }).eq('id', r.id)
  const { data, error } = await (r.metricool_poging_op ? q.eq('metricool_poging_op', r.metricool_poging_op) : q.is('metricool_poging_op', null)).select('id')
  if (error) console.error('[metricool:bewaren]', error.message)
  return !error && !!data?.length
}

/** Een post in Metricool aanpassen. Geen antwoord (te traag, netwerk) is status 0: hij kan dan toch aangepast zijn. */
const pasAan = (blog: string, p: McPost, body: McPost) => mcSchrijf('PUT', `/v2/scheduler/posts/${p.id}`, { blogId: blog }, body)
  .catch(() => ({ ok: false, status: 0, json: null as unknown, tekst: 'geen antwoord' }))

/** Terug naar concept; wat al concept is, blijft. Geeft de fout terug, of null als alles gelukt is. */
async function naarConcept(blog: string, posts: McPost[]): Promise<string | null> {
  let fout: string | null = null
  for (const p of posts) {
    if (p.draft === true) continue
    const res = await pasAan(blog, p, conceptBody(p))
    if (!res.ok) fout = veilig(`Terugzetten mislukt (${res.status}): ${res.tekst}`)
  }
  return fout
}

/**
 * Zette de app deze post zelf ingepland in Metricool? Ook als het bijwerken daarna mislukte of maar deels
 * lukte. Enkel de app vult de netwerken in: wat het team zelf inplande, haalt de app nooit terug.
 */
function vanOns(r: Pick<Rij, 'metricool_status' | 'metricool_gepland_voor' | 'metricool_netwerken'>): boolean {
  return r.metricool_status === 'ingepland'
    || (['fout', 'te_laat'].includes(r.metricool_status ?? '') && !!r.metricool_gepland_voor && !!r.metricool_netwerken?.length)
}

/** De dag in Metricool waarop de app de post inplande, zolang die nog moet komen. */
function oudeDag(r: Rij, dag: string): string | null {
  const d = (r.metricool_gepland_voor ?? '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= dag ? d : null
}
/** Heeft de post in de app geen dag meer die nog moet komen? */
const dagVoorbij = (r: Rij, dag: string) => { const d = datumVan(r); return !d || d < dag }

/** Moet deze post nu iets in Metricool? */
function teDoen(r: Rij, minuten: number, nuMs: number, dag: string, opVraag: boolean): 'plannen' | 'bijwerken' | 'terug' | null {
  const vraagtPlek = r.status === 'approved' || r.status === 'scheduled'
  // Verzet naar een dag die voorbij is: in Metricool mag hij dan ook niet meer op de oude dag verschijnen.
  if (vraagtPlek && dagVoorbij(r, dag)) return vanOns(r) && r.metricool_status !== 'te_laat' ? 'terug' : null
  if (vraagtPlek && opVraag) return r.metricool_status === 'ingepland' || r.metricool_status === 'al_ingepland' ? 'bijwerken' : 'plannen'
  const herprobeer = !r.metricool_poging_op || nuMs - Date.parse(r.metricool_poging_op) > minuten * 60_000
  const gepland = r.metricool_status === 'ingepland' || r.metricool_status === 'al_ingepland'
  if (r.status === 'approved' && !gepland) {
    if (!r.metricool_status || r.metricool_status === 'teruggezet') return 'plannen'
    if (['geen_concept', 'twijfel', 'fout', 'te_laat', 'geen_merk'].includes(r.metricool_status) && herprobeer) return 'plannen'
    return null
  }
  // Een ingeplande post waarvan het verschuiven te laat kwam of deels mislukte, schuift bij een nieuwe datum weer mee.
  const opnieuw = r.status === 'scheduled' && ['fout', 'te_laat'].includes(r.metricool_status ?? '') && herprobeer
  if ((r.status === 'approved' || r.status === 'scheduled') && (gepland || opnieuw) && r.metricool_gepland_voor) {
    // Weigerde Metricool het verschuiven, dan even wachten; bij een storing meteen de volgende ronde.
    if (r.metricool_fout && !/niet bereikbaar|\((0|5\d\d)\)/.test(r.metricool_fout) && !herprobeer) return null
    const nieuw = datumVan(r)
    const uur = (r.planned_time ?? '').slice(0, 5)
    const oud = r.metricool_gepland_voor
    const veranderd = (nieuw && nieuw !== oud.slice(0, 10)) || (/^\d{2}:\d{2}$/.test(uur) && uur !== oud.slice(11, 16))
    return veranderd ? 'bijwerken' : null
  }
  if ((MOET_TERUG as readonly string[]).includes(r.status) && vanOns(r)) return 'terug'
  return null
}

export type RondeUitkomst = { bekeken: number; ingepland: number; bijgewerkt: number; teruggezet: number; problemen: number; overgeslagen?: string }

/**
 * Zonder `itemIds`: de vaste ronde. Met: één post, na een goedkeuring of andere status (`vanzelf`) of met de knop.
 * Staat vanzelf inplannen uit, dan plant enkel de knop nog in; terug naar concept of verschuiven gebeurt altijd.
 */
export async function planRonde(admin: Admin, opties: { itemIds?: string[]; maxKlanten?: number; vanzelf?: boolean } = {}): Promise<RondeUitkomst> {
  const uit: RondeUitkomst = { bekeken: 0, ingepland: 0, bijgewerkt: 0, teruggezet: 0, problemen: 0 }
  const { data: ws, error: wsFout } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  if (wsFout) throw new Error(wsFout.message) // niet te lezen is geen "inplannen staat aan"
  const inst = leesWerking(ws?.value).metricool
  if (!inst.inplannen && !opties.itemIds) return { ...uit, overgeslagen: 'Inplannen in Metricool staat uit (Instellingen → Werking).' }
  if (!metricoolConfigured()) return { ...uit, overgeslagen: 'Geen Metricool-sleutel op de server.' }

  const dag = vandaag()
  let gelezen: Rij[]
  try {
    gelezen = opties.itemIds?.length
      ? await rijenBijIds<Rij>(opties.itemIds, (blok, a, b) => admin.from('social_content_items').select(KOLOMMEN).in('id', blok).order('id').range(a, b))
      : await alleRijen<Rij>((a, b) => admin.from('social_content_items').select(KOLOMMEN).or('status.eq.approved,metricool_status.not.is.null').or(`planned_date.gte.${dag},scheduled_date.gte.${dag},metricool_gepland_voor.gte.${dag}`).order('id').range(a, b))
  } catch (e) {
    if (/metricool_/.test(e instanceof Error ? e.message : '')) return { ...uit, overgeslagen: 'De kolommen voor Metricool bestaan nog niet (migratie).' }
    throw e
  }
  const nuMs = Date.now()
  // Wat het eerst moet verschijnen, komt eerst aan de beurt (een ronde doet hoogstens maxKlanten klanten).
  const wanneer = (r: Rij) => (dagVoorbij(r, dag) ? oudeDag(r, dag) : datumVan(r))
  const rijen = gelezen.filter((r) => !!wanneer(r) && (!dagVoorbij(r, dag) || vanOns(r))).sort((a, b) => wanneer(a)!.localeCompare(wanneer(b)!))
  const werk = rijen.map((r) => ({ r, wat: teDoen(r, 30, nuMs, dag, !!opties.itemIds) }))
    .filter((x): x is { r: Rij; wat: 'plannen' | 'bijwerken' | 'terug' } => !!x.wat && (inst.inplannen || !opties.vanzelf || x.wat !== 'plannen'))
  uit.bekeken = werk.length
  if (!werk.length) return uit

  const klantIds = [...new Set(werk.map((x) => x.r.client_id))]
  const { data: kl, error: klFout } = await admin.from('clients').select('id, metricool_blog_id').in('id', klantIds)
  if (klFout) throw new Error(klFout.message)
  const blogVan = new Map(((kl ?? []) as { id: string; metricool_blog_id: string | null }[]).map((k) => [k.id, k.metricool_blog_id]))
  const perKlant = new Map<string, typeof werk>()
  for (const x of werk) perKlant.set(x.r.client_id, [...(perKlant.get(x.r.client_id) ?? []), x])

  let klanten = 0
  for (const [klant, lijst] of perKlant) {
    const blog = blogVan.get(klant)
    if (!blog) {
      // Wat de app al inplande, houdt zijn stand: na het koppelen kan ze het dan nog terugzetten of verschuiven.
      for (const { r, wat } of lijst) await bewaar(admin, r.id, wat === 'plannen' && !vanOns(r) ? { metricool_status: 'geen_merk', metricool_fout: null } : { metricool_fout: 'De klant heeft geen Metricool-merk meer.' })
      continue
    }
    if (++klanten > (opties.maxKlanten ?? 12) || Date.now() - nuMs > WERKTIJD_MS) break
    // Ook rond het vorige moment kijken: een verplaatste post staat in Metricool nog op zijn oude dag.
    const data = lijst.flatMap(({ r }) => [wanneer(r)!, oudeDag(r, dag) ?? wanneer(r)!]).sort()
    let posts: McPost[]
    try { posts = (await ruweGeplandePosts(blog, plusDagen(data[0], -7), plusDagen(data[data.length - 1], 7))) as McPost[] }
    catch (e) {
      // Wat al ingepland staat, houdt zijn stand: anders vergeet de app dat ze het nog moet verschuiven of terugzetten.
      for (const { r, wat } of lijst) { uit.problemen++; await bewaar(admin, r.id, { ...(wat === 'plannen' ? { metricool_status: 'fout' } : {}), metricool_fout: veilig(`Metricool niet bereikbaar: ${e instanceof Error ? e.message : 'fout'}`) }) }
      continue
    }
    // Verzette het team de post in Metricool zelf ver weg, dan zoekt de app één keer ruimer voor ze zegt dat hij weg is.
    let ruim: McPost[] | null = null
    const zoekRuim = async () => (ruim ??= (await ruweGeplandePosts(blog, dag, plusDagen(data[data.length - 1], 90))) as McPost[])
    // Een concept dat al aan een andere post van de app hangt, kiest de app nooit opnieuw.
    const { data: gekoppeld, error: gkFout } = await admin.from('social_content_items').select('id, metricool_uuid').eq('client_id', klant).not('metricool_uuid', 'is', null)
    if (gkFout) { uit.problemen++; continue } // deze klant volgt de volgende ronde
    const eigenIds = new Set(lijst.map((x) => x.r.id))
    const gebruikt = new Set<string>(((gekoppeld ?? []) as { id: string; metricool_uuid: string }[]).filter((g) => !eigenIds.has(g.id)).flatMap((g) => uuidsVan(g.metricool_uuid)))
    for (const { r, wat } of lijst) {
      if (Date.now() - nuMs > WERKTIJD_MS) break
      const bewaard = uuidsVan(r.metricool_uuid)
      let eigen = posts.filter((p) => bewaard.includes(String(p.uuid)))
      if (!eigen.length && bewaard.length && vanOns(r)) {
        try { eigen = (await zoekRuim()).filter((p) => bewaard.includes(String(p.uuid))) }
        catch (e) { uit.problemen++; await bewaar(admin, r.id, { metricool_fout: veilig(`Metricool niet bereikbaar: ${e instanceof Error ? e.message : 'fout'}`) }); continue }
      }
      if (wat === 'terug') {
        // Nog goedgekeurd of ingepland in de app, maar de dag is voorbij: met een nieuwe dag plant de app hem opnieuw in.
        const voorbij = !(MOET_TERUG as readonly string[]).includes(r.status)
        if (!eigen.length) { await bewaar(admin, r.id, { metricool_status: voorbij ? 'te_laat' : 'teruggezet', metricool_fout: 'De post staat niet meer in Metricool.' }); continue }
        const fout = await naarConcept(blog, eigen)
        if (fout) { uit.problemen++; await bewaar(admin, r.id, { metricool_fout: fout }) }
        else { uit.teruggezet++; await bewaar(admin, r.id, voorbij ? { metricool_status: 'te_laat', metricool_fout: 'De dag in de app is voorbij. De post staat weer als concept in Metricool.' } : { metricool_status: 'teruggezet', metricool_fout: null }) }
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
        uit.problemen++
        // Stond hij al ingepland op een ander moment, dan mag hij daar ook niet meer verschijnen.
        const elders = vanOns(r) ? eigen.filter((p) => p.draft !== true && p.publicationDate?.dateTime?.slice(0, 16) !== moment.slice(0, 16)) : []
        const mislukt = await naarConcept(blog, elders)
        if (mislukt) { await bewaar(admin, r.id, { metricool_fout: mislukt }); continue }
        await bewaar(admin, r.id, { metricool_status: 'te_laat', metricool_fout: `Het moment is voorbij of te dichtbij om nog in te plannen.${elders.length ? ' De post staat weer als concept in Metricool.' : ''}`, metricool_uuid: uuids, metricool_post_id: String(set[0].id) }); continue
      }
      const verdeling = verdeelNetwerken(set, netwerkenVan(r))
      const zelfde = alIngepland && set.every((p, i) => {
        const nw = verdeling[i]
        const huidige = (p.providers ?? []).map((x) => x.network).sort().join(',')
        return p.publicationDate?.dateTime?.slice(0, 16) === moment.slice(0, 16) && (!nw || [...nw].sort().join(',') === huidige)
      })
      if (zelfde) {
        // Opnieuw lezen: een andere ronde (net goedgekeurd) kan de post intussen zelf ingepland hebben.
        const { data: vers, error: versFout } = await admin.from('social_content_items').select('metricool_status, metricool_gepland_voor, metricool_netwerken').eq('id', r.id).maybeSingle()
        if (versFout) { uit.problemen++; continue } // niet te lezen is niet "van het team": de volgende ronde kijkt opnieuw
        await bewaar(admin, r.id, { metricool_status: vanOns(r) || (vers && vanOns(vers)) ? 'ingepland' : 'al_ingepland', metricool_post_id: String(set[0].id), metricool_uuid: uuids, metricool_gepland_voor: moment, metricool_fout: null })
        if (r.status === 'approved') await bewaar(admin, r.id, { status: 'scheduled' }, 'approved')
        continue
      }
      if (wat === 'plannen' && !(await schrijfVooraf(admin, r, { metricool_uuid: uuids, metricool_gepland_voor: moment, metricool_netwerken: verdeling.flatMap((n) => n ?? []) }))) { uit.problemen++; continue }
      let fout: string | null = null
      const gelukt: string[] = []
      const netwerkenAlles: string[] = []
      const misschien: string[] = []
      for (const [i, p] of set.entries()) {
        const nw = verdeling[i]
        if (!nw) continue // dit concept hoort bij een kanaal dat de app niet vraagt: laten zoals het is
        const plan = inplanBody(p, moment, nw)
        if (!plan.ok) { fout = plan.uitleg; continue }
        const res = await pasAan(blog, p, plan.body)
        if (!res.ok) {
          fout = veilig(`Metricool ${res.status ? 'weigerde' : 'antwoordde niet'} (${res.status}): ${res.tekst}`)
          if (!res.status || res.status >= 500) misschien.push(...plan.netwerken)
          continue
        }
        gelukt.push(nieuwId(res.json) ?? String(p.id)); netwerkenAlles.push(...plan.netwerken)
      }
      // Zonder duidelijk antwoord kan de post toch ingepland staan. De app onthoudt dan dat zij het probeerde, zodat ze hem later nog terugzet.
      const poging = wat !== 'plannen' ? {} : misschien.length ? { metricool_gepland_voor: moment, metricool_netwerken: misschien }
        : { metricool_gepland_voor: r.metricool_gepland_voor, metricool_netwerken: r.metricool_netwerken } // geweigerd: wat vooraf opgeschreven werd, gaat eraf
      if (!gelukt.length) { uit.problemen++; await bewaar(admin, r.id, { ...(wat === 'plannen' ? { metricool_status: 'fout' } : {}), ...poging, metricool_fout: fout ?? 'Niets om in te plannen.', metricool_uuid: uuids, metricool_post_id: String(set[0].id) }); continue }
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

/**
 * Bestaat dit merk niet meer in Metricool? Enkel ja als Metricool de vraag duidelijk afwees en het merk ook niet
 * meer in de lijst van merken staat. Een storing of een verlopen token geeft geen lijst en telt dus nooit als weg:
 * dan staan de posts nog gewoon ingepland.
 */
async function merkIsWeg(e: unknown, blog: string): Promise<boolean> {
  if (!/→ 4(?!29)\d\d:|geen lijst van posts/.test(e instanceof Error ? e.message : '')) return false
  const merken = await listBrands().catch(() => [])
  return merken.length > 0 && !merken.some((m) => m.blogId === blog)
}

/**
 * Voor het verwijderen: wat de app zelf inplande en nog moet verschijnen, gaat eerst terug naar concept in
 * Metricool. Zonder rij in de app zou niemand die post nog tegenhouden. Geeft de posts terug waarvoor dat
 * niet lukte (of waar geen tijd meer voor was): die verwijder je niet, de rest wel.
 * `behalve`: deze post in Metricool blijft staan (zelf een ander concept kiezen).
 */
export async function haalTerugVoorVerwijderen(admin: Admin, ids: string[], behalve?: string): Promise<string[]> {
  if (!ids.length || !metricoolConfigured()) return []
  let rijen: Rij[]
  try {
    rijen = await rijenBijIds<Rij>(ids, (blok, a, b) => admin.from('social_content_items').select(KOLOMMEN).in('id', blok).in('metricool_status', ['ingepland', 'fout', 'te_laat']).order('id').range(a, b))
  } catch (e) {
    if (/metricool_/.test(e instanceof Error ? e.message : '')) return []
    throw e
  }
  const nuMs = Date.now()
  const opTijd = () => Date.now() - nuMs < WERKTIJD_MS
  const werk = rijen.filter((r) => vanOns(r) && !!r.metricool_uuid && alsTijdstip((r.metricool_gepland_voor ?? '').slice(0, 19)) > nuMs)
  if (!werk.length) return []
  const { data: kl, error } = await admin.from('clients').select('id, metricool_blog_id').in('id', [...new Set(werk.map((r) => r.client_id))])
  if (error) throw new Error(error.message)
  const mislukt: string[] = []
  for (const k of (kl ?? []) as { id: string; metricool_blog_id: string | null }[]) {
    const blog = k.metricool_blog_id
    if (!blog) continue // geen merk (meer) gekoppeld: hier kan de app niets terugzetten
    const lijst = werk.filter((r) => r.client_id === k.id)
    if (!opTijd()) { mislukt.push(...lijst.map((r) => r.id)); continue }
    const dagen = lijst.map((r) => r.metricool_gepland_voor!.slice(0, 10)).sort()
    const vanUuids = (posts: McPost[], r: Rij) => { const u = uuidsVan(r.metricool_uuid); return posts.filter((p) => u.includes(String(p.uuid))) }
    let posts: McPost[]
    try {
      posts = (await ruweGeplandePosts(blog, plusDagen(dagen[0], -1), plusDagen(dagen[dagen.length - 1], 1))) as McPost[]
      // Verzette het team een post in Metricool zelf, dan staat hij niet meer rond die dagen: één keer ruimer zoeken.
      if (lijst.some((r) => !vanUuids(posts, r).length)) posts = (await ruweGeplandePosts(blog, vandaag(), plusDagen(dagen[dagen.length - 1], 90))) as McPost[]
    } catch (e) { console.error('[metricool:verwijderen]', e); if (!(await merkIsWeg(e, blog))) mislukt.push(...lijst.map((r) => r.id)); continue }
    for (const r of lijst) {
      let ok = true, terug = 0
      for (const p of vanUuids(posts, r)) {
        if (p.draft === true || String(p.uuid) === behalve) continue
        if (opTijd() && !(await naarConcept(blog, [p]))) terug++
        else ok = false
      }
      // Meteen bewaren: valt de vraag hierna stil, dan zegt de app nog altijd wat er in Metricool staat.
      if (ok) await bewaar(admin, r.id, { metricool_status: 'teruggezet', metricool_fout: 'Terug naar concept in Metricool om te verwijderen.' })
      else { mislukt.push(r.id); if (terug) await bewaar(admin, r.id, { metricool_fout: 'Een deel staat al terug als concept in Metricool.' }) }
    }
  }
  return mislukt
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
  const { data, error } = await admin.from('social_content_items').select(KOLOMMEN).eq('id', itemId).maybeSingle()
  if (error) throw new Error(error.message)
  const oud = data as Rij | null
  const vorige = oud && vanOns(oud) ? uuidsVan(oud.metricool_uuid) : []
  // Wat de app eerder inplande en niet het gekozen concept is, gaat eerst terug: anders verschijnt het er ook nog bij.
  if (vorige.some((u) => u !== uuid) && (await haalTerugVoorVerwijderen(admin, [itemId], uuid)).length) {
    return { bekeken: 0, ingepland: 0, bijgewerkt: 0, teruggezet: 0, problemen: 1, overgeslagen: 'De vorige post kon niet terug naar concept in Metricool. Probeer het zo opnieuw.' }
  }
  // Kies je een post die de app zelf inplande, dan blijft hij van de app: enkel zo haalt ze hem later nog terug.
  const stand = vorige.includes(uuid) ? { metricool_status: 'fout' } : { metricool_status: null, metricool_gepland_voor: null, metricool_netwerken: null }
  const { error: fout } = await admin.from('social_content_items').update({ metricool_uuid: uuid, ...stand, metricool_fout: null, metricool_poging_op: null }).eq('id', itemId)
  if (fout) throw new Error(fout.message)
  return planRonde(admin, { itemIds: [itemId] })
}

/** Voor het belletje: goedgekeurde posts van de komende 14 dagen die niet ingepland raakten, per klant. */
export async function metricoolProblemen(admin: Admin): Promise<{ client_id: string; klant: string; aantal: number; eerste: string; reden: string }[]> {
  const dag = vandaag()
  const { data, error } = await admin.from('social_content_items').select('client_id, planned_date, scheduled_date, metricool_status, metricool_fout, clients(company_name)')
    .eq('status', 'approved').in('metricool_status', ['geen_concept', 'twijfel', 'fout', 'te_laat']).limit(300)
  if (error) throw new Error(error.message)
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
