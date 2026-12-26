import { fetchMetLimiet, TijdslimietFout, STANDAARD_LIMIET_MS } from '@/lib/fetch-met-limiet'
import { createAdminSupabaseClient } from '@/lib/supabase/admin-client'

// ── ClickUp integratie (server-side only) ────────────────────────────────────
// App → ClickUp, één richting. Wordt UITSLUITEND server-side gebruikt; de API key
// komt enkel uit process.env.CLICKUP_API_KEY en mag nooit in client-code lekken.

const API_BASE = 'https://api.clickup.com/api/v2'

// Vaste omgeving (exact zoals aangeleverd)
export const CLICKUP_SPACE_ID = '90154938729' // NextGenMedia space

// Custom field IDs (workspace-breed, op alle lijsten aanwezig)
const FIELD = {
  caption: 'a5c04488-6da9-4f8f-ad62-75de0a088433',
  channel: '3a75dd8a-cbcc-41de-b02e-f602a4148419',
  link: '62b7394f-ae28-46f3-9ac1-dce63e3b38ed',
  publicatieDatum: '4e706dbc-6609-4d41-bdf5-d7b4baa5f0ef',
  sharedUrl: '9971653c-80c0-4775-acbd-e0545e080d20',
} as const

const CAPTION_OPTION = {
  af: '6eb2566a-fcc7-47d3-92b0-ca59b3adbd16',          // "Caption is af"
  nog: '26cfc2eb-840a-4ccf-8273-2a318ba5682a',         // "Caption nog schrijven"
} as const

const CHANNEL_OPTION = {
  facebook: '4958a028-e238-43e0-8fd6-044a20808e1a',
  twitter: '8c87acc5-c49d-4c34-8c58-4f2de80e6e89',
  youtube: '427cb857-2d58-4a9f-b959-f1f4309bf4c7',
  linkedin: '59c05846-9d4b-4ab9-9576-a5c89ce5d19f',
  instagram: '085dac55-cb72-4da7-a20d-56a85a5030b6',
  all: 'b8fb0948-8175-48f7-ab91-057624940068',
  email: '4ad93978-3ee7-4f9e-86d5-d14939f27264',
  google: 'f4fb9e74-489b-4aef-86e0-e9649e80f7be',
} as const

// ClickUp-statussen
const STATUS_NEW = 'to do'
const STATUS_DONE = 'complete'

// App-klantnaam → ClickUp-naam uitzonderingen
const NAME_EXCEPTIONS: Record<string, string> = {
  cash4goods: 'Cash4goods',
  core_tennis_camp: 'Core_Tennis_Camp',
}

/**
 * ClickUp staat uit sinds versie 3 (28 nov 2026): de app gebruikt enkel nog haar
 * eigen Agenda. Elke oproep naar ClickUp wordt hier tegengehouden, ook als de
 * sleutel nog in de omgeving staat. Aanzetten = deze vlag op false.
 */
export const CLICKUP_UIT = true

export function clickupConfigured(): boolean {
  return !CLICKUP_UIT && !!process.env.CLICKUP_API_KEY
}

export function mapClientName(appName: string): string {
  const key = appName.trim().toLowerCase().replace(/\s+/g, '_')
  return NAME_EXCEPTIONS[key] ?? appName.trim()
}

// ── Titel / platform / field mapping ─────────────────────────────────────────

const CONTENT_TYPE_WORDS = ['reel', 'post', 'story', 'carousel']

/** Groepeer ruwe app-platformen naar ClickUp-labels (META/LINKEDIN/TIKTOK/…). */
function platformGroups(platforms: string[]): string[] {
  const norm = platforms.map((p) => p.trim().toLowerCase()).filter(Boolean)
  const groups: string[] = []
  const has = (p: string) => norm.includes(p)

  if (has('facebook') || has('instagram') || has('meta')) groups.push('META')
  if (has('linkedin')) groups.push('LINKEDIN')
  if (has('tiktok')) groups.push('TIKTOK')

  // Overige bekende kanalen, in voorkomende volgorde
  for (const p of norm) {
    if (['facebook', 'instagram', 'meta', 'linkedin', 'tiktok'].includes(p)) continue
    const label = p.toUpperCase()
    if (!groups.includes(label)) groups.push(label)
  }
  return groups
}

/** "(META & LINKEDIN)" — altijd hoofdletters, '&' als separator, tussen haakjes. */
export function formatPlatformSuffix(platforms: string[]): string {
  const groups = platformGroups(platforms)
  if (groups.length === 0) return '(ALL)'
  return `(${groups.join(' & ')})`
}

/** Strip een leidend contenttype-woord en een eventuele tijd-suffix ("— 14:00"). */
function cleanSubject(rawTitle: string, contentType: string): string {
  let s = (rawTitle ?? '').trim()
  // leidend type-woord weghalen (bv. "Post Welkom..." → "Welkom...")
  const lead = new RegExp(`^(${CONTENT_TYPE_WORDS.join('|')})\\b[\\s:–—-]*`, 'i')
  s = s.replace(lead, '')
  // ook het exacte contenttype (indien anders) vooraan weghalen
  if (contentType) {
    const t = new RegExp(`^${contentType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[\\s:–—-]*`, 'i')
    s = s.replace(t, '')
  }
  // trailing tijd " — 14:00" / " - 14:00" / " 14:00"
  s = s.replace(/\s*[—–-]?\s*\d{1,2}[:.]\d{2}\s*$/, '')
  return s.replace(/\s+/g, ' ').trim()
}

