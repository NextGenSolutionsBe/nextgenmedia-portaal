/**
 * Goedgekeurde posts inplannen in Metricool (werking versie 3, fase 7).
 *
 * Zo werkt het team: de visuals en video's staan als concept in Metricool
 * (daar zitten de media, de app heeft ze niet). Keurt de klant een post in de
 * app goed, of wordt hij goedgekeurd zonder reactie, dan zoekt de app het
 * concept van die post en zet het ingepland op de dag en het uur van de app,
 * op de kanalen van de app. Niemand moet in Metricool nog iets doen.
 *
 * Getest met de echte API op 28 nov 2026: concepten komen mee in de lijst
 * (`draft: true`), een concept naar een ander uur zetten lukt (het id verandert,
 * de uuid blijft), media moeten publieke links zijn (dus nooit vanuit de app).
 *
 * Pure regels: geen netwerk, geen databank. De server staat in
 * `metricool-plannen-server.ts`.
 */
import { normaliseerKanalen } from '@/lib/social-platforms'

/** Een post zoals Metricool hem teruggeeft (enkel wat we gebruiken; de rest gaat ongewijzigd terug). */
export type McPost = {
  id: number | string
  uuid: string
  draft?: boolean
  autoPublish?: boolean
  text?: string
  media?: string[]
  publicationDate?: { dateTime: string; timezone?: string }
  providers?: { network: string; status?: string; detailedStatus?: string }[]
  instagramData?: { type?: string } & Record<string, unknown>
  facebookData?: { type?: string } & Record<string, unknown>
  [k: string]: unknown
}

/** Een post in de contentkalender van de app. */
export type AppPost = {
  id: string
  content_type: string | null
  platform: string | null
  platforms: string[] | null
  planned_date: string | null
  scheduled_date: string | null
  planned_time: string | null
  title: string | null
  caption: string | null
  body: string | null
}

export type KonceptKeuze =
  /** `posts`: het team zet soms één post per kanaal in Metricool (Meta apart, LinkedIn apart); die horen samen bij één post in de app. */
  | { ok: true; post: McPost; posts: McPost[]; alIngepland: boolean }
  | { ok: false; reden: 'geen_concept' | 'twijfel'; uitleg: string; kandidaten: McPost[] }

const dagVan = (p: McPost) => (p.publicationDate?.dateTime ?? '').slice(0, 10)
const uurVan = (p: McPost) => (p.publicationDate?.dateTime ?? '').slice(11, 16)

export function datumVan(a: AppPost): string | null {
  const d = a.planned_date ?? a.scheduled_date
  return d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null
}

/** Het soort post in Metricool: reel, story of post (een carrousel is een post met meer beelden). */
export function soortVan(p: McPost): 'reel' | 'story' | 'post' {
  const t = String(p.instagramData?.type ?? p.facebookData?.type ?? '').toUpperCase()
  if (t === 'REEL' || t === 'TRIAL_REEL') return 'reel'
  if (t === 'STORY') return 'story'
  return 'post'
}
const appSoort = (a: AppPost): 'reel' | 'story' | 'post' => {
  const t = (a.content_type ?? '').toLowerCase()
  return t === 'reel' ? 'reel' : t === 'story' ? 'story' : 'post'
}

/** Woorden om tekst te vergelijken (zonder hoofdletters, accenten, hashtags en opmaak-unicode). */
function woorden(s: string): Set<string> {
  const t = s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return new Set((t.match(/[a-z0-9]{4,}/g) ?? []).filter((w) => !w.startsWith('http')))
}
/** Hoeveel van de woorden van de app ook in het concept staan (0 tot 1). */
export function gelijkenis(app: string, mc: string): number {
  const a = woorden(app), m = woorden(mc)
  if (!a.size || !m.size) return 0
  let raak = 0
  for (const w of a) if (m.has(w)) raak++
  return raak / Math.min(a.size, m.size)
}

const tekstVan = (a: AppPost) => [a.caption, a.body, a.title].filter(Boolean).join('\n')

/**
 * Het concept in Metricool voor een post uit de app. Eerst op dezelfde dag,
 * dan tot drie dagen ervoor of erna. Bij meer dan één kandidaat beslissen het
 * soort (reel, story, post) en de tekst; blijft het twijfel, dan kiest een mens.
 * Een post die in Metricool al ingepland staat (geen concept) telt ook, zodat
 * wat het team zelf al inplande geen fout geeft.
 */
