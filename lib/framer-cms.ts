// ── Framer CMS-integratie (server-side only) ─────────────────────────────────
// Beheer de website-CMS van een klant via de Framer Server API (npm: framer-api).
// De klant bewerkt in ONZE app; onze server schrijft naar Framer met de per-klant
// API-key → geen extra Framer-seat nodig. De API-key blijft server-side (nooit
// naar de browser). framer-api is ESM + beta → dynamisch importeren + defensief.

import 'server-only'
import { decryptSecret } from '@/lib/crypto'
import { buildFieldDataInput, displayValue, type FramerEnumCase, type FramerField } from '@/lib/framer-velden'
import { beschrijfVelden, schrijfUpdates, type PushItem } from '@/lib/framer-publiceren'

export type { FramerEnumCase, FramerField } from '@/lib/framer-velden'
export type { PushItem } from '@/lib/framer-publiceren'
export type FramerCollection = {
  id: string
  name: string
  slugField: string | null
  managedBy: string          // 'user' = door de klant gemaakt (bewerkbaar)
  editable: boolean          // schrijfbaar via de API?
  fields: FramerField[]
}
export type FramerItem = {
  framerItemId: string
  slug: string
  fieldData: Record<string, unknown>     // ruwe Framer-fieldData (voor terugschrijven)
  values: Record<string, string>         // vereenvoudigde weergavewaarden
}

export function framerConfigured(c: { framer_project_url?: string | null; framer_api_key?: string | null } | null | undefined): boolean {
  return !!(c?.framer_project_url && c?.framer_api_key)
}

/**
 * De opgeslagen API-sleutel omzetten naar een bruikbare sleutel.
 * Sleutels worden versleuteld opgeslagen (AES-256-GCM, zie lib/crypto.ts);
 * reeds bestaande onversleutelde sleutels blijven werken omdat decryptSecret
 * een onbekend formaat ongewijzigd teruggeeft. Zo is de overgang naadloos.
 */
export function framerApiKey(c: { framer_api_key?: string | null } | null | undefined): string {
  return decryptSecret(c?.framer_api_key ?? '')
}

