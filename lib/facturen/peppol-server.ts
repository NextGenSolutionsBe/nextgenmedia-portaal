// Peppol via Recommand — server-only. De sleutel staat ENKEL in de omgeving van
// Vercel (RECOMMAND_API_KEY en RECOMMAND_API_SECRET), nooit in de code, de
// databank of het scherm. Basic-authenticatie volgens https://docs.recommand.eu.
//
// Elke verzending krijgt een rij in `factuur_peppol` (wie, wanneer, nummer,
// status). Eén actieve verzending per item en per factuurnummer (unieke
// indexen), en een vaste Idempotency-Key per item + nummer: dezelfde factuur
// vertrekt nooit twee keer, ook niet na een time-out of dubbele klik. Is het niet
// zeker of ze vertrok, dan blijft ze op bezig staan tot een nieuwe poging het
// uitwijst; enkel een weigering van Recommand is mislukt.
// Geen enkele factuur in de app wordt hier aangepast.

import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { FACTUUR_AFZENDER } from '@/lib/facturen/factuur-document'
import { stopBijLeesfout } from '@/lib/leesfout'
import { isLeverStatus, nogBezig, recommandFouten, type LeverStatus } from '@/lib/facturen/peppol'
import { tochBewaard } from '@/lib/toch-bewaard'

type Admin = ReturnType<typeof createAdminSupabaseClient>
const BASIS = 'https://app.recommand.eu/api'

function sleutel(): string | null {
  const key = (process.env.RECOMMAND_API_KEY ?? '').trim()
  const secret = (process.env.RECOMMAND_API_SECRET ?? '').trim()
  if (!key || !secret) return null
  return 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64')
}
export const isGekoppeld = () => !!sleutel()