/** [CONTENTTYPE] [onderwerp] ([PLATFORM(S)]) — exact schrijfwijze. */
export function buildTaskTitle(item: {
  content_type: string
  title: string
  platforms: string[]
}): string {
  const type = (item.content_type || 'post').trim().toUpperCase()
  const subject = cleanSubject(item.title, item.content_type)
  const suffix = formatPlatformSuffix(item.platforms)
  return [type, subject, suffix].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

/** Channel-dropdown optie: één groep → bijhorende optie, meerdere → All. */
export function channelOptionId(platforms: string[]): string {
  const groups = platformGroups(platforms)
  if (groups.length !== 1) return CHANNEL_OPTION.all
  switch (groups[0]) {
    case 'META': return CHANNEL_OPTION.instagram   // META only → Instagram option
    case 'LINKEDIN': return CHANNEL_OPTION.linkedin
    case 'TWITTER': return CHANNEL_OPTION.twitter
    case 'YOUTUBE': return CHANNEL_OPTION.youtube
    case 'GOOGLE': return CHANNEL_OPTION.google
    case 'EMAIL': return CHANNEL_OPTION.email
    default: return CHANNEL_OPTION.all             // o.a. TIKTOK heeft geen optie
  }
}

export function captionOptionId(caption: string | null | undefined): string {
  return caption && caption.trim() ? CAPTION_OPTION.af : CAPTION_OPTION.nog
}

export function statusFor(appStatus: string): string {
  return appStatus === 'published' ? STATUS_DONE : STATUS_NEW
}

/** planned_date (YYYY-MM-DD) → unix ms (noon UTC, voorkomt dag-shift). */
export function plannedDateMs(plannedDate: string): number {
  return Date.parse(`${plannedDate.slice(0, 10)}T12:00:00Z`)
}

/** Stabiele, lichte hash van de gesyncte velden (skip onnodige API-calls). */
export function syncHash(parts: {
  name: string; captionOpt: string; channelOpt: string; dateMs: number; status: string; toegewezen?: string
}): string {
  // `toegewezen` hoort in de hash: verandert wie er op content staat, dan worden
  // alle bestaande taken één keer bijgewerkt bij de volgende sync.
  const s = `${parts.name}|${parts.captionOpt}|${parts.channelOpt}|${parts.dateMs}|${parts.status}${parts.toegewezen ? `|${parts.toegewezen}` : ''}`
  let h = 5381
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) + s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

// ── Rate-limited fetch (100 req/min) met exponential backoff bij 429 ──────────

let lastRequestAt = 0
const MIN_INTERVAL_MS = 650 // ~92 req/min, ruim onder de limiet
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Lezen bij ClickUp mag langer duren dan de standaard tien seconden.
 *
 * De agendasync haalt elke minuut de takenlijst op; die komt normaal in twee
 * tot vijf seconden binnen. Maar ClickUp heeft periodes waarin hij er elf tot
 * veertien over doet, en dan sloeg de sync stuk op een dienst die gewoon traag
 * was in plaats van kapot. Achttien seconden dekt wat we in de praktijk zien,
 * en blijft — ook mét één herkansing — ruim onder de zestig seconden die de
 * cronfunctie krijgt.
 *
 * SCHRIJVEN houdt de tien seconden. Een POST die blijft hangen mag je niet
 * zomaar laten doorlopen: dan weet je niet of de taak er nu wel of niet staat.
 */
const LEES_LIMIET_MS = 18_000

async function clickupFetch(path: string, init: RequestInit = {}, attempt = 0): Promise<Response> {
  if (CLICKUP_UIT) throw new Error('ClickUp staat uit: de app gebruikt haar eigen Agenda.')
  const key = process.env.CLICKUP_API_KEY
  if (!key) throw new Error('CLICKUP_API_KEY is niet ingesteld')

  const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now()
  if (wait > 0) await sleep(wait)
  lastRequestAt = Date.now()

  const leesActie = !init.method || init.method.toUpperCase() === 'GET'

  let res: Response
  try {
    res = await fetchMetLimiet(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: key,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
      cache: 'no-store',
    }, leesActie ? LEES_LIMIET_MS : STANDAARD_LIMIET_MS)
  } catch (err) {
    /**
     * Een tijdslimiet is bij ClickUp een hikje, geen storing — net als de
     * SHARD-fout hieronder. Dit werd tot nu toe NIET opnieuw geprobeerd, want
     * fetchMetLimiet gooit vóór er een antwoord is en de herkansingen hieronder
     * kijken naar een statuscode. Eén trage minuut werd zo meteen een mislukte
     * run en een alarmmail.
     *
     * Enkel bij lezen. Een POST opnieuw sturen zou een tweede taak of een
     * tweede agenda-item kunnen maken, en dubbele afspraken zijn precies wat
     * deze sync moet voorkomen.
     */
    if (err instanceof TijdslimietFout && leesActie && attempt < 1) {
      await sleep(1000)
      return clickupFetch(path, init, attempt + 1)
    }
    throw err
  }

  if (res.status === 429 && attempt < 5) {
    const retryAfter = Number(res.headers.get('retry-after') ?? 0)
    const backoff = retryAfter > 0 ? retryAfter * 1000 : Math.min(2 ** attempt * 1000, 16000)
    await sleep(backoff)
    return clickupFetch(path, init, attempt + 1)
  }

  /**
   * Hikjes aan de kant van ClickUp opnieuw proberen.
   *
   * Twee soorten. Een 5xx spreekt voor zich. En een 404 met ECODE "SHARD_…":
   * dat is géén ontbrekende taak maar een ClickUp-server die zijn eigen shard
   * even niet vindt — we zagen het op /team, waar niets kan ontbreken. Zo'n
   * antwoord komt bij de volgende poging gewoon goed.
   *
   * Alleen bij LEZEN. Een POST of PUT opnieuw sturen zou een tweede taak of een
   * tweede agenda-item kunnen maken, en dubbele afspraken zijn precies wat deze
   * sync moet voorkomen.
   */
  if (leesActie && attempt < 3) {
    const hikje = res.status >= 500
      || (res.status === 404 && /"ECODE"\s*:\s*"SHARD_/i.test(await res.clone().text().catch(() => '')))
    if (hikje) {
      await sleep(Math.min(2 ** attempt * 1000, 4000))
      return clickupFetch(path, init, attempt + 1)
    }
  }
  return res
}

async function clickupJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await clickupFetch(path, init)
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`ClickUp ${init?.method ?? 'GET'} ${path} → ${res.status}: ${text.slice(0, 300)}`)
  }
  return text ? (JSON.parse(text) as T) : ({} as T)
}

// ── Folder / list resolutie ──────────────────────────────────────────────────

type CuList = { id: string; name: string }
type CuFolder = { id: string; name: string; lists?: CuList[] }

const isContentkalender = (name: string) => /contentkalender\s*$/i.test(name.trim())

export type ClientListRef = { folderId: string; listId: string }

/**
 * Zoek (of maak) de klantstructuur in de NextGenMedia-space en geef folder+list id.
 *   Space → Folder: [Klantnaam] → List: [Klantnaam] CONTENTKALENDER
 */
