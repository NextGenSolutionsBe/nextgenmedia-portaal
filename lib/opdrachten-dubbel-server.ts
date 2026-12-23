import 'server-only'
import {
  dubbelVoorNieuweKaart, kaartVoorDocument, kiesBlijvende, samenvoegNotitie, samenvoegPatch, waaromNietSamen,
  type DocVoorKaart, type DubbelKaart, type NieuweKaart, type SamenKaart,
} from './opdrachten-dubbel'
import { voegNotitieToe, type Auteur } from './opdrachten-notities'

// Dubbele kaarten in de Pipeline (23 dec 2026): de server bij lib/opdrachten-dubbel.ts.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

const SEL = 'id, client_id, klant_vrij, titel, status, merk, bedrijf, diensten, contract_id, ngs_deal_id, created_at'
const SEL_BASIS = 'id, client_id, klant_vrij, titel, status, diensten, contract_id, created_at'
const RECHTSVORM = new Set(['bv', 'bvba', 'nv', 'vzw', 'cv', 'cvba', 'comm', 'commv', 'vof', 'srl', 'sa', 'sprl', 'gcv'])

/** Het langste woord van een naam (zonder rechtsvorm), om in de databank op te zoeken. */
function zoekWoord(naam: string | null | undefined): string | null {
  const woorden = String(naam ?? '').normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !RECHTSVORM.has(w.toLowerCase()))
  const w = woorden.sort((a, b) => b.length - a.length)[0]
  return w ? w.replace(/[%_]/g, '').slice(0, 40) : null
}

async function lees(admin: Admin, bouw: (sel: string) => Promise<{ data: unknown; error: { message: string } | null }>): Promise<DubbelKaart[]> {
  let r = await bouw(SEL)
  if (r.error) r = await bouw(SEL_BASIS)
  return (r.data ?? []) as DubbelKaart[]
}

/** Namen van de klanten en het bedrijf van de contracten op de kaarten (voor de regels). */
async function verrijk(admin: Admin, kaarten: DubbelKaart[]): Promise<DubbelKaart[]> {
  const klantIds = [...new Set(kaarten.map((k) => k.client_id).filter(Boolean))] as string[]
  const contractIds = [...new Set(kaarten.map((k) => k.contract_id).filter(Boolean))] as string[]
  const [{ data: klanten }, { data: contracten }] = await Promise.all([
    klantIds.length ? admin.from('clients').select('id, company_name').in('id', klantIds) : Promise.resolve({ data: [] }),
    contractIds.length ? admin.from('contracts').select('id, bedrijf, ngs_deal_id').in('id', contractIds) : Promise.resolve({ data: [] }),
  ])
  const naam = new Map(((klanten ?? []) as { id: string; company_name: string | null }[]).map((k) => [k.id, k.company_name]))
  const bedrijf = new Map(((contracten ?? []) as { id: string; bedrijf: string | null; ngs_deal_id: string | null }[]).map((c) => [c.id, c.ngs_deal_id ? 'nextgensolutions' : c.bedrijf]))
  return kaarten.map((k) => ({
    ...k,
    klant_naam: k.client_id ? naam.get(k.client_id) ?? null : k.klant_vrij ?? null,
    contract_bedrijf: k.contract_id ? bedrijf.get(k.contract_id) ?? null : null,
  }))
}

/** De kaarten van een klant: op dossier, en op naam (een prospect zonder dossier, of een klant met dezelfde naam). */
export async function kaartenVanKlant(admin: Admin, o: { clientId: string | null; naam: string | null }): Promise<DubbelKaart[]> {
  const woord = zoekWoord(o.naam)
  const [opDossier, opNaam, klanten] = await Promise.all([
    o.clientId ? lees(admin, (s) => admin.from('opdrachten').select(s).eq('client_id', o.clientId).order('created_at', { ascending: false }).limit(100)) : Promise.resolve([]),
    woord ? lees(admin, (s) => admin.from('opdrachten').select(s).is('client_id', null).ilike('klant_vrij', `%${woord}%`).limit(100)) : Promise.resolve([]),
    woord && !o.clientId ? admin.from('clients').select('id').ilike('company_name', `%${woord}%`).limit(25) : Promise.resolve({ data: [] }),
  ])
  const ids = ((klanten as { data: { id: string }[] | null }).data ?? []).map((k) => k.id)
  const viaKlanten = ids.length ? await lees(admin, (s) => admin.from('opdrachten').select(s).in('client_id', ids).limit(100)) : []
  const gezien = new Set<string>()
  const alle = [...opDossier, ...opNaam, ...viaKlanten].filter((k) => !gezien.has(k.id) && gezien.add(k.id))
  return verrijk(admin, alle)
}

/** Met welke bestaande kaarten zou een nieuwe kaart dubbel zijn? Leeg = mag. */
export async function zoekDubbelVoorNieuw(admin: Admin, nieuw: NieuweKaart): Promise<DubbelKaart[]> {
  const kaarten = await kaartenVanKlant(admin, { clientId: nieuw.client_id, naam: nieuw.klant_naam ?? nieuw.klant_vrij ?? null })
  return dubbelVoorNieuweKaart(nieuw, kaarten)
}

