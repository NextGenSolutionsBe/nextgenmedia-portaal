import 'server-only'
import { kolomVan } from '@/lib/opdrachten-kanban'
import type { OpdrachtStatus } from '@/lib/opdrachten'
import { klantFout, klantOntbreekt, type KlantVoorKaart, type PipelineKeuze } from './opdrachten-keuze'
import { nietTeLezen } from '@/lib/leesfout'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
const TESTKLANT = /^test$/i

export type KlantKaartInfo = KlantVoorKaart & { id: string; contact: string | null; ontbreekt: string[]; test: boolean }

export async function klantVoorKaart(admin: Admin, clientId: string | null | undefined): Promise<KlantKaartInfo | null> {
  if (!clientId) return null
  const { data } = await admin.from('clients')
    .select('id, company_name, contact_name, btw_nummer, adres_straat, adres_postcode, adres_gemeente').eq('id', clientId).maybeSingle()
  if (!data) return null
  const r = data as { id: string; company_name: string | null; contact_name: string | null; btw_nummer: string | null; adres_straat: string | null; adres_postcode: string | null; adres_gemeente: string | null }
  const k: KlantVoorKaart = { naam: r.company_name, btw: r.btw_nummer, straat: r.adres_straat, postcode: r.adres_postcode, gemeente: r.adres_gemeente }
  const test = TESTKLANT.test(String(r.company_name ?? '').trim())
  return { ...k, id: r.id, contact: r.contact_name, ontbreekt: test ? [] : klantOntbreekt(k), test }
}

export type KaartKeuze = { id: string; naam: string; titel: string | null; kolom: string; verantwoordelijke: string | null; merk: string | null; heeftContract: boolean; vanKlant: boolean }

const LOPEND = new Set(['potentieel', 'offerte', 'geaccepteerd', 'contract', 'getekend', 'uitvoering'])

/** Kaarten om aan te koppelen: eerst die van de klant, en (met `q`) andere lopende kaarten op naam. */
export async function kaartenVoorKeuze(admin: Admin, o: { clientId: string | null; voor: 'contract' | 'offerte'; q?: string | null; mag?: (id: string) => Promise<boolean> }): Promise<KaartKeuze[]> {
  const sel = 'id, titel, status, client_id, klant_vrij, contract_id, verantwoordelijke, merk'
  type Rij = { id: string; titel: string | null; status: OpdrachtStatus; client_id: string | null; klant_vrij: string | null; contract_id: string | null; verantwoordelijke: string | null; merk: string | null }
  const rijen: Rij[] = []
  if (o.clientId) {
    const { data } = await admin.from('opdrachten').select(sel).eq('client_id', o.clientId).order('created_at', { ascending: false }).limit(40)
    rijen.push(...((data ?? []) as Rij[]))
  }
  const q = String(o.q ?? '').trim().replace(/[%_,()]/g, ' ').slice(0, 60)
  if (q.length >= 2) {
    const [{ data: perNaam }, { data: klanten }] = await Promise.all([
      admin.from('opdrachten').select(sel).or(`klant_vrij.ilike.%${q}%,titel.ilike.%${q}%`).order('created_at', { ascending: false }).limit(25),
      admin.from('clients').select('id').ilike('company_name', `%${q}%`).limit(25),
    ])
    rijen.push(...((perNaam ?? []) as Rij[]))
    const ids = ((klanten ?? []) as { id: string }[]).map((k) => k.id)
    if (ids.length) {
      const { data } = await admin.from('opdrachten').select(sel).in('client_id', ids).order('created_at', { ascending: false }).limit(40)
      rijen.push(...((data ?? []) as Rij[]))
    }
  }
  const gezien = new Set<string>()
  const lopend = rijen.filter((r) => !gezien.has(r.id) && gezien.add(r.id) && LOPEND.has(kolomVan(r.status)))
    // Een contract kan enkel op een kaart zonder contract; een kaart van een andere klant niet.
    .filter((r) => (o.voor === 'offerte' || !r.contract_id) && (!r.client_id || !o.clientId || r.client_id === o.clientId))
  const klantIds = [...new Set(lopend.map((r) => r.client_id).filter(Boolean))] as string[]
  const { data: namen } = klantIds.length ? await admin.from('clients').select('id, company_name').in('id', klantIds) : { data: [] }
  const naamVan = new Map(((namen ?? []) as { id: string; company_name: string | null }[]).map((k) => [k.id, k.company_name ?? '']))
  const uit: KaartKeuze[] = []
  for (const r of lopend.slice(0, 40)) {
    if (o.mag && !(await o.mag(r.id))) continue
    uit.push({
      id: r.id, naam: (r.client_id ? naamVan.get(r.client_id) : r.klant_vrij) || r.titel || 'Kaart', titel: r.titel, kolom: kolomVan(r.status),
      verantwoordelijke: r.verantwoordelijke, merk: r.merk, heeftContract: !!r.contract_id, vanKlant: !!o.clientId && r.client_id === o.clientId,
    })
  }
  return uit.sort((a, b) => Number(b.vanKlant) - Number(a.vanKlant))
}

/** Nakijken vóór er iets gemaakt wordt: de klant is volledig en de gekozen kaart past. Null = in orde. */
export async function controleerPipelineKeuze(admin: Admin, keuze: PipelineKeuze, o: { clientId: string | null; voor: 'contract' | 'offerte' }): Promise<string | null> {
  const klant = await klantVoorKaart(admin, o.clientId)
  if (!klant) return klantFout(['klant'])
  if (klant.test) return null
  const fout = klantFout(klant.ontbreekt)
  if (fout) return fout
  if (keuze.soort === 'bestaand') {
    const { data, error: leesFout } = await admin.from('opdrachten').select('id, status, client_id, contract_id').eq('id', keuze.opdrachtId).maybeSingle()
    nietTeLezen(leesFout)
    const k = data as { id: string; status: OpdrachtStatus; client_id: string | null; contract_id: string | null } | null
    if (!k) return 'Die kaart bestaat niet (meer). Kies een andere kaart of maak een nieuwe.'
    if (!LOPEND.has(kolomVan(k.status))) return 'Die kaart is afgerond of verloren. Kies een lopende kaart of maak een nieuwe.'
    if (k.client_id && k.client_id !== o.clientId) return 'Die kaart hoort bij een andere klant.'
    if (o.voor === 'contract' && k.contract_id) return 'Die kaart heeft al een contract. Kies een andere kaart of maak een nieuwe.'
  }
  return null
}