export async function findOrCreateClientList(appClientName: string): Promise<ClientListRef> {
  const name = mapClientName(appClientName)

  const { folders } = await clickupJson<{ folders: CuFolder[] }>(`/space/${CLICKUP_SPACE_ID}/folder`)
  const folder = (folders ?? []).find((f) => f.name.trim().toLowerCase() === name.toLowerCase())

  if (folder) {
    let list = (folder.lists ?? []).find((l) => isContentkalender(l.name))
    if (!list) {
      list = await clickupJson<CuList>(`/folder/${folder.id}/list`, {
        method: 'POST',
        body: JSON.stringify({ name: `${name} CONTENTKALENDER` }),
      })
    }
    return { folderId: folder.id, listId: list.id }
  }

  // Nieuwe structuur aanmaken: folder + algemene lijst + CONTENTKALENDER-lijst
  const newFolder = await clickupJson<CuFolder>(`/space/${CLICKUP_SPACE_ID}/folder`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
  // Algemene lijst [Klantnaam] (best effort — niet kritisch voor de sync)
  try {
    await clickupJson<CuList>(`/folder/${newFolder.id}/list`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    })
  } catch { /* niet fataal */ }

  const contentList = await clickupJson<CuList>(`/folder/${newFolder.id}/list`, {
    method: 'POST',
    body: JSON.stringify({ name: `${name} CONTENTKALENDER` }),
  })
  return { folderId: newFolder.id, listId: contentList.id }
}

// ── Tasks ─────────────────────────────────────────────────────────────────────

export type CuTask = {
  id: string
  name: string
  due_date?: string | null
  custom_fields?: Array<{ id: string; value?: unknown }>
}

/** Alle (open + gesloten) taken in een lijst ophalen, met paginatie. */
export async function fetchListTasks(listId: string): Promise<CuTask[]> {
  const out: CuTask[] = []
  for (let page = 0; page < 50; page++) {
    const data = await clickupJson<{ tasks: CuTask[]; last_page?: boolean }>(
      `/list/${listId}/task?archived=false&include_closed=true&subtasks=false&page=${page}`,
    )
    const tasks = data.tasks ?? []
    out.push(...tasks)
    if (data.last_page || tasks.length === 0) break
  }
  return out
}

const normName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/** Datum van een bestaande taak: due_date, anders het Publicatie datum-veld. */
function taskDateMs(t: CuTask): number | null {
  if (t.due_date != null && String(t.due_date) !== '') return Number(t.due_date)
  const cf = t.custom_fields?.find((f) => f.id === FIELD.publicatieDatum)?.value
  return cf != null ? Number(cf) : null
}

/**
 * Zoek een bestaande taak om te 'adopteren' — STRIKT op naam ÉN datum.
 * Terugkerende content kan dezelfde titel hebben op verschillende datums; die
 * mogen NOOIT samenvallen op één taak. Geen datum-match → null (nieuwe taak).
 */
export function findTaskByNameAndDate(tasks: CuTask[], name: string, dateMs: number): CuTask | null {
  const target = normName(name)
  const SAME_DAY = 30 * 3600 * 1000 // ~1,25 dag tolerantie (TZ-ruis)
  const match = tasks.find((t) => {
    if (normName(t.name) !== target) return false
    const tms = taskDateMs(t)
    return tms != null && Math.abs(tms - dateMs) < SAME_DAY
  })
  return match ?? null
}

export type TaskFields = {
  name: string
  status: string
  dateMs: number
  captionOpt: string
  channelOpt: string
  /** Wie op de taak moet staan (contentkalender: altijd Chiara). */
  toewijzen?: number | null
  /** Wie er NIET op mag staan (contentkalender: Marco en Bram) — wordt eraf gehaald. */
  weghalen?: number[]
}

/**
 * Toewijzing van contentkalender-taken: ALTIJD Chiara Walmagh, nooit Marco of
 * Bram (vaste afspraak). Taken worden aangemaakt met Marco's ClickUp-sleutel,
 * dus hij staat er wel als maker op — maar nooit als verantwoordelijke.
 * Opzoeken op naam; lukt dat niet, dan de gekende id's uit de workspace.
 */
const CONTENT_VERANTWOORDELIJKE = { naam: 'Chiara Walmagh', id: 200511716 }
const NIET_OP_CONTENT = [{ naam: 'Marco Castermans', id: 106693123 }, { naam: 'Bram Reinquin', id: 200511713 }]

export async function contentToewijzing(): Promise<{ toewijzen: number; weghalen: number[]; sleutel: string }> {
  const leden = await listClickupMembers().catch(() => [] as ClickupMember[])
  const opNaam = (naam: string, terug: number) => leden.find((m) => (m.username ?? '').trim().toLowerCase() === naam.toLowerCase())?.id ?? terug
  const toewijzen = opNaam(CONTENT_VERANTWOORDELIJKE.naam, CONTENT_VERANTWOORDELIJKE.id)
  const weghalen = NIET_OP_CONTENT.map((p) => opNaam(p.naam, p.id)).filter((id) => id !== toewijzen)
  return { toewijzen, weghalen, sleutel: `a${toewijzen}` }
}

export type TaskResult = { id: string; fieldsBlocked: number }

/** Taak bestaat niet meer in ClickUp (verwijderd) → opnieuw aanmaken. */
export function isTaskGone(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err)
  // 'Team not authorized' (OAUTH_027): de taak zit in een werkruimte waar de
  // sleutel niet (meer) bij kan — voor de sync is dat hetzelfde als weg.
  return /ITEM_013|task not found|not found, deleted|Team not authorized|OAUTH_027/i.test(m)
}

export type LijstToegang = 'ok' | 'weg' | 'fout'

/**
 * Is een opgeslagen lijst nog bereikbaar? 'weg' = verwijderd of in een
 * werkruimte waar de sleutel niet bij kan (dan moet de klantstructuur opnieuw
 * opgezocht worden); 'fout' = ClickUp tijdelijk onbereikbaar (niets veranderen).
 */
export async function lijstToegang(listId: string): Promise<LijstToegang> {
  try {
    await clickupJson(`/list/${listId}`)
    return 'ok'
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    if (/→\s*404\b|Team not authorized|OAUTH_027|→\s*401\b/.test(m)) return 'weg'
    return 'fout'
  }
}

/** Generieke 404 (bv. lijst verwijderd) → structuur opnieuw opbouwen. */
export function isNotFound(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err)
  return /→\s*404\b/.test(m)
}

// We syncen bewust ALLEEN de titel (= WAT) + status + due_date (= WANNEER).
// Geen custom fields: die vallen onder de ClickUp-planlimiet (FIELD_033) en zijn
// niet nodig. due_date is een ingebouwd ClickUp-veld en telt NIET mee voor die
// limiet. fieldsBlocked blijft daarom altijd 0.