/** De bestaande kaart voor een nieuw contract of een nieuwe offerte, of null (= een nieuwe kaart). */
export async function zoekKaartVoorDocument(admin: Admin, doc: DocVoorKaart, voor: 'contract' | 'offerte'): Promise<string | null> {
  if (!doc.client_id && !doc.klant_naam) return null
  let naam = doc.klant_naam ?? null
  if (doc.client_id && !naam) {
    const { data } = await admin.from('clients').select('company_name').eq('id', doc.client_id).maybeSingle()
    naam = (data as { company_name?: string | null } | null)?.company_name ?? null
  }
  const kaarten = await kaartenVanKlant(admin, { clientId: doc.client_id, naam })
  return kaartVoorDocument({ ...doc, klant_naam: naam }, kaarten, voor)
}

// ── Samenvoegen ──────────────────────────────────────────────────────────────

/**
 * Alles wat naar een kaart verwijst. Met een vaste koppeling in de databank én de
 * koppelingen zonder (planning en sessies van Personeel, het logboek van de facturatie).
 * Bij samenvoegen verhuist alles naar de blijvende kaart: niets gaat verloren.
 */
const VERWIJZINGEN: { tabel: string; kolom: string }[] = [
  { tabel: 'opdracht_notities', kolom: 'opdracht_id' },
  { tabel: 'opdracht_taken', kolom: 'opdracht_id' },
  { tabel: 'offertes', kolom: 'opdracht_id' },
  { tabel: 'werk_bijlagen', kolom: 'opdracht_id' },
  { tabel: 'werkopdrachten', kolom: 'opdracht_id' },
  { tabel: 'uitvoering_kaarten', kolom: 'opdracht_id' },
  { tabel: 'klant_meetings', kolom: 'project_id' },
  { tabel: 'opleveringen', kolom: 'opdracht_id' },
  { tabel: 'mail_berichten', kolom: 'opdracht_id' },
  { tabel: 'mail_taken', kolom: 'opdracht_id' },
  { tabel: 'mail_projecten', kolom: 'opdracht_id' },
  { tabel: 'mail_projecten', kolom: 'lopende_opdracht_id' },
  { tabel: 'opvolg_meetings', kolom: 'opdracht_id' },
  { tabel: 'abm_bedrijven', kolom: 'opdracht_id' },
  { tabel: 'lead_bron_rijen', kolom: 'opdracht_id' },
  { tabel: 'cost_entries', kolom: 'opdracht_id' },
  { tabel: 'purchases', kolom: 'opdracht_id' },
  { tabel: 'doorverwijzingen', kolom: 'opdracht_id' },
  { tabel: 'sales_lead_opdrachten', kolom: 'bron_opdracht_id' },
  { tabel: 'personeel_planning', kolom: 'opdracht_id' },
  { tabel: 'personeel_sessies', kolom: 'opdracht_id' },
  { tabel: 'contract_facturatie_log', kolom: 'opdracht_id' },
]
const GEEN_TABEL = /does not exist|Could not find|schema cache/i

export type SamenUit =
  | { ok: true; blijft: { id: string; titel: string }; weg: Record<string, unknown> }
  | { ok: false; reden: string; status: number }

async function telVan(admin: Admin, tabel: string, kolom: string, id: string): Promise<number> {
  const { count, error } = await admin.from(tabel).select('id', { count: 'exact', head: true }).eq(kolom, id)
  return error ? 0 : count ?? 0
}

/**
 * Twee kaarten samenvoegen. De kaart met het contract (of de deal, of die het verst staat)
 * blijft; ze neemt over wat bij haar leeg is, en alles wat aan de andere kaart hing
 * (notities, taken, offertes, mails, meetings, bestanden, kosten, projecten, werkopdrachten)
 * verhuist mee. Pas daarna verdwijnt de lege kaart. Lukt een stap niet, dan stopt het
 * voor de lege kaart weg is: er gaat nooit iets verloren.
 */