export function kiesConcept(app: AppPost, posts: McPost[]): KonceptKeuze {
  const dag = datumVan(app)
  if (!dag) return { ok: false, reden: 'geen_concept', uitleg: 'De post heeft geen datum in de app.', kandidaten: [] }
  const dagNr = (d: string) => Math.round(Date.parse(`${d}T12:00:00Z`) / 86_400_000)
  const verschil = (p: McPost) => Math.abs(dagNr(dagVan(p)) - dagNr(dag))
  const binnen = posts.filter((p) => dagVan(p) && verschil(p) <= 3)
  const soort = appSoort(app)
  const tekst = tekstVan(app)
  const netwerken = (p: McPost) => (p.providers ?? []).map((x) => x.network)
  const score = (p: McPost) => (soortVan(p) === soort ? 2 : 0) + (verschil(p) === 0 ? 1 : 0) + gelijkenis(tekst, p.text ?? '') * 3
  /** Posts die samen één post vormen: elk hun eigen kanalen en dezelfde inhoud. */
  const isSet = (lijst: McPost[]) => {
    if (lijst.length < 2) return lijst.length === 1
    const gezien = new Set<string>()
    for (const p of lijst) for (const n of netwerken(p)) { if (gezien.has(n)) return false; gezien.add(n) }
    const eerste = lijst[0].text ?? ''
    // Het soort mag verschillen (een LinkedIn-kopie van een reel is in Metricool een gewone post): de tekst beslist.
    return lijst.every((p) => gelijkenis(eerste, p.text ?? '') >= 0.5 || (!eerste && !p.text))
  }
  for (const concept of [true, false]) {
    const lijst = binnen.filter((p) => (p.draft === true) === concept)
    if (!lijst.length) continue
    const zelfdeDag = lijst.filter((p) => verschil(p) === 0)
    const passend = zelfdeDag.filter((p) => soortVan(p) === soort || gelijkenis(tekst, p.text ?? '') >= 0.3)
    if (passend.length && isSet(passend)) return { ok: true, post: passend[0], posts: passend, alIngepland: !concept }
    const gerangschikt = [...lijst].sort((x, y) => score(y) - score(x))
    const [eerste, tweede] = gerangschikt
    const goed = score(eerste) >= 3 && (!tweede || score(eerste) - score(tweede) >= 1)
    if (goed) return { ok: true, post: eerste, posts: [eerste], alIngepland: !concept }
    if (concept) return { ok: false, reden: 'twijfel', uitleg: 'Meer concepten in Metricool rond die dag. Kies welk het is.', kandidaten: gerangschikt.slice(0, 6) }
    // Al ingepland in Metricool maar niet eenduidig: niets aanraken en geen fout tonen als er die dag iets van dit soort staat.
    if (passend.length) return { ok: true, post: passend[0], posts: passend, alIngepland: true }
  }
  return { ok: false, reden: 'geen_concept', uitleg: 'Geen concept in Metricool binnen drie dagen van deze datum.', kandidaten: [] }
}

/**
 * Welke kanalen elke post van een set krijgt: wat de app vraagt en die post al
 * heeft. Een kanaal van de app dat in geen enkele post staat, komt bij de
 * eerste. Een post die niets van de app overhoudt, blijft zoals hij is (null).
 */
export function verdeelNetwerken(posts: McPost[], appNetwerken: string[]): (string[] | null)[] {
  if (!appNetwerken.length) return posts.map((p) => (p.providers ?? []).map((x) => x.network))
  const per = posts.map((p) => (p.providers ?? []).map((x) => x.network).filter((n) => appNetwerken.includes(n)))
  const gedekt = new Set(per.flat())
  const rest = appNetwerken.filter((n) => !gedekt.has(n))
  if (rest.length) per[0] = [...per[0], ...rest]
  return per.map((n) => (n.length ? n : null))
}

/** Het moment in Brusselse tijd: de dag van de app, het uur van de app, anders dat van het concept op die dag, anders het standaarduur. */
export function doelMoment(app: AppPost, post: McPost, standaardUur: string): string | null {
  const dag = datumVan(app)
  if (!dag) return null
  const appUur = (app.planned_time ?? '').slice(0, 5)
  const uur = /^\d{2}:\d{2}$/.test(appUur) ? appUur : dagVan(post) === dag && /^\d{2}:\d{2}$/.test(uurVan(post)) ? uurVan(post) : standaardUur
  return `${dag}T${uur}:00`
}

/** Brussels "YYYY-MM-DDTHH:mm:ss" naar een echt tijdstip (voor "te laat?"). */
export function alsTijdstip(brussel: string): number {
  const ruw = Date.parse(`${brussel}Z`)
  const off = (() => {
    const d = new Date(ruw)
    const deel = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d)
    const v = (t: string) => Number(deel.find((x) => x.type === t)?.value)
    return Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'), v('second')) - ruw
  })()
  return ruw - off
}