export async function createTask(listId: string, f: TaskFields): Promise<TaskResult> {
  const task = await clickupJson<{ id: string }>(`/list/${listId}/task`, {
    method: 'POST',
    body: JSON.stringify({ name: f.name, status: f.status, due_date: f.dateMs, ...(f.toewijzen ? { assignees: [f.toewijzen] } : {}) }),
  })
  return { id: task.id, fieldsBlocked: 0 }
}

export async function updateTask(taskId: string, f: TaskFields): Promise<TaskResult> {
  const assignees = f.toewijzen || f.weghalen?.length
    ? { assignees: { add: f.toewijzen ? [f.toewijzen] : [], rem: f.weghalen ?? [] } }
    : {}
  await clickupJson(`/task/${taskId}`, {
    method: 'PUT',
    body: JSON.stringify({ name: f.name, status: f.status, due_date: f.dateMs, ...assignees }),
  })
  return { id: taskId, fieldsBlocked: 0 }
}

/**
 * Verwijder een taak in ClickUp (spiegelt een verwijdering in de app).
 * Een reeds verwijderde/onbestaande taak is GEEN fout — dan is het doel al bereikt.
 * Geeft true als de taak weg is (of al weg was), false bij een echte API-fout.
 */
export async function deleteTask(taskId: string): Promise<boolean> {
  try {
    await clickupJson(`/task/${taskId}`, { method: 'DELETE' })
    return true
  } catch (e) {
    if (isTaskGone(e) || isNotFound(e)) return true // al weg = prima
    return false
  }
}

/**
 * Verwijder een volledige lijst in ClickUp (bv. de CONTENTKALENDER-lijst wanneer
 * een klant definitief verwijderd wordt) — in één call, incl. alle taken erin.
 * Best-effort: een reeds verwijderde lijst is geen fout.
 */
export async function deleteList(listId: string): Promise<boolean> {
  try {
    await clickupJson(`/list/${listId}`, { method: 'DELETE' })
    return true
  } catch (e) {
    if (isNotFound(e)) return true
    return false
  }
}

// ── Facturen → ClickUp (best-effort, breekt nooit de facturatie-flow) ─────────
// Bij het aanmaken van een factuur wordt een taak "Factuur versturen — [Klant]"
// gemaakt en toegewezen aan Bram Reinquin; bij status 'verstuurd' → Completed.


type CuMemberUser = { id: number; username?: string | null; email?: string | null }

/** Zoekt het ClickUp-gebruikers-id op naam (of e-mail), workspace-breed. */
export async function findMemberId(name: string): Promise<number | null> {
  const want = name.trim().toLowerCase()
  if (!want) return null
  const leden = await listClickupMembers().catch(() => [] as ClickupMember[])
  const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()
  // 1. Exacte naam of exact e-mailadres.
  const exact = leden.find((m) => norm(m.username) === want || norm(m.email) === want)
  if (exact) return exact.id
  // 2. Voornaam + achternaam als losse woorden in de gebruikersnaam (bv. "Bram R." vs "Bram Reinquin").
  const woorden = want.split(/\s+/).filter(Boolean)
  const perWoord = leden.filter((m) => { const u = norm(m.username); return woorden.every((w) => u.includes(w)) })
  if (perWoord.length === 1) return perWoord[0].id
  // 3. Deeltreffer op naam of e-mail — enkel wanneer er precies één kandidaat is,
  //    anders liever geen verantwoordelijke dan de verkeerde.
  const los = leden.filter((m) => { const u = norm(m.username), e = norm(m.email); return (u && (u.includes(want) || want.includes(u))) || (e && e.startsWith(woorden[0] ?? want)) })
  return los.length === 1 ? los[0].id : null
}

/** Verbindingstest voor Instellingen → Integraties. Geeft nooit de sleutel terug. */
export async function clickupTest(): Promise<{ gebruiker: string; workspace: string }> {
  const u = await clickupJson<{ user?: { username?: string; email?: string } }>(`/user`)
  const t = await clickupJson<{ teams?: Array<{ name: string }> }>(`/team`).catch(() => ({ teams: [] as Array<{ name: string }> }))
  return { gebruiker: u.user?.username || u.user?.email || '?', workspace: t.teams?.[0]?.name ?? '?' }
}

// ── Opdrachten (partner-assignments) → ClickUp ───────────────────────────────
const ASSIGNMENT_LIST_NAME = 'Opdrachten'

export type ClickupMember = { id: number; username: string; email: string }

/** Alle ClickUp-leden (voor naam-matching, o.a. via AI). */
export async function listClickupMembers(): Promise<ClickupMember[]> {
  if (!clickupConfigured()) return []
  try {
    const { teams } = await clickupJson<{ teams: Array<{ members: Array<{ user: CuMemberUser }> }> }>(`/team`)
    const out: ClickupMember[] = []
    const seen = new Set<number>()
    for (const t of teams ?? []) for (const m of t.members ?? []) {
      const u = m.user
      if (u?.id == null || seen.has(u.id)) continue
      seen.add(u.id)
      out.push({ id: u.id, username: (u.username ?? '').trim(), email: (u.email ?? '').trim() })
    }
    return out
  } catch { return [] }
}

async function findOrCreateAssignmentList(): Promise<string | null> {
  try {
    const { lists } = await clickupJson<{ lists: CuList[] }>(`/space/${CLICKUP_SPACE_ID}/list`)
    const existing = (lists ?? []).find((l) => l.name.trim().toLowerCase() === ASSIGNMENT_LIST_NAME.toLowerCase())
    if (existing) return existing.id
    const created = await clickupJson<CuList>(`/space/${CLICKUP_SPACE_ID}/list`, { method: 'POST', body: JSON.stringify({ name: ASSIGNMENT_LIST_NAME }) })
    return created.id
  } catch { return null }
}

export type AssignmentTaskInput = {
  title: string; description?: string | null; clientName?: string | null
  roles?: string[]; budget?: number | null; deadline?: string | null; assigneeId?: number | null
}
export type AssignmentTaskResult = { taskId: string | null; ok: boolean; error?: string }