async function rc(pad: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}, ms = 8000): Promise<{ status: number; json: unknown; headers: Headers }> {
  const auth = sleutel()
  if (!auth) throw new Error('niet_gekoppeld')
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    const r = await fetch(`${BASIS}${pad}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: auth, Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
    })
    const json = await r.json().catch(() => null)
    return { status: r.status, json, headers: r.headers }
  } finally { clearTimeout(t) }
}

/** Het bedrijf NextGen Agency in Recommand (id en verificatie), per serverinstantie 10 minuten onthouden. */
let bedrijfCache: { id: string; naam: string; geverifieerd: boolean; tot: number } | null = null
export async function recommandBedrijf(): Promise<{ id: string; naam: string; geverifieerd: boolean } | { fout: string }> {
  if (bedrijfCache && bedrijfCache.tot > Date.now()) return bedrijfCache
  const vast = (process.env.RECOMMAND_COMPANY_ID ?? '').trim()
  const nr = FACTUUR_AFZENDER.btwRuw.slice(2)
  let r
  try { r = await rc(vast ? `/v1/companies/${encodeURIComponent(vast)}` : `/v1/companies?enterpriseNumber=${nr}`) }
  catch (e) { return { fout: e instanceof Error && e.message === 'niet_gekoppeld' ? 'Peppol is nog niet gekoppeld.' : 'Recommand antwoordt niet. Probeer zo opnieuw.' } }
  if (r.status === 401) return { fout: 'De API-sleutel van Recommand klopt niet. Kijk RECOMMAND_API_KEY en RECOMMAND_API_SECRET na in Vercel.' }
  if (r.status === 403) return { fout: 'De API-sleutel van Recommand mag de bedrijven niet lezen. Maak een sleutel met alle rechten.' }
  if (r.status >= 400) return { fout: `Recommand gaf een fout (${r.status}).` }
  const j = r.json as { companies?: Record<string, unknown>[]; company?: Record<string, unknown> } & Record<string, unknown>
  const lijst = vast ? [j.company ?? j] : (j.companies ?? [])
  const b = lijst.find((c) => String(c?.enterpriseNumber ?? '') === nr || String(c?.vatNumber ?? '').replace(/\W/g, '') === FACTUUR_AFZENDER.btwRuw) ?? (vast ? lijst[0] : null)
  if (!b || !b.id) return { fout: `NextGen Agency BV (${FACTUUR_AFZENDER.btw}) staat niet als bedrijf in Recommand.` }
  bedrijfCache = { id: String(b.id), naam: String(b.name ?? FACTUUR_AFZENDER.vennootschap), geverifieerd: b.isVerified === true, tot: Date.now() + 10 * 60_000 }
  return bedrijfCache
}

/** Staat de klant op het Peppol-netwerk? null = onbekend (Recommand antwoordde niet). */
export async function opPeppol(adres: string): Promise<boolean | null> {
  try {
    const r = await rc('/v1/verify', { method: 'POST', body: { peppolAddress: adres } }, 6000)
    if (r.status >= 400) return null
    return (r.json as { isValid?: boolean } | null)?.isValid === true
  } catch { return null }
}

export type PeppolVerzending = {
  id: string; item_id: string; nummer: string; merk: string | null; ontvanger: string; status: 'bezig' | 'verstuurd' | 'mislukt'
  levering: LeverStatus | null; fout: string | null; recommand_id: string | null; verstuurd_door: string | null; verstuurd_op: string | null; created_at: string; updated_at: string | null
}
const VELDEN = 'id, item_id, nummer, merk, ontvanger, status, levering, fout, recommand_id, verstuurd_door, verstuurd_op, created_at, updated_at'

/** De laatste verzending van dit item; een verstuurde die nog onderweg is, krijgt de stand van Recommand. */
export async function laatsteVerzending(admin: Admin, itemIds: string[]): Promise<PeppolVerzending | null> {
  const ids = itemIds.filter(Boolean)
  if (ids.length === 0) return null
  const { data, error } = await admin.from('factuur_peppol').select(VELDEN).in('item_id', ids).order('created_at', { ascending: false }).limit(1)
  // Een leesfout is niet "nooit verstuurd": dan zou de factuur nog eens naar Clearfacts gaan.
  stopBijLeesfout({ error })
  if (!data?.[0]) return null
  const v = data[0] as PeppolVerzending
  if (v.status === 'verstuurd' && v.levering === 'pending' && v.recommand_id && isGekoppeld()) {
    try {
      const r = await rc(`/v1/documents/${encodeURIComponent(v.recommand_id)}`, {}, 5000)
      const d = (r.json as { document?: { deliveryStatus?: unknown } } | null)?.document
      if (r.status === 200 && isLeverStatus(d?.deliveryStatus) && d.deliveryStatus !== v.levering) {
        await admin.from('factuur_peppol').update({ levering: d.deliveryStatus, updated_at: new Date().toISOString() }).eq('id', v.id)
        v.levering = d.deliveryStatus
      }
    } catch { /* de laatste gekende stand volstaat */ }
  }
  return v
}

export type VerstuurUitkomst =
  | { ok: true; verzending: PeppolVerzending }
  | { ok: false; status: number; fout: string; fouten?: string[]; verzending?: PeppolVerzending | null }

/**
 * Verstuurt de factuur via Recommand. `body` komt uit recommandFactuur(). Eerst
 * een rij claimen (unieke indexen: één actieve verzending per item en per
 * nummer), dan versturen met een vaste Idempotency-Key, dan de uitkomst bewaren.
 */
export async function verstuurViaPeppol(admin: Admin, o: {
  itemId: string; invoiceId: string | null; recurringId: string | null; maand: string | null
  nummer: string; merk: string; ontvanger: string; totaalIncl: number; door: string | null; sleutel: string; body: unknown
}): Promise<VerstuurUitkomst> {
  const bedrijf = await recommandBedrijf()
  if ('fout' in bedrijf) return { ok: false, status: 409, fout: bedrijf.fout }
  if (!bedrijf.geverifieerd) return { ok: false, status: 409, fout: 'NextGen Agency is in Recommand nog niet geverifieerd. Rond de verificatie af in Recommand (Bedrijven).' }

  // Claimen.
  const nu = new Date().toISOString()
  const rij = { item_id: o.itemId, invoice_id: o.invoiceId, recurring_id: o.recurringId, maand: o.maand, nummer: o.nummer, merk: o.merk, ontvanger: o.ontvanger, totaal_incl: o.totaalIncl, status: 'bezig', verstuurd_door: o.door, created_at: nu, updated_at: nu }
  let { data: claim, error } = await admin.from('factuur_peppol').insert(rij).select(VELDEN).maybeSingle()
  /** Dit is een nieuwe poging voor een verzending waarvan we niet weten of ze vertrok. */
  let opnieuw = false
  if (error) {
    if (error.code !== '23505') return { ok: false, status: 500, fout: 'De verzending kon niet bewaard worden. Er is niets verstuurd.' }
    const [{ data: opItem }, { data: opNummer }] = await Promise.all([
      admin.from('factuur_peppol').select(VELDEN).in('status', ['bezig', 'verstuurd']).eq('item_id', o.itemId).limit(1),
      admin.from('factuur_peppol').select(VELDEN).in('status', ['bezig', 'verstuurd']).eq('nummer', o.nummer).limit(1),
    ])
    const b = (opItem?.[0] ?? opNummer?.[0]) as PeppolVerzending | undefined
    if (!b) return { ok: false, status: 409, fout: 'Deze factuur wordt al verstuurd. Probeer zo opnieuw.' }
    if (b.status === 'verstuurd') return { ok: false, status: 409, fout: b.item_id === o.itemId ? 'Deze factuur is al via Peppol verstuurd.' : `Factuurnummer ${o.nummer} is al via Peppol verstuurd voor een ander item.`, verzending: b }
    // Een verzending die nog "bezig" staat: enkel overnemen als het hetzelfde item is en ze vastzit (ouder dan 3 minuten).
    if (b.item_id !== o.itemId || nogBezig(b)) return { ok: false, status: 409, fout: 'Deze factuur wordt al verstuurd. Wacht even en kijk opnieuw.', verzending: b }
    // Een ander nummer is voor Recommand een andere factuur: dan zou de klant ze twee keer kunnen krijgen.
    if (b.nummer !== o.nummer) return { ok: false, status: 409, fout: `Factuur ${b.nummer} vertrok misschien al via Peppol. Verstuur ze opnieuw met dat nummer, of kijk in Recommand bij Documenten.`, verzending: b }
    // created_at blijft de dag van de eerste poging: die staat op de factuur.
    const over = await admin.from('factuur_peppol').update({ updated_at: nu, verstuurd_door: o.door, fout: null }).eq('id', b.id).eq('status', 'bezig').select(VELDEN).maybeSingle()
    claim = over.data
    if (!claim) return { ok: false, status: 409, fout: 'Deze factuur wordt al verstuurd. Probeer zo opnieuw.' }
    opnieuw = true
  }
  const id = (claim as PeppolVerzending).id
  const bewaar = async (patch: Record<string, unknown>) => {
    const { data } = await admin.from('factuur_peppol').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select(VELDEN).maybeSingle()
    return (data as PeppolVerzending | null) ?? null
  }

  // Versturen (zelfde sleutel bij elke nieuwe poging: Recommand stuurt nooit twee keer).
  const straks = 'Probeer het over 3 minuten opnieuw: dezelfde factuur vertrekt nooit twee keer.'
  let r
  try {
    r = await rc(`/v1/${encodeURIComponent(bedrijf.id)}/send`, { method: 'POST', body: o.body, headers: { 'Idempotency-Key': `"${o.sleutel}"` } }, 40_000)
  } catch {
    const fout = `Geen antwoord van Recommand. ${straks}`
    return { ok: false, status: 504, fout, verzending: await bewaar({ fout }) }
  }
  const j = (r.json ?? {}) as { success?: boolean; id?: string; deliveryStatus?: unknown; code?: string }
  if (r.status < 300 && j.success) {
    const v = await bewaar({ status: 'verstuurd', recommand_id: j.id ?? null, levering: isLeverStatus(j.deliveryStatus) ? j.deliveryStatus : 'pending', fout: null, verstuurd_op: new Date().toISOString() })
      ?? (await tochBewaard<PeppolVerzending>(() => admin.from('factuur_peppol').select(VELDEN).eq('id', id).eq('status', 'verstuurd')))[0] ?? null
    // Niet bewaard = ze blijft op bezig staan: opnieuw proberen geeft hetzelfde antwoord en maakt het af.
    if (!v) return { ok: false, status: 500, fout: `Recommand nam de factuur aan, maar dat kon niet bewaard worden. ${straks}` }
    return { ok: true, verzending: v }
  }
  if (r.status === 409 && j.code === 'idempotency_in_progress') {
    return { ok: false, status: 409, fout: 'Recommand is deze factuur nog aan het versturen. Kijk zo opnieuw.' }
  }
  let fout: string
  const fouten = recommandFouten(j)
  // Een fout bij Recommand zelf of een onleesbaar antwoord: ook dan kan de factuur vertrokken zijn.
  const onduidelijk = r.status >= 500 || (r.status < 300 && !r.json)
  // Na een poging zonder uitkomst zegt enkel een oordeel over de factuur zelf dat ook die niet vertrok (niet: de sleutel, een limiet, andere gegevens).
  const oordeel = (r.status < 300 || r.status === 400 || r.status === 422) && j.code !== 'idempotency_conflict'
  const nogOpen = opnieuw && !oordeel
  const niets = nogOpen ? 'Of de vorige poging vertrok, is nog niet zeker.' : 'Er is niets verstuurd.'
  if (onduidelijk) fout = `Recommand gaf geen duidelijk antwoord (${r.status}). ${straks}`
  else if (r.status === 401) fout = `De API-sleutel van Recommand klopt niet. ${niets}`
  else if (r.status === 403) fout = `De API-sleutel van Recommand mag niet versturen. ${niets}`
  else if (r.status === 409 && j.code === 'idempotency_outcome_unknown') fout = 'Recommand weet niet zeker of de factuur vertrok. Kijk in Recommand bij Documenten voor je iets anders doet.'
  else if (r.status === 422 && j.code === 'idempotency_conflict') fout = 'Deze factuur werd eerder met andere gegevens verstuurd. Kijk in Recommand bij Documenten.'
  else fout = `Recommand heeft de factuur niet verstuurd${fouten.length ? '' : ` (${r.status})`}.${nogOpen ? ` ${niets}` : ''}`
  const onzeker = onduidelijk || nogOpen || j.code === 'idempotency_outcome_unknown'
  const v = await bewaar({ ...(onzeker ? {} : { status: 'mislukt' }), fout: [fout, ...fouten].join('\n').slice(0, 2000) })
  return { ok: false, status: r.status === 401 || r.status === 403 ? 409 : 422, fout, fouten, verzending: v }
}

export type Meldadres = { email: string; uitgaand: boolean; inkomend: boolean; pdf: boolean }
let meldCache: { lijst: Meldadres[]; tot: number } | null = null

/**
 * De notificatieadressen van NextGen Agency in Recommand (enkel lezen, 10 minuten
 * onthouden). Staat het verkoopadres van Clearfacts hier al met "uitgaand" aan,
 * dan stuurt Recommand zelf een kopie en sturen wij er geen tweede.
 * null = niet kunnen nakijken.
 */
export async function recommandMeldadressen(): Promise<Meldadres[] | null> {
  if (meldCache && meldCache.tot > Date.now()) return meldCache.lijst
  const bedrijf = await recommandBedrijf()
  if ('fout' in bedrijf) return null
  try {
    const r = await rc(`/v1/companies/${encodeURIComponent(bedrijf.id)}/notification-email-addresses`, {}, 6000)
    if (r.status >= 400) return null
    const j = (r.json ?? {}) as Record<string, unknown>
    const ruw = Array.isArray(j) ? j : (Object.values(j).find((v) => Array.isArray(v)) as unknown[] | undefined) ?? []
    const lijst = ruw.map((x) => (x && typeof x === 'object' ? x : {}) as Record<string, unknown>)
      .filter((x) => typeof x.email === 'string')
      .map((x) => ({ email: String(x.email).trim().toLowerCase(), uitgaand: x.notifyOutgoing === true, inkomend: x.notifyIncoming === true, pdf: x.includeAutoGeneratedPdfOutgoing === true }))
    meldCache = { lijst, tot: Date.now() + 10 * 60_000 }
    return lijst
  } catch { return null }
}

/**
 * Diagnose (enkel lezen, enkel via de beveiligde diagnoseroute): alle bedrijven in Recommand met hun
 * meldadressen (enkel domein en vinkjes) en, met een document-id, wat Recommand over die verzending bewaart
 * (enkel sleutels rond levering, mail, bijlagen en pdf; nooit de inhoud van een bestand).
 */
export async function recommandDiagnose(docId?: string | null): Promise<Record<string, unknown>> {
  const uit: Record<string, unknown> = {}
  const kort = (v: unknown, diep = 0): unknown => {
    if (typeof v === 'string') return v.length > 160 ? `(${v.length} tekens)` : v
    if (Array.isArray(v)) return diep > 4 ? `(${v.length})` : v.slice(0, 12).map((x) => kort(x, diep + 1))
    if (v && typeof v === 'object') {
      if (diep > 4) return '(object)'
      const o: Record<string, unknown> = {}
      for (const [k, w] of Object.entries(v as Record<string, unknown>)) {
        if (/base64|embeddedDocument|content|xml|secret|token|key/i.test(k) && typeof w === 'string') { o[k] = `(${w.length} tekens)`; continue }
        o[k] = kort(w, diep + 1)
      }
      return o
    }
    return v
  }
  const zoek = (v: unknown, pad = '', acc: Record<string, unknown> = {}): Record<string, unknown> => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, w] of Object.entries(v as Record<string, unknown>)) {
        const p = pad ? `${pad}.${k}` : k
        if (/email|mail|deliver|attach|filename|notif|pdf|status|channel|transmi/i.test(k)) acc[p] = kort(w)
        else if (w && typeof w === 'object') zoek(w, p, acc)
      }
    } else if (Array.isArray(v)) v.slice(0, 12).forEach((w, i) => zoek(w, `${pad}[${i}]`, acc))
    return acc
  }
  try {
    const c = await rc('/v1/companies')
    const lijst = ((c.json as { companies?: Record<string, unknown>[] } | null)?.companies ?? [])
    uit.bedrijven = await Promise.all(lijst.slice(0, 10).map(async (b) => {
      const m = await rc(`/v1/companies/${encodeURIComponent(String(b.id))}/notification-email-addresses`).catch(() => null)
      const adressen = ((m?.json as { notificationEmailAddresses?: Record<string, unknown>[] } | null)?.notificationEmailAddresses ?? [])
      return {
        naam: b.name, ondernemingsnummer: b.enterpriseNumber, status: m?.status ?? null,
        sleutels: m?.json && typeof m.json === 'object' ? Object.keys(m.json as object) : null,
        meldadressen: adressen.map((a) => ({ domein: String(a.email ?? '').split('@')[1] ?? '', uitgaand: a.notifyOutgoing, inkomend: a.notifyIncoming, pdfUit: a.includeAutoGeneratedPdfOutgoing, jsonUit: a.includeDocumentJsonOutgoing })),
      }
    }))
  } catch (e) { uit.bedrijvenFout = e instanceof Error ? e.message : 'fout' }
  if (docId && /^doc_[A-Za-z0-9]{10,40}$/.test(docId)) {
    const bedrijf = await recommandBedrijf()
    const paden = [`/v1/documents/${docId}`, ...('id' in bedrijf ? [`/v1/${encodeURIComponent(bedrijf.id)}/documents/${docId}`] : [])]
    uit.document = []
    for (const p of paden) {
      const r = await rc(p, {}, 10_000).catch(() => null)
      ;(uit.document as unknown[]).push({ pad: p.replace(/\/v1\/[^/]+\/documents/, '/v1/<bedrijf>/documents'), status: r?.status ?? null, sleutels: r?.json && typeof r.json === 'object' ? Object.keys(r.json as object) : null, velden: r?.json ? zoek(r.json) : null })
      if (r && r.status < 300) break
    }
  }
  return uit
}

/** De UBL-xml van een verstuurd document zoals Recommand het via Peppol stuurde. null = niet beschikbaar. */
export async function recommandXml(docId: string): Promise<string | null> {
  if (!/^doc_[A-Za-z0-9]{10,40}$/.test(docId) || !isGekoppeld()) return null
  try {
    const r = await rc(`/v1/documents/${encodeURIComponent(docId)}`, {}, 10_000)
    const d = (r.json as { document?: Record<string, unknown> } | null)?.document
    if (r.status !== 200 || !d) return null
    const isXml = (v: unknown): v is string => typeof v === 'string' && /^\s*(<\?xml|<([A-Za-z]+:)?(Invoice|CreditNote)\b)/.test(v)
    if (isXml(d.xml)) return d.xml
    for (const w of Object.values(d)) if (isXml(w)) return w
    return null
  } catch { return null }
}
