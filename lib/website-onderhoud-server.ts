import 'server-only'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { stopBijLeesfout } from '@/lib/leesfout'
import { onderhoudStand, maandBrussel, type OnderhoudStand, type OnderhoudWerk } from '@/lib/website-onderhoud'

/**
 * Website-onderhoud met uren op de server (werking versie 3, fase 6b): de
 * stand van deze maand per klant, uit de afgeronde onderhoudsaanvragen
 * (webdesign_change_requests.besteed_minuten, afgerond_op). Vóór de migratie
 * (kolommen ontbreken) is er gewoon geen stand.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

type KlantRij = { id: string; company_name?: string | null; onderhoud_pakket?: string | null; onderhoud_database?: boolean | null; maintenance_included?: boolean | null; maintenance_start_date?: string | null }

/** Begin van vorige maand (UTC, ruim genomen) om enkel de nodige aanvragen te lezen. */
function vanaf(nu: Date): string {
  const d = new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth() - 1, 1))
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString()
}

async function werkVan(admin: Admin, ids: string[], nu: Date): Promise<Map<string, OnderhoudWerk[]>> {
  const per = new Map<string, OnderhoudWerk[]>()
  if (!ids.length) return per
  const { data, error } = await admin.from('webdesign_change_requests').select('client_id, besteed_minuten, afgerond_op')
    .in('client_id', ids).not('afgerond_op', 'is', null).gte('afgerond_op', vanaf(nu)).limit(5000)
  stopBijLeesfout({ error }) // anders lijkt er deze maand nog niets gebruikt
  for (const r of (data ?? []) as (OnderhoudWerk & { client_id: string })[]) {
    const l = per.get(r.client_id) ?? []
    l.push({ besteed_minuten: r.besteed_minuten, afgerond_op: r.afgerond_op })
    per.set(r.client_id, l)
  }
  return per
}

/** De stand van deze maand voor één klant, of null (geen onderhoud of geen pakket). */
export async function standVoorKlant(admin: Admin, klant: KlantRij, nu = new Date()): Promise<OnderhoudStand | null> {
  if (!klant.maintenance_included || !klant.onderhoud_pakket) return null
  const [werk, inst] = await Promise.all([werkVan(admin, [klant.id], nu), leesInstellingen()])
  return onderhoudStand({ pakket: klant.onderhoud_pakket, werk: werk.get(klant.id) ?? [], maand: maandBrussel(nu), start: klant.maintenance_start_date ?? null, instellingen: inst.werking.uitvoering })
}

/** De stand per klant voor alle klanten met onderhoud en een pakket (overzicht en meldingen). */
export async function standenVanKlanten(admin: Admin, nu = new Date()): Promise<{ klant: KlantRij; stand: OnderhoudStand }[]> {
  const { data, error } = await admin.from('clients').select('id, company_name, onderhoud_pakket, onderhoud_database, maintenance_included, maintenance_start_date')
    .eq('maintenance_included', true).not('onderhoud_pakket', 'is', null).limit(1000)
  stopBijLeesfout({ error })
  const klanten = (data ?? []) as KlantRij[]
  if (!klanten.length) return []
  const [werk, inst] = await Promise.all([werkVan(admin, klanten.map((k) => k.id), nu), leesInstellingen()])
  const maand = maandBrussel(nu)
  return klanten.map((klant) => {
    const stand = onderhoudStand({ pakket: klant.onderhoud_pakket, werk: werk.get(klant.id) ?? [], maand, start: klant.maintenance_start_date ?? null, instellingen: inst.werking.uitvoering })
    return stand ? { klant, stand } : null
  }).filter((x): x is { klant: KlantRij; stand: OnderhoudStand } => !!x)
}

