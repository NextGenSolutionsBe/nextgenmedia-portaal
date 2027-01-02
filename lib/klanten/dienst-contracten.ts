/**
 * Startdatum, einddatum en looptijd per dienst (service_contracts).
 * De tabel heeft in de databank enkel start_date, end_date en duration_months
 * (geen model, status, config of renewal_reminder_at). Een kolom die niet
 * bestaat valt weg in plaats van het hele bewaren te laten mislukken.
 */

type Fout = { message?: string }
type Rij = Record<string, unknown>

/** De kolom die volgens de databank niet bestaat, of null bij een andere fout. */
export function ontbrekendeKolom(fout: Fout): string | null {
  const m = String(fout.message ?? '').match(/'([^']+)' column|column "([^"]+)"|column [a-z_]+\.([a-z_]+) does not exist/)
  return m?.[1] ?? m?.[2] ?? m?.[3] ?? null
}

export async function schrijfVeerkrachtig(doe: (p: Rij) => PromiseLike<{ error: Fout | null }>, patch: Rij): Promise<Fout | null> {
  const p = { ...patch }
  for (let i = 0; i < 10; i++) {
    const { error } = await doe(p)
    if (!error) return null
    const kolom = ontbrekendeKolom(error)
    if (!kolom || !(kolom in p)) return error
    delete p[kolom]
    if (Object.keys(p).length === 0) return null
  }
  return null
}

export function plusMaanden(iso: string, maanden: number): string {
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + maanden)
  return d.toISOString().slice(0, 10)
}

/** Het model per dienst, zoals het bij een nieuwe klant en bij een later toegevoegde dienst hoort. */
export const DIENST_MODEL: Record<string, string> = {
  'social-media': 'social_recurring',
  'webdesign': 'webdesign_project',
  'marketing-consultancy': 'consultancy_hours',
  'grafisch-ontwerp': 'design_project',
  'ads': 'ads_retainer',
  'foto-video': 'photo_video_project',
}

/** Eén rij van een nieuwe dienst. `start` = JJJJ-MM of JJJJ-MM-DD; telt altijd vanaf de eerste van die maand. */
export function dienstContract(o: { clientId: string; slug: string; model?: string; start: string; maanden: number; config: Rij }): Rij {
  const start = `${o.start.slice(0, 7)}-01`
  const einde = plusMaanden(start, o.maanden)
  return {
    client_id: o.clientId, service_slug: o.slug, model: o.model ?? DIENST_MODEL[o.slug] ?? 'design_project',
    status: 'pending', start_date: start, end_date: einde, duration_months: o.maanden,
    renewal_reminder_at: plusMaanden(einde, -1), config: o.config,
  }
}

/** Alle rijen van een nieuwe klant in één keer. Geeft de fout terug als er niets bewaard is. */
export async function bewaarDienstContracten(insert: (rijen: Rij[]) => PromiseLike<{ error: Fout | null }>, rijen: Rij[]): Promise<Fout | null> {
  let p = rijen.map((r) => ({ ...r }))
  for (let i = 0; i < 10; i++) {
    const { error } = await insert(p)
    if (!error) return null
    const kolom = ontbrekendeKolom(error)
    if (!kolom || !p.some((r) => kolom in r)) return error
    // Zonder model is een onderhoudsrij niet te onderscheiden van het websiteproject. Het onderhoud staat op de klant zelf.
    if (kolom === 'model') p = p.filter((r) => r.model !== 'webdesign_maintenance')
    for (const r of p) delete r[kolom]
  }
  return { message: 'Bewaren mislukt na meerdere pogingen' }
}