/** Verbindt met het Framer-project, voert fn uit en verbreekt daarna netjes. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function withFramer<T>(projectUrl: string, apiKey: string, fn: (framer: any) => Promise<T>): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mod: any
  try {
    mod = await import('framer-api')
  } catch {
    throw new Error('framer-api is niet beschikbaar op de server')
  }
  const connect = mod?.connect
  if (typeof connect !== 'function') throw new Error('framer-api: connect() ontbreekt')
  const framer = await connect(projectUrl, apiKey)
  try {
    return await fn(framer)
  } finally {
    try { await framer?.disconnect?.() } catch { /* best-effort */ }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fieldsFrom(raw: any[]): FramerField[] {
  return (raw ?? [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((f: any) => f && f.type !== 'divider' && f.type !== 'unsupported')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((f: any) => {
      // Enum-velden: de geldige opties (cases) uitlezen — id = wat Framer bij het
      // schrijven verwacht (EnumFieldDataEntryInput.value = case-id), name = weergave.
      let options: FramerEnumCase[] | undefined
      try {
        const cs = f.cases
        if (Array.isArray(cs)) options = cs.map((c: { id: unknown; name: unknown }) => ({ id: String(c.id), name: String(c.name ?? c.id) }))
      } catch { /* geen enum */ }
      return {
        id: String(f.id),
        name: String(f.name ?? f.id ?? ''),
        type: String(f.type ?? 'string'),
        editable: f.userEditable !== false,
        ...(options && options.length ? { options } : {}),
      }
    })
}

/** Zoekt het collectie-OBJECT (met .getFields/.getItems/.addItems/.removeItems). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findCollection(framer: any, collectionId: string): Promise<any | null> {
  const cols = (await framer.getCollections?.()) ?? []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (cols as any[]).find((c) => String(c.id) === String(collectionId)) ?? null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeItem(it: any): FramerItem {
  const fieldData = (it.fieldData ?? {}) as Record<string, unknown>
  const values: Record<string, string> = {}
  for (const [k, entry] of Object.entries(fieldData)) values[k] = displayValue(entry)
  return { framerItemId: String(it.id ?? it.nodeId ?? ''), slug: String(it.slug ?? ''), fieldData, values }
}

/** Alle collecties + hun velden (schema). De lees-/schrijf-methodes zitten op het
 *  collectie-OBJECT (col.getFields/getItems), niet op framer. */
export async function listCollectionsWithSchema(projectUrl: string, apiKey: string): Promise<FramerCollection[]> {
  return withFramer(projectUrl, apiKey, async (framer) => {
    const cols = (await framer.getCollections?.()) ?? []
    const out: FramerCollection[] = []
    for (const c of cols) {
      const managedBy = String(c.managedBy ?? (c.readonly ? 'anotherPlugin' : 'user'))
      const editable = c.readonly !== true   // enkel écht read-only uitsluiten
      let fields: FramerField[] = []
      try { fields = fieldsFrom(await c.getFields?.()) } catch { /* niet leesbaar */ }
      out.push({ id: String(c.id), name: String(c.name ?? ''), slugField: c.slugFieldName ?? null, managedBy, editable, fields })
    }
    return out
  })
}

/** Alle items van één collectie (genormaliseerd + ruwe fieldData bewaard). */
export async function getCollectionItems(projectUrl: string, apiKey: string, collectionId: string): Promise<FramerItem[]> {
  return withFramer(projectUrl, apiKey, async (framer) => {
    const col = await findCollection(framer, collectionId)
    if (!col) return []
    const items = (await col.getItems?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (items as any[]).map(normalizeItem)
  })
}

// ── Schrijven + publiceren ────────────────────────────────────────────────────
// De klant bewerkt eenvoudige waarden (strings) in de app; we bouwen daaruit de
// Framer-veld-input per veldtype op. Beeld/bestand = URL-string; enum = case-id;
// referenties = item-id('s). Bevestigen via /diag met echte data.

/** Voegt nieuwe items toe / werkt bestaande bij op het collectie-object.
 *  `addItems` met een `id` = bijwerken, zonder = nieuw. Geeft per bestaand item de
 *  velden die Framer niet leeg wilde maken, en per nieuw item (op zijn plaats in
 *  `items`) het nummer dat Framer het gaf (`newIds`) en de fout van Framer (`mislukt`).
 *  Allebei: het staat er, maar misschien niet volledig. Geen van beide: de verbinding
 *  viel weg of het viel niet na te kijken, dus het staat misschien al op de website.
 *  `naNieuw` loopt na elk nieuw item, vóór het volgende vertrekt: bewaar er het nummer. */
export async function pushItems(projectUrl: string, apiKey: string, collectionId: string, fields: FramerField[], items: PushItem[], naNieuw?: (i: number, uit: { id?: string; fout?: Error }) => Promise<void>): Promise<{ newIds: Record<number, string>; nietLeeg: Record<string, string[]>; mislukt?: Record<number, Error> }> {
  return withFramer(projectUrl, apiKey, async (framer) => {
    const col = await findCollection(framer, collectionId)
    if (!col) throw new Error('Collectie niet gevonden in Framer')
    if (items.length === 0) return { newIds: {}, nietLeeg: {} }

    // Serialiseer met de LIVE veldtypes uit Framer: de opgeslagen fields
    // (cms_collections.fields) kunnen stale/fout zijn, waardoor een veld met een
    // verkeerd type wordt weggeschreven (bv. enum als image → object-waarde →
    // "Expected a valid enum case, got: [object Object]"). Live is de waarheid.
    let liveFields = fields
    try { const lf = fieldsFrom(await col.getFields?.()); if (lf.length) liveFields = lf } catch { /* val terug op opgeslagen fields */ }

    const updates = items.filter((i) => i.framerItemId)
    const nietLeeg = updates.length ? await schrijfUpdates(col, liveFields, updates) : {}

    // Nieuwe items één voor één: het nummer dat er daarna bij staat, is dat van dit item. Niet op slug zoeken: die kan
    // al van een ander item zijn, en Framer kan er een andere van maken.
    const newIds: Record<number, string> = {}
    const mislukt: Record<number, Error> = {}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lees = async () => (((await col.getItems?.()) ?? []) as any[]).map(normalizeItem)
    const gekend = new Set(items.length > updates.length ? (await lees()).map((x) => x.framerItemId) : [])
    let verbonden = true, kwijt = false
    for (const [i, a] of items.entries()) {
      if (a.framerItemId || !verbonden) continue
      const fieldData = buildFieldDataInput(liveFields, a.values)
      let fout: unknown = null
      try { await col.addItems?.([{ slug: a.slug, fieldData }]) } catch (e) { fout = e }
      // Ook na een fout nalezen: ging enkel het antwoord verloren, dan staat het item er wel. Is de verbinding weg, dan met een nieuwe.
      let na: FramerItem[]
      try { na = await lees() } catch {
        verbonden = false
        try { na = await getCollectionItems(projectUrl, apiKey, collectionId) } catch { continue }
      }
      const erbij = na.filter((x) => !gekend.has(x.framerItemId))
      for (const x of erbij) gekend.add(x.framerItemId)
      // Na een fout, als er tegelijk nog iets bij kwam (iemand werkt in Framer) of als een vorig item nog niet te zien was: enkel wat onze slug heeft.
      const mijn = fout || kwijt || erbij.length > 1 ? erbij.filter((x) => x.slug === a.slug) : erbij
      if (mijn.length === 1) newIds[i] = mijn[0].framerItemId
      // Ook tonen WAT er verstuurd werd, zodat een resterend probleemveld meteen zichtbaar is.
      if (fout && (newIds[i] || (verbonden && !erbij.length))) mislukt[i] = new Error(`${fout instanceof Error ? fout.message : 'schrijffout'} — verstuurd: ${beschrijfVelden(liveFields, fieldData)}`)
      if (!newIds[i] && !mislukt[i]) kwijt = true
      await naNieuw?.(i, { id: newIds[i], fout: mislukt[i] })
    }
    return { newIds, nietLeeg, mislukt }
  })
}

// ── Veldbeheer (een echt CMS: velden toevoegen, hernoemen, verwijderen) ───────

export type NewFieldInput = { name: string; type: string; cases?: string[] }

/** Voegt nieuwe velden toe aan een Framer-collectie. Enum-velden krijgen hun
 *  keuze-opties mee; de overige types hebben enkel naam + type nodig. */
export async function addFields(projectUrl: string, apiKey: string, collectionId: string, fields: NewFieldInput[]): Promise<FramerField[]> {
  if (fields.length === 0) return []
  return withFramer(projectUrl, apiKey, async (framer) => {
    const col = await findCollection(framer, collectionId)
    if (!col) throw new Error('Collectie niet gevonden in Framer')
    if (typeof col.addFields !== 'function') throw new Error('Deze Framer-versie ondersteunt geen velden toevoegen')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload: any[] = fields.map((f) => {
      const base: Record<string, unknown> = { type: f.type, name: f.name }
      if (f.type === 'enum') base.cases = (f.cases ?? []).filter(Boolean).map((c) => ({ name: c }))
      return base
    })
    const created = await col.addFields(payload)
    return fieldsFrom(Array.isArray(created) ? created : [])
  })
}

/** Hernoemt één veld (via field.setAttributes). */
export async function renameField(projectUrl: string, apiKey: string, collectionId: string, fieldId: string, name: string): Promise<void> {
  return withFramer(projectUrl, apiKey, async (framer) => {
    const col = await findCollection(framer, collectionId)
    if (!col) throw new Error('Collectie niet gevonden in Framer')
    const all = (await col.getFields?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const target = (all as any[]).find((f) => String(f.id) === String(fieldId))
    if (!target) throw new Error('Veld niet gevonden')
    if (typeof target.setAttributes !== 'function') throw new Error('Dit veld kan niet hernoemd worden')
    await target.setAttributes({ name })
  })
}

/** Verwijdert velden uit een collectie (op veld-id). */
export async function removeFields(projectUrl: string, apiKey: string, collectionId: string, fieldIds: string[]): Promise<void> {
  if (fieldIds.length === 0) return
  return withFramer(projectUrl, apiKey, async (framer) => {
    const col = await findCollection(framer, collectionId)
    if (!col) throw new Error('Collectie niet gevonden in Framer')
    if (typeof col.removeFields === 'function') { await col.removeFields(fieldIds); return }
    // Fallback: per veld via field.remove()
    const all = (await col.getFields?.()) ?? []
    const ids = new Set(fieldIds.map(String))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const f of (all as any[]).filter((x) => ids.has(String(x.id)))) {
      if (typeof f.remove === 'function') await f.remove()
    }
  })
}

/** Verwijdert items uit een collectie op het collectie-object. Probeert eerst
 *  col.removeItems(ids); valt terug op item.remove() per gevonden item, zodat de
 *  verwijdering echt doorgaat ook als removeItems met de losse id's niets doet.
 *  Staat er daarna nog een, dan is het een fout. */
export async function removeItems(projectUrl: string, apiKey: string, collectionId: string, itemIds: string[]): Promise<void> {
  if (itemIds.length === 0) return
  return withFramer(projectUrl, apiKey, async (framer) => {
    const col = await findCollection(framer, collectionId)
    if (!col) return
    const idset = new Set(itemIds.map(String))
    const existing = (await col.getItems?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const targets = (existing as any[]).filter((it) => idset.has(String(it.id ?? it.nodeId)))
    try {
      await col.removeItems?.(itemIds)
    } catch {
      // val terug op per-item verwijderen
    }
    // Controleer of ze weg zijn; zo niet, verwijder via item.remove().
    const still = (await col.getItems?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stillIds = new Set((still as any[]).map((it) => String(it.id ?? it.nodeId)))
    const nog = targets.filter((it) => stillIds.has(String(it.id ?? it.nodeId)))
    for (const it of nog) {
      if (typeof it.remove === 'function') {
        try { await it.remove() } catch { /* hieronder nagekeken */ }
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (nog.length && (((await col.getItems?.()) ?? []) as any[]).some((it) => idset.has(String(it.id ?? it.nodeId)))) {
      throw new Error('Een verwijderd item staat nog op je website. Klik op Ververs en publiceer opnieuw.')
    }
  })
}

/** Publiceert de wijzigingen naar de live Framer-website (publish → deploy).
 *  Lukt een van beide niet, dan is het een fout: de website toont dan nog de vorige versie. */
export async function publishSite(projectUrl: string, apiKey: string): Promise<{ ok: boolean; deploymentId?: string | null }> {
  return withFramer(projectUrl, apiKey, async (framer) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: any = await framer.publish?.()
    const deploymentId: string | null = result?.deployment?.id ?? null
    if (deploymentId && typeof framer.deploy === 'function') await framer.deploy(deploymentId)
    return { ok: true, deploymentId }
  })
}

/** Schrijf-probe: voegt in een bewerkbare collectie één TESTitem toe, leest het
 *  terug en ruimt het weer op. Probeert meerdere fieldData-vormen tot er één
 *  blijft plakken → zo weten we exact hoe Framer waarden verwacht (en of items
 *  als draft worden aangemaakt). Muteert enkel tijdelijk (add + remove), geen publish. */
export async function probeWriteFramer(projectUrl: string, apiKey: string, collectionId?: string) {
  return withFramer(projectUrl, apiKey, async (framer) => {
    const cols = (await framer.getCollections?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = cols as any[]
    const col = collectionId
      ? list.find((c) => String(c.id) === String(collectionId))
      : list.find((c) => c.readonly !== true) ?? list[0]
    if (!col) return { ok: false, error: 'Geen bewerkbare collectie gevonden' }

    const fields = fieldsFrom(await col.getFields?.())
    const textField = fields.find((f) => f.type === 'string') ?? fields.find((f) => f.type === 'formattedText') ?? fields[0]
    if (!textField) return { ok: false, error: 'Collectie heeft geen velden' }

    // Ruwe vorm van een BESTAAND item (canonieke read-shape + sleutels).
    const existing = (await col.getItems?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ex0 = (existing as any[])[0]
    const existingSample = ex0 ? { id: ex0.id, slug: ex0.slug, draft: ex0.draft, fieldDataKeys: Object.keys(ex0.fieldData ?? {}), fieldData: ex0.fieldData } : null

    const imageField = fields.find((f) => f.type === 'image')
    const isHtml = textField.type === 'formattedText'
    const textEntry = (val: string) => isHtml ? { type: 'formattedText', value: val, contentType: 'html' } : { type: textField.type, value: val }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items = async () => ((await col.getItems?.()) ?? []) as any[]
    const steps: Array<Record<string, unknown>> = []
    const slug = `ngm-diag-${Date.now()}`
    let tempId: string | null = null

    // STAP 1 — nieuw item toevoegen (bewezen typed-vorm).
    const m1 = `NGM-ADD-${Date.now()}`
    try {
      await col.addItems?.([{ slug, fieldData: { [textField.id]: textEntry(m1) } }])
      const created = (await items()).find((it) => String(it.slug) === slug)
      tempId = created ? String(created.id ?? created.nodeId ?? '') : null
      steps.push({ step: 'add', persisted: created ? JSON.stringify(created.fieldData ?? {}).includes(m1) : false, draft: created?.draft, itemId: tempId })
    } catch (e) { steps.push({ step: 'add', error: String(e).slice(0, 300) }) }

    if (tempId) {
      // STAP 2a — bijwerken via addItems MÉT id.
      const m2 = `NGM-UPD-ADD-${Date.now()}`
      try {
        await col.addItems?.([{ id: tempId, fieldData: { [textField.id]: textEntry(m2) } }])
        const upd = (await items()).find((it) => String(it.id ?? it.nodeId) === tempId)
        steps.push({ step: 'update via addItems+id', applied: upd ? JSON.stringify(upd.fieldData ?? {}).includes(m2) : false })
      } catch (e) { steps.push({ step: 'update via addItems+id', error: String(e).slice(0, 300) }) }

      // STAP 2b — bijwerken via item.setAttributes().
      const m3 = `NGM-UPD-SET-${Date.now()}`
      try {
        const obj = (await items()).find((it) => String(it.id ?? it.nodeId) === tempId)
        if (obj?.setAttributes) {
          await obj.setAttributes({ fieldData: { [textField.id]: textEntry(m3) } })
          const upd = (await items()).find((it) => String(it.id ?? it.nodeId) === tempId)
          steps.push({ step: 'update via setAttributes', applied: upd ? JSON.stringify(upd.fieldData ?? {}).includes(m3) : false })
        } else steps.push({ step: 'update via setAttributes', skipped: 'setAttributes bestaat niet op item' })
      } catch (e) { steps.push({ step: 'update via setAttributes', error: String(e).slice(0, 300) }) }

      // STAP 3 — afbeelding-veld: welke value-vorm accepteert Framer?
      if (imageField && existingSample) {
        // Hergebruik een bestaande Framer-image-URL om zeker een geldige te hebben.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const exImg: any = (existingSample.fieldData as any)?.[imageField.id]?.value
        const testUrl = String(exImg?.url ?? 'https://framerusercontent.com/images/placeholder.png')
        const marker = testUrl.split('/').pop()
        for (const [name, val] of [['value:{url}', { url: testUrl }], ['value:string', testUrl]] as const) {
          try {
            await col.addItems?.([{ id: tempId, fieldData: { [imageField.id]: { type: 'image', value: val } } }])
            const upd = (await items()).find((it) => String(it.id ?? it.nodeId) === tempId)
            const iv = upd?.fieldData?.[imageField.id]
            steps.push({ step: `image ${name}`, readBack: iv ?? null, applied: iv ? JSON.stringify(iv).includes(String(marker)) : false })
          } catch (e) { steps.push({ step: `image ${name}`, error: String(e).slice(0, 300) }) }
        }
      }

      try { await col.removeItems?.([tempId]) } catch { /* opruimen best-effort */ }
    }

    return { ok: true, collection: { id: col.id, name: col.name, readonly: col.readonly }, textField, imageField: imageField ?? null, fields, existingSample, steps }
  })
}

/** Diagnose: probeert per collectie ELKE lees-methode (user + managed) en toont
 *  de ruwe respons/fout, zodat we exact zien wat werkt en hoe de velden/items
 *  serialiseren. */
export async function diagnoseFramer(projectUrl: string, apiKey: string) {
  return withFramer(projectUrl, apiKey, async (framer) => {
    // Welke methodes bestaan op deze framer-versie?
    const methodNames = ['getCollections', 'getCollectionFields', 'getCollectionFields2', 'getCollectionItems', 'getCollectionItems2', 'getManagedCollections', 'getManagedCollectionFields', 'getManagedCollectionFields2', 'getManagedCollectionItemIds', 'addCollectionItems2', 'setCollectionItemAttributes2', 'removeCollectionItems', 'publish', 'deploy']
    const methods: Record<string, boolean> = {}
    for (const m of methodNames) methods[m] = typeof framer[m] === 'function'

    const cols = (await framer.getCollections?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tryOne = async (fn: () => Promise<any>) => {
      try { const r = await fn(); return { ok: true, count: Array.isArray(r) ? r.length : undefined, sample: Array.isArray(r) ? r.slice(0, 2) : r } }
      catch (e) { return { ok: false, error: String(e).slice(0, 200) } }
    }

    const perCollection = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const c of cols as any[]) {
      // De echte methodes zitten op het collectie-OBJECT.
      perCollection.push({
        id: c.id, name: c.name, managedBy: c.managedBy, readonly: c.readonly, slugFieldName: c.slugFieldName,
        objectMethods: {
          getFields: typeof c.getFields === 'function',
          getItems: typeof c.getItems === 'function',
          addItems: typeof c.addItems === 'function',
          removeItems: typeof c.removeItems === 'function',
        },
        fields: await tryOne(() => c.getFields?.()),
        items: await tryOne(() => c.getItems?.()),
      })
    }

    return { methods, collectionCount: cols.length, collections: perCollection }
  })
}