/** De kanalen van de app als netwerken van Metricool (Meta = Instagram en Facebook). */
export function netwerkenVan(app: AppPost): string[] {
  const kanalen = normaliseerKanalen(app.platforms?.length ? app.platforms : app.platform ? [app.platform] : [])
  const uit: string[] = []
  for (const k of kanalen) {
    if (k === 'meta') uit.push('instagram', 'facebook')
    else if (['tiktok', 'linkedin', 'youtube', 'pinterest', 'twitter', 'threads'].includes(k)) uit.push(k)
  }
  return [...new Set(uit)]
}

/** Netwerken die het concept zelf niet heeft en die de app er niet zomaar bij kan zetten. */
const VRAAGT_MEER = ['youtube', 'pinterest']

export type Inplanning = { ok: true; body: McPost; netwerken: string[] } | { ok: false; uitleg: string }

/**
 * Het concept ingepland zetten: zelfde inhoud en media, het moment en de
 * kanalen van de app, geen concept meer, automatisch publiceren.
 */
export function inplanBody(post: McPost, moment: string, appNetwerken: string[]): Inplanning {
  const huidige = (post.providers ?? []).map((p) => p.network)
  const netwerken = appNetwerken.length ? appNetwerken : huidige
  if (!netwerken.length) return { ok: false, uitleg: 'Geen kanaal: niet in de app en niet in het concept.' }
  const ontbreekt = netwerken.filter((n) => !huidige.includes(n) && VRAAGT_MEER.includes(n))
  if (ontbreekt.length) return { ok: false, uitleg: `Het concept in Metricool heeft geen ${ontbreekt.join(' en ')}; dat vraagt een titel of bord. Zet het in Metricool bij het concept.` }
  const geenMedia = !(post.media ?? []).length
  if (geenMedia && netwerken.some((n) => ['instagram', 'tiktok'].includes(n))) return { ok: false, uitleg: 'Het concept in Metricool heeft nog geen beeld of video.' }
  const soort = soortVan(post)
  const metaType = soort === 'reel' ? 'REEL' : soort === 'story' ? 'STORY' : 'POST'
  // Wat Metricool zelf bijhoudt, gaat niet terug.
  const { creationDate: _c, notes: _n, plannerUrl: _p, creatorUserMail: _m, creatorUserId: _u, ...rest } = post as McPost & Record<string, unknown>
  void _c; void _n; void _p; void _m; void _u
  const body: McPost = {
    ...rest,
    id: post.id, uuid: post.uuid,
    draft: false, autoPublish: true,
    publicationDate: { dateTime: moment, timezone: 'Europe/Brussels' },
    providers: netwerken.map((network) => ({ network })),
  }
  if (netwerken.includes('instagram')) body.instagramData = { ...(post.instagramData ?? {}), type: post.instagramData?.type ?? metaType, autoPublish: true }
  if (netwerken.includes('facebook')) body.facebookData = { ...(post.facebookData ?? {}), type: post.facebookData?.type ?? metaType }
  if (netwerken.includes('linkedin') && !body.linkedinData) body.linkedinData = { previewIncluded: true, type: 'POST' }
  if (netwerken.includes('tiktok') && !body.tiktokData) body.tiktokData = { privacyOption: 'PUBLIC_TO_EVERYONE' }
  return { ok: true, body, netwerken }
}

/** Terug naar concept (de post is in de app niet meer goedgekeurd). Moment en kanalen blijven. */
export function conceptBody(post: McPost): McPost {
  const { creationDate: _c, notes: _n, plannerUrl: _p, creatorUserMail: _m, creatorUserId: _u, ...rest } = post as McPost & Record<string, unknown>
  void _c; void _n; void _p; void _m; void _u
  return { ...rest, id: post.id, uuid: post.uuid, draft: true, providers: (post.providers ?? []).map((p) => ({ network: p.network })) }
}

/** Wanneer de app (opnieuw) moet kijken. */
export const IN_TE_PLANNEN = ['approved'] as const
export const MOET_TERUG = ['draft', 'ready_for_review', 'changes_requested'] as const
export const MC_LABEL: Record<string, string> = {
  ingepland: 'Ingepland in Metricool',
  al_ingepland: 'Stond al ingepland in Metricool',
  geen_concept: 'Geen concept in Metricool',
  twijfel: 'Kies het concept in Metricool',
  fout: 'Inplannen in Metricool mislukt',
  te_laat: 'Te laat om in te plannen',
  teruggezet: 'Terug naar concept in Metricool',
  geen_merk: 'Klant heeft geen Metricool-merk',
}