/** Maakt (of werkt bij) de opdracht-taak in de lijst "Opdrachten". Best-effort. */
export async function upsertAssignmentTask(input: AssignmentTaskInput, existingTaskId?: string | null): Promise<AssignmentTaskResult> {
  if (!clickupConfigured()) return { taskId: existingTaskId ?? null, ok: false, error: 'ClickUp niet geconfigureerd' }
  try {
    const desc = [
      input.clientName ? `Klant: ${input.clientName}` : null,
      input.roles?.length ? `Rollen: ${input.roles.join(', ')}` : null,
      input.budget != null ? `Budget: € ${Number(input.budget).toFixed(2)}` : null,
      input.description ? `\n${input.description}` : null,
    ].filter(Boolean).join('\n')
    const body: Record<string, unknown> = { name: input.title, description: desc }
    if (input.assigneeId != null) body.assignees = existingTaskId ? { add: [input.assigneeId] } : [input.assigneeId]
    if (input.deadline) { const d = Date.parse(`${input.deadline}T12:00:00Z`); if (!Number.isNaN(d)) body.due_date = d }

    if (existingTaskId) {
      await clickupJson(`/task/${existingTaskId}`, { method: 'PUT', body: JSON.stringify(body) })
      return { taskId: existingTaskId, ok: true }
    }
    const listId = await findOrCreateAssignmentList()
    if (!listId) return { taskId: null, ok: false, error: 'Lijst "Opdrachten" niet gevonden' }
    body.status = STATUS_NEW
    const task = await clickupJson<{ id: string }>(`/list/${listId}/task`, { method: 'POST', body: JSON.stringify(body) })
    return { taskId: task.id, ok: true }
  } catch (e) { return { taskId: existingTaskId ?? null, ok: false, error: e instanceof Error ? e.message : 'ClickUp-fout' } }
}

// ── Verkoopafspraken → ClickUp ───────────────────────────────────────────────
//
// Elke geboekte afspraak wordt gespiegeld als taak in de "agenda"-lijst van
// het merk (NextGenMedia of NextGenSolutions), toegewezen aan de closer van
// die agenda (Bram of Marco). Beheer blijft in ClickUp — de invite naar de
// prospect gaat via Google Calendar, maar het team kijkt in ClickUp.
//
// Alles hier is BEST-EFFORT voor de oproeper: een boeking mag nooit stuklopen
// omdat ClickUp even hapert. De oproeper vangt fouten en toont een waarschuwing.

export type AfspraakTaak = {
  naam: string
  omschrijving: string
  /** Begin van de afspraak (ms sinds epoch) — wordt de starttijd van de taak. */
  startMs: number
  /**
   * Einde van de afspraak — wordt de due date. Zonder eindtijd toonde ClickUp
   * één los momentje op het beginuur in plaats van een blok van-tot, en zou
   * een ClickUp→Google-synchronisatie het uur ook verkeerd neerzetten.
   */
  eindMs: number
  /** ClickUp-lid dat toegewezen wordt; null = niemand toewijzen. */
  assigneeId: number | null
}

/** De tijdvelden van een afspraaktaak: loopt van start tot einde, mét uren. */
function afspraakTijden(t: Pick<AfspraakTaak, 'startMs' | 'eindMs'>): Record<string, unknown> {
  return {
    start_date: t.startMs, start_date_time: true,
    due_date: t.eindMs, due_date_time: true,
  }
}

export async function maakAfspraakTaak(listId: string, t: AfspraakTaak): Promise<string> {
  const body: Record<string, unknown> = {
    name: t.naam,
    description: t.omschrijving,
    ...afspraakTijden(t),
  }
  if (t.assigneeId) body.assignees = [t.assigneeId]
  const task = await clickupJson<{ id: string }>(`/list/${listId}/task`, {
    method: 'POST', body: JSON.stringify(body),
  })
  return task.id
}

/** Naam/omschrijving/tijdstip bijwerken (verzetten, andere lead). */
export async function werkAfspraakTaakBij(taskId: string, t: Omit<AfspraakTaak, 'assigneeId'>): Promise<void> {
  await clickupJson(`/task/${taskId}`, {
    method: 'PUT',
    body: JSON.stringify({ name: t.naam, description: t.omschrijving, ...afspraakTijden(t) }),
  })
}

/**
 * Taak sluiten bij annulering. We VERWIJDEREN bewust niet: een spoorloos
 * verdwenen taak roept vragen op ("stond hier niet iets?"), een taak met
 * [GEANNULEERD] ervoor en de status dicht vertelt wat er gebeurd is.
 * De sluitstatus verschilt per lijst, dus we vragen hem op.
 */
export async function annuleerAfspraakTaak(taskId: string): Promise<void> {
  const task = await clickupJson<{ name?: string; list?: { id?: string } }>(`/task/${taskId}`)
  let dicht: string | null = null
  if (task.list?.id) {
    try {
      const lijst = await clickupJson<{ statuses?: { status: string; type: string }[] }>(`/list/${task.list.id}`)
      dicht = (lijst.statuses ?? []).find((s) => s.type === 'closed')?.status ?? null
    } catch { /* geen statussen op te vragen → enkel hernoemen */ }
  }
  const naam = String(task.name ?? '').replace(/^\[GEANNULEERD\]\s*/, '')
  await clickupJson(`/task/${taskId}`, {
    method: 'PUT',
    body: JSON.stringify({ name: `[GEANNULEERD] ${naam}`, ...(dicht ? { status: dicht } : {}) }),
  })
}

/**
 * Een taak terugvinden aan een unieke referentie in de omschrijving, enkel
 * tussen taken die sinds `sindsMs` aangemaakt zijn. Voor wanneer een POST
 * onduidelijk afliep (tijdslimiet): stond de taak er toch, dan nemen we die
 * over in plaats van een tweede aan te maken.
 */
export async function zoekTaakMetMarker(listId: string, marker: string, sindsMs: number): Promise<string | null> {
  for (let page = 0; page < 10; page++) {
    const data = await clickupJson<{ tasks?: { id: string; description?: string | null; text_content?: string | null }[]; last_page?: boolean }>(
      `/list/${listId}/task?archived=false&include_closed=true&subtasks=false&date_created_gt=${Math.max(0, sindsMs - 60_000)}&page=${page}`,
    )
    const tasks = data.tasks ?? []
    const hit = tasks.find((t) => `${t.description ?? ''}\n${t.text_content ?? ''}`.includes(marker))
    if (hit) return hit.id
    // Tot een lege pagina: ClickUp's last_page bleek niet betrouwbaar (zie haalSyncTaken).
    if (tasks.length === 0) break
  }
  return null
}

// ── Taken bij een lead (pipeline) ────────────────────────────────────────────
// Een GEWONE taak: enkel een deadline zonder uur (due_date_time: false), geen
// starttijd. Zo is het nooit een meeting of agenda-item (zie isClickupMeeting).

export type GewoneTaak = {
  naam: string
  /** Platte tekst; ClickUp maakt van een losse URL zelf een klikbare link. */
  omschrijving: string
  /** Dezelfde omschrijving in Markdown, met een echte link. Leeg = enkel de platte tekst. */
  markdown?: string
  /** Dag van de deadline (ms op die dag); null = geen deadline. */
  deadlineMs: number | null
  assigneeId: number | null
}