export async function voegKaartenSamen(admin: Admin, aId: string, bId: string, auteur: Auteur | null): Promise<SamenUit> {
  const { data: rijen, error } = await admin.from('opdrachten').select('*').in('id', [aId, bId])
  if (error) throw new Error(error.message)
  const gevonden = (rijen ?? []) as SamenKaart[]
  if (gevonden.length !== 2) return { ok: false, reden: 'Een van de kaarten bestaat niet meer.', status: 404 }
  const [a, b] = await verrijk(admin, gevonden) as SamenKaart[]
  const reden = waaromNietSamen(a, b)
  if (reden) return { ok: false, reden, status: 409 }
  const { blijft, weg } = kiesBlijvende(a, b)

  // Wat maar één keer per kaart mag: eerst nakijken, anders zou de databank weigeren halverwege.
  for (const [tabel, kolom, wat] of [['doorverwijzingen', 'opdracht_id', 'een doorverwijzing'], ['sales_lead_opdrachten', 'bron_opdracht_id', 'een lead uit de oude pipeline']] as const) {
    if ((await telVan(admin, tabel, kolom, blijft.id)) && (await telVan(admin, tabel, kolom, weg.id))) {
      return { ok: false, reden: `Beide kaarten hebben ${wat}. Voeg ze met de hand samen.`, status: 409 }
    }
  }
  const [{ data: ukB }, { data: ukW }] = await Promise.all([
    admin.from('uitvoering_kaarten').select('soort').eq('opdracht_id', blijft.id),
    admin.from('uitvoering_kaarten').select('soort').eq('opdracht_id', weg.id),
  ])
  const soortenB = new Set(((ukB ?? []) as { soort: string }[]).map((r) => r.soort))
  if (((ukW ?? []) as { soort: string }[]).some((r) => soortenB.has(r.soort))) {
    return { ok: false, reden: 'Beide kaarten staan al op Projecten voor dezelfde dienst. Voeg ze daar eerst samen.', status: 409 }
  }

  const nu = new Date().toISOString()
  const patch = samenvoegPatch(blijft, weg)
  // Contract en deal hangen aan hoogstens één kaart: eerst los van de kaart die weggaat.
  if (patch.contract_id || patch.ngs_deal_id) {
    const los: Record<string, unknown> = { updated_at: nu }
    if (patch.contract_id) los.contract_id = null
    if (patch.ngs_deal_id) los.ngs_deal_id = null
    const { error: e } = await admin.from('opdrachten').update(los).eq('id', weg.id)
    if (e) throw new Error(e.message)
  }

  // De agendataken van de kaart die weggaat linken in hun beschrijving naar die kaart: eerst onthouden welke.
  const { data: takenW } = await admin.from('opdracht_taken').select('ag_item_id').eq('opdracht_id', weg.id)
  const agItems = ((takenW ?? []) as { ag_item_id: string | null }[]).map((t) => t.ag_item_id).filter((x): x is string => !!x)

  // Alles van de kaart die weggaat naar de blijvende kaart.
  for (const v of VERWIJZINGEN) {
    const { error: e } = await admin.from(v.tabel).update({ [v.kolom]: blijft.id }).eq(v.kolom, weg.id)
    if (e && !GEEN_TABEL.test(String(e.message))) throw new Error(`${v.tabel}: ${e.message}`)
  }
  // "Opgevolgd" in de mail-opvolging: per kaart en sleutel één rij. Wat de blijvende kaart al heeft, staat er al.
  {
    const { data: alB } = await admin.from('mail_opvolging_afgehandeld').select('sleutel').eq('opdracht_id', blijft.id)
    const al = ((alB ?? []) as { sleutel: string }[]).map((r) => r.sleutel)
    let q = admin.from('mail_opvolging_afgehandeld').update({ opdracht_id: blijft.id }).eq('opdracht_id', weg.id)
    if (al.length) q = q.not('sleutel', 'in', `(${al.map((s) => `"${s.replace(/"/g, '')}"`).join(',')})`)
    const { error: e } = await q
    if (e && !GEEN_TABEL.test(String(e.message))) throw new Error(`mail_opvolging_afgehandeld: ${e.message}`)
  }

  // De link in die agendataken wijst voortaan naar de blijvende kaart (enkel het id, de rest blijft).
  if (agItems.length) {
    const { data: items } = await admin.from('ag_items').select('id, beschrijving, beschrijving_json').in('id', agItems)
    for (const it of (items ?? []) as { id: string; beschrijving: string | null; beschrijving_json: unknown }[]) {
      const tekst = it.beschrijving ?? ''
      const json = it.beschrijving_json == null ? null : JSON.stringify(it.beschrijving_json)
      if (!tekst.includes(weg.id) && !(json ?? '').includes(weg.id)) continue
      const upd: Record<string, unknown> = {}
      if (tekst.includes(weg.id)) upd.beschrijving = tekst.split(weg.id).join(blijft.id)
      if (json && json.includes(weg.id)) upd.beschrijving_json = JSON.parse(json.split(weg.id).join(blijft.id))
      await admin.from('ag_items').update(upd).eq('id', it.id)
    }
  }

  const { error: pe } = await admin.from('opdrachten').update({ ...patch, updated_at: nu }).eq('id', blijft.id)
  if (pe) throw new Error(pe.message)
  await voegNotitieToe(admin, blijft.id, samenvoegNotitie(weg), 'systeem', auteur).catch(() => null)

  const { error: de } = await admin.from('opdrachten').delete().eq('id', weg.id)
  if (de) throw new Error(de.message)
  // De gegevens van de kaart die wegging, voor het logboek (zonder wat we er zelf bij zetten).
  const wegRij: Record<string, unknown> = { ...weg }
  delete wegRij.contract_bedrijf
  delete wegRij.klant_naam
  return { ok: true, blijft: { id: blijft.id, titel: String(blijft.titel ?? '') }, weg: wegRij }
}