export async function maakGewoneTaak(listId: string, t: GewoneTaak): Promise<{ id: string; url: string | null }> {
  const body: Record<string, unknown> = {
    name: t.naam,
    description: t.omschrijving,
    ...(t.markdown ? { markdown_content: t.markdown } : {}),
  }
  if (t.deadlineMs !== null) { body.due_date = t.deadlineMs; body.due_date_time = false }
  if (t.assigneeId) body.assignees = [t.assigneeId]
  const task = await clickupJson<{ id: string; url?: string }>(`/list/${listId}/task`, { method: 'POST', body: JSON.stringify(body) })
  return { id: task.id, url: task.url ?? null }
}

export type TaakStatus = {
  status: string; kleur: string | null; type: string | null; url: string | null; naam: string | null
  /** Wie er nu in ClickUp op de taak staat (voor de verantwoordelijke in de app). */
  toegewezen?: { id: number; naam: string }[]
}

/** De huidige status van een taak, zoals ClickUp ze nu toont. null = taak bestaat niet meer. */
export async function leesTaakStatus(taskId: string): Promise<TaakStatus | null> {
  try {
    const t = await clickupJson<{ name?: string; url?: string; status?: { status?: string; color?: string; type?: string }; assignees?: { id?: number; username?: string | null; email?: string | null }[] }>(`/task/${taskId}`)
    return {
      status: t.status?.status ?? 'onbekend', kleur: t.status?.color ?? null, type: t.status?.type ?? null, url: t.url ?? null, naam: t.name ?? null,
      toegewezen: (t.assignees ?? []).filter((a) => Number(a.id)).map((a) => ({ id: Number(a.id), naam: a.username || a.email || String(a.id) })),
    }
  } catch (e) {
    if (isTaskGone(e)) return null
    throw e
  }
}

/** Een taak zoals ClickUp ze bewaart, voor de controle met echte data. Leest enkel. */
export async function leesTaakRuw(taskId: string): Promise<{ lijst: string | null; toegewezen: number[]; startDate: string | null; dueDate: string | null; tekst: string; markdown: string; naam: string | null }> {
  const t = await clickupJson<{
    name?: string; list?: { id?: string }; assignees?: { id?: number }[]; start_date?: string | null; due_date?: string | null
    description?: string | null; text_content?: string | null; markdown_description?: string | null
  }>(`/task/${taskId}?include_markdown_description=true`)
  return {
    naam: t.name ?? null, lijst: t.list?.id ?? null, toegewezen: (t.assignees ?? []).map((a) => Number(a.id)).filter(Boolean),
    startDate: t.start_date ?? null, dueDate: t.due_date ?? null,
    tekst: `${t.description ?? ''}\n${t.text_content ?? ''}`, markdown: t.markdown_description ?? '',
  }
}

// ── Aanvragen (klantportaal) ─────────────────────────────────────────────────

/** Een lijst met deze naam in de NextGenMedia-space; bestaat ze niet, dan maken we ze aan. */
export async function zoekOfMaakLijst(naam: string): Promise<string> {
  const { lists } = await clickupJson<{ lists?: CuList[] }>(`/space/${CLICKUP_SPACE_ID}/list?archived=false`)
  const bestaand = (lists ?? []).find((l) => l.name.trim().toLowerCase() === naam.trim().toLowerCase())
  if (bestaand) return bestaand.id
  const nieuw = await clickupJson<CuList>(`/space/${CLICKUP_SPACE_ID}/list`, { method: 'POST', body: JSON.stringify({ name: naam }) })
  return nieuw.id
}

/** Hoe lang we na het aanmaken nakijken of ClickUp zelf een vervaldatum zette (tests zetten wachtMs op 0). */
export const NAKIJKEN = { pogingen: 5, wachtMs: 600 }

/**
 * Haalt een vervaldatum weg die ClickUp zelf op een nieuwe taak zette. In de
 * NextGenMedia-space zet een automatisering ongeveer een seconde na het
 * aanmaken een vaste datum op taken zonder deadline (live gezien: 23 juli
 * 2025). Wissen blijft staan. Geeft true als er iets te wissen viel.
 */
export async function wisOngevraagdeVervaldatum(taskId: string): Promise<boolean> {
  for (let i = 0; i < NAKIJKEN.pogingen; i++) {
    if (NAKIJKEN.wachtMs) await new Promise((r) => setTimeout(r, NAKIJKEN.wachtMs))
    const t = await clickupJson<{ due_date?: string | null }>(`/task/${taskId}`)
    if (t.due_date) {
      await clickupJson(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ due_date: null }) })
      return true
    }
  }
  return false
}

/** Zet de toegewezene van een taak op één persoon (of niemand); wie er anders op stond, gaat eraf. */
export async function zetToegewezene(taskId: string, userId: number | null): Promise<void> {
  const t = await clickupJson<{ assignees?: { id?: number }[] }>(`/task/${taskId}`)
  const nu = (t.assignees ?? []).map((a) => Number(a.id)).filter(Boolean)
  const rem = nu.filter((id) => id !== userId)
  const add = userId && !nu.includes(userId) ? [userId] : []
  if (!rem.length && !add.length) return
  await clickupJson(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ assignees: { add, rem } }) })
}

/** Taak sluiten (sluitstatus van de lijst), zonder ze te hernoemen. */
export async function sluitTaak(taskId: string): Promise<void> {
  const task = await clickupJson<{ list?: { id?: string } }>(`/task/${taskId}`)
  if (!task.list?.id) return
  const lijst = await clickupJson<{ statuses?: { status: string; type: string }[] }>(`/list/${task.list.id}`)
  const dicht = (lijst.statuses ?? []).find((x) => x.type === 'closed')?.status
  if (dicht) await clickupJson(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ status: dicht }) })
}

export type ClickupLijst = { id: string; naam: string; pad: string }

/**
 * Alle lijsten van de hele werkruimte, met hun pad (space / folder / lijst).
 * Voor de instellingen-dropdown "in welke ClickUp-lijst komen de afspraken van
 * dit merk". Best-effort: zonder sleutel of bij een fout een lege lijst.
 */
export async function listAlleLijsten(): Promise<ClickupLijst[]> {
  if (!clickupConfigured()) return []
  try {
    const { teams } = await clickupJson<{ teams: Array<{ id: string }> }>(`/team`)
    const uit: ClickupLijst[] = []
    for (const team of teams ?? []) {
      const { spaces } = await clickupJson<{ spaces: Array<{ id: string; name: string }> }>(`/team/${team.id}/space?archived=false`)
      for (const space of spaces ?? []) {
        const [{ folders }, { lists: los }] = await Promise.all([
          clickupJson<{ folders: Array<{ id: string; name: string; lists?: CuList[] }> }>(`/space/${space.id}/folder?archived=false`),
          clickupJson<{ lists: CuList[] }>(`/space/${space.id}/list?archived=false`),
        ])
        for (const f of folders ?? []) {
          for (const l of f.lists ?? []) uit.push({ id: l.id, naam: l.name, pad: `${space.name} / ${f.name} / ${l.name}` })
        }
        for (const l of los ?? []) uit.push({ id: l.id, naam: l.name, pad: `${space.name} / ${l.name}` })
      }
    }
    return uit
  } catch { return [] }
}

// ── Taken lezen voor de agenda-sync (ClickUp → Google Calendar) ──────────────

export type SyncTaak = {
  id: string
  naam: string
  /** ClickUp-leden op de taak. */
  assigneeIds: number[]
  startMs: number | null
  dueMs: number
  url: string
  lijstNaam: string
  /** ClickUp's eigen vlaggen "er staat een uur bij"; null als ClickUp ze niet meestuurt. */
  startHeeftUur?: boolean | null
  dueHeeftUur?: boolean | null
}

/** Het (enige) team-id van de werkruimte. */
async function teamId(): Promise<string> {
  const { teams } = await clickupJson<{ teams: Array<{ id: string }> }>(`/team`)
  const id = teams?.[0]?.id
  if (!id) throw new Error('Geen ClickUp-werkruimte gevonden')
  return id
}

/** Hoe de laatste ophaalronde verliep: voor de diagnose en de syncstatus. */
export type SyncOphaalInfo = { paginas: number; perPagina: number[]; laatstePaginaGemeld: boolean; laatstePaginaKloptNiet?: boolean }

/**
 * Alle OPEN taken met een deadline binnen het venster, toegewezen aan één van
 * de opgegeven leden. Gesloten taken blijven bewust buiten beeld: wat af is
 * hoeft niemands agenda meer te blokkeren — de sync ruimt het event dan op.
 *
 * Paginering: we lezen door tot een LEGE pagina. Niet stoppen op een korte
 * pagina en niet vertrouwen op `last_page` — live vastgesteld (24 okt 2026):
 * voor Bram en Marco samen gaf pagina 0 94 taken mét `last_page: true`, en
 * pagina 1 nog 36 (o.a. een contentshoot van een hele dag, een hackathon en
 * twee meetings). Daardoor blokkeerden die afspraken niet in de agenda.
 */
export async function haalSyncTaken(
  assigneeIds: number[], vanMs: number, totMs: number, info?: SyncOphaalInfo,
): Promise<SyncTaak[]> {
  if (!clickupConfigured() || assigneeIds.length === 0) return []
  const team = await teamId()
  const uit = new Map<string, SyncTaak>()
  const stats: SyncOphaalInfo = info ?? { paginas: 0, perPagina: [], laatstePaginaGemeld: false }

  // Vangnet van 30 pagina's (3000 taken): ver boven wat twee agenda's dragen.
  for (let page = 0; page < 30; page++) {
    const p = new URLSearchParams({
      page: String(page),
      due_date_gt: String(vanMs),
      due_date_lt: String(totMs),
      include_closed: 'false',
      subtasks: 'true',
    })
    for (const a of assigneeIds) p.append('assignees[]', String(a))

    const { tasks, last_page } = await clickupJson<{ last_page?: boolean; tasks: Array<{
      id: string; name: string; due_date: string | null; start_date: string | null
      start_date_time?: boolean | null; due_date_time?: boolean | null
      url: string; assignees?: Array<{ id: number }>; list?: { name?: string }
    }> }>(`/team/${team}/task?${p}`)

    const lijst = tasks ?? []
    stats.paginas++
    stats.perPagina.push(lijst.length)
    for (const t of lijst) {
      const due = Number(t.due_date)
      if (!Number.isFinite(due) || due <= 0) continue
      uit.set(t.id, {
        id: t.id,
        naam: t.name,
        assigneeIds: (t.assignees ?? []).map((x) => x.id),
        startMs: t.start_date ? Number(t.start_date) : null,
        dueMs: due,
        url: t.url,
        lijstNaam: t.list?.name ?? '',
        startHeeftUur: typeof t.start_date_time === 'boolean' ? t.start_date_time : null,
        dueHeeftUur: typeof t.due_date_time === 'boolean' ? t.due_date_time : null,
      })
    }
    if (lijst.length === 0) break
    // ClickUp zei "laatste pagina" en toch kwam er hierna nog iets: bijhouden voor de diagnose.
    if (stats.laatstePaginaGemeld) stats.laatstePaginaKloptNiet = true
    if (last_page === true) stats.laatstePaginaGemeld = true
  }
  return [...uit.values()]
}

// ── Personeelsplanning → ClickUp ─────────────────────────────────────────────
// Een BEVESTIGD werkblok van een medewerker (bv. een jobstudent) wordt een taak
// in de lijst "Planning medewerkers", met start- en einduur, toegewezen aan het
// ClickUp-lid met dezelfde naam of hetzelfde e-mailadres — of aan niemand.

const PLANNING_LIST_NAME = 'Planning medewerkers'

async function findOrCreatePlanningList(): Promise<string> {
  const { lists } = await clickupJson<{ lists: CuList[] }>(`/space/${CLICKUP_SPACE_ID}/list`)
  const existing = (lists ?? []).find((l) => l.name.trim().toLowerCase() === PLANNING_LIST_NAME.toLowerCase())
  if (existing) return existing.id
  const created = await clickupJson<CuList>(`/space/${CLICKUP_SPACE_ID}/list`, { method: 'POST', body: JSON.stringify({ name: PLANNING_LIST_NAME }) })
  return created.id
}

/**
 * Een ClickUp-taak-id uit wat iemand plakt: een link (https://app.clickup.com/t/86c1abcde,
 * ook met werkruimte-id ervoor) of een los id. null = niet herkend.
 */
export function clickupTaakIdUit(invoer: unknown): string | null {
  const s = String(invoer ?? '').trim()
  if (!s) return null
  const m = s.match(/clickup\.com\/t\/(?:\d+\/)?([A-Za-z0-9_-]{5,40})/) ?? s.match(/^#?([A-Za-z0-9_-]{5,40})$/)
  return m ? m[1] : null
}

/** Iemand (extra) toewijzen aan een bestaande taak — naam, tekst en tijden blijven ongemoeid. Gooit bij fouten. */
export async function wijsTaakToe(taskId: string, assigneeId: number): Promise<void> {
  await clickupJson(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ assignees: { add: [assigneeId] } }) })
}

/** Iemand van een taak afhalen (de taak zelf blijft bestaan). Gooit bij fouten. */
export async function haalVanTaak(taskId: string, assigneeId: number): Promise<void> {
  await clickupJson(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ assignees: { rem: [assigneeId] } }) })
}

/** Een opmerking bij een taak (bv. "Alida ingeboekt 10:00–14:00"). Best-effort. */
export async function reageerOpTaak(taskId: string, tekst: string): Promise<void> {
  try { await clickupJson(`/task/${taskId}/comment`, { method: 'POST', body: JSON.stringify({ comment_text: tekst, notify_all: false }) }) } catch { /* bijzaak */ }
}

export type PlanningTaak = { naam: string; omschrijving: string; startMs: number; eindMs: number; assigneeId: number | null }

/** Maakt de planningstaak aan, of werkt een bestaande bij (tijd, tekst, toewijzing). Gooit bij fouten. */
export async function upsertPlanningTaak(bestaandId: string | null, t: PlanningTaak): Promise<string> {
  const body: Record<string, unknown> = {
    name: t.naam, description: t.omschrijving,
    start_date: t.startMs, start_date_time: true, due_date: t.eindMs, due_date_time: true,
  }
  if (bestaandId) {
    if (t.assigneeId) body.assignees = { add: [t.assigneeId] }
    try {
      await clickupJson(`/task/${bestaandId}`, { method: 'PUT', body: JSON.stringify(body) })
      return bestaandId
    } catch (e) {
      if (!isTaskGone(e)) throw e
      // Taak in ClickUp verwijderd → opnieuw aanmaken.
    }
  }
  const listId = await findOrCreatePlanningList()
  if (t.assigneeId) body.assignees = [t.assigneeId]
  const task = await clickupJson<{ id: string }>(`/list/${listId}/task`, { method: 'POST', body: JSON.stringify(body) })
  return task.id
}

/**
 * Diagnose: welke tijdvelden geeft ClickUp voor deze taken terug? Enkel
 * datums en de vlaggen of er een uur bij staat, nooit de inhoud.
 */
export async function clickupTijdvelden(ids: string[]): Promise<Record<string, Record<string, unknown>>> {
  const uit: Record<string, Record<string, unknown>> = {}
  for (const id of ids.slice(0, 10)) {
    try {
      const t = await clickupJson<Record<string, unknown>>(`/task/${encodeURIComponent(id)}`)
      uit[id] = {
        start_date: t.start_date ?? null, due_date: t.due_date ?? null,
        start_date_time: t.start_date_time ?? '(ontbreekt)', due_date_time: t.due_date_time ?? '(ontbreekt)',
        velden: Object.keys(t).filter((k) => /date|time/i.test(k)),
      }
    } catch (e) {
      uit[id] = { fout: e instanceof Error ? e.message.slice(0, 120) : 'fout' }
    }
  }
  return uit
}

/**
 * Diagnose: hoe geeft ClickUp's team-zoekopdracht de taken terug bij
 * verschillende instellingen? Enkel aantallen en of de gezochte taken erin
 * zitten, geen inhoud.
 */
export async function clickupZoekVarianten(assigneeIds: number[], vanMs: number, totMs: number, zoek: string[]): Promise<Record<string, unknown>[]> {
  const team = await teamId()
  const varianten: { naam: string; params: Record<string, string>; wie: number[]; paginas: number }[] = [
    { naam: 'samen, standaard', params: {}, wie: assigneeIds, paginas: 3 },
    { naam: 'samen, order_by=due_date', params: { order_by: 'due_date' }, wie: assigneeIds, paginas: 3 },
    { naam: 'samen, zonder subtasks', params: { subtasksWeg: '1' }, wie: assigneeIds, paginas: 2 },
    ...assigneeIds.map((a) => ({ naam: `enkel ${a}`, params: {}, wie: [a], paginas: 2 })),
  ]
  const uit: Record<string, unknown>[] = []
  for (const v of varianten) {
    const perPagina: { n: number; last_page: unknown; gevonden: string[] }[] = []
    for (let page = 0; page < v.paginas; page++) {
      const p = new URLSearchParams({ page: String(page), due_date_gt: String(vanMs), due_date_lt: String(totMs), include_closed: 'false' })
      if (!v.params.subtasksWeg) p.set('subtasks', 'true')
      if (v.params.order_by) p.set('order_by', v.params.order_by)
      for (const a of v.wie) p.append('assignees[]', String(a))
      const r = await clickupJson<{ last_page?: boolean; tasks?: { id: string }[] }>(`/team/${team}/task?${p}`)
      const ids = (r.tasks ?? []).map((t) => t.id)
      perPagina.push({ n: ids.length, last_page: r.last_page ?? '(ontbreekt)', gevonden: zoek.filter((z) => ids.includes(z)) })
      if (ids.length === 0) break
    }
    uit.push({ variant: v.naam, perPagina })
  }
  return uit
}

export type RecenteTaak = { id: string; naam: string; status: string | null; type: string | null; url: string | null; gewijzigd: number | null }

/**
 * Taken in de hele werkruimte die sinds een moment gewijzigd werden, ook de
 * afgesloten (voor de taken uit de mail: staat het al in ClickUp, of is het al
 * gedaan?). Leest enkel. last_page is niet betrouwbaar: doorlezen tot een lege pagina.
 */
export async function recenteTaken(sindsMs: number, maxPaginas = 15): Promise<RecenteTaak[]> {
  const team = await teamId()
  const uit: RecenteTaak[] = []
  for (let page = 0; page < maxPaginas; page++) {
    const p = new URLSearchParams({ page: String(page), date_updated_gt: String(Math.floor(sindsMs)), include_closed: 'true', subtasks: 'true', order_by: 'updated' })
    const r = await clickupJson<{ tasks?: { id: string; name?: string; url?: string; date_updated?: string; status?: { status?: string; type?: string } }[] }>(`/team/${team}/task?${p}`)
    const lijst = r.tasks ?? []
    for (const t of lijst) uit.push({ id: t.id, naam: t.name ?? '', status: t.status?.status ?? null, type: t.status?.type ?? null, url: t.url ?? null, gewijzigd: t.date_updated ? Number(t.date_updated) : null })
    if (lijst.length === 0) break
  }
  return uit
}
