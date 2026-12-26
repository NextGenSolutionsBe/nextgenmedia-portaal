import 'server-only'
import { stopBijLeesfout } from '@/lib/leesfout'
import { datumKort, deadlineVanTaak, herinneringVoor, isAfgewerkt, ondernemingLabel, resterend, rodeWaarschuwing, type FiscaleTaak } from '@/lib/fiscaal/model'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

/** De fiscale taken waarvan een herinnering loopt (30, 14, 7, 3, 1 dagen vooraf, op de dag zelf of te laat). Enkel lezen. */
export async function fiscaleHerinneringen(admin: Admin): Promise<{ taak: FiscaleTaak; drempel: number; deadline: string }[]> {
  const vandaag = vandaagBrussel()
  const { data, error } = await admin.from('fiscale_taken')
    .select('id, sleutel, serie, soort, onderneming, categorie, titel, aangifteperiode, wettelijke_deadline, interne_deadline, startdatum, status, actief, bedrag_te_betalen, betaling_uitgevoerd, herinneringen, deadline_te_bevestigen')
    .eq('actief', true).not('status', 'in', '(betaald,niet_van_toepassing,oninbaar)').limit(1000)
  stopBijLeesfout({ error })
  const uit: { taak: FiscaleTaak; drempel: number; deadline: string }[] = []
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    const t = { ...r, bedrag_te_betalen: r.bedrag_te_betalen == null ? null : Number(r.bedrag_te_betalen), herinneringen: Array.isArray(r.herinneringen) ? r.herinneringen : [] } as unknown as FiscaleTaak
    if (isAfgewerkt(t)) continue
    const h = herinneringVoor(t, vandaag)
    if (h) uit.push({ taak: t, drempel: h.drempel, deadline: h.deadline })
  }
  return uit.sort((a, b) => a.deadline.localeCompare(b.deadline))
}

/** Regel voor Op te volgen en de meldingen. */
export function fiscaleRegel(t: FiscaleTaak, vandaag = vandaagBrussel()): { sub: string; dringend: boolean } {
  const d = deadlineVanTaak(t)
  const welke = t.wettelijke_deadline ? 'Wettelijke deadline' : t.soort === 'opvolging' ? 'Opvolgen' : 'Interne deadline'
  return {
    sub: `${ondernemingLabel(t.onderneming)} · ${welke} ${d ? datumKort(d) : ''} · ${resterend(d, vandaag)}`.slice(0, 120),
    dringend: rodeWaarschuwing(t, vandaag) || (!!d && d < vandaag),
  }
}

/** Meldingen: één per bereikte herinnering (30, 14, 7, 3, 1, 0 dagen en te laat), zodat elke drempel opnieuw opvalt. */
export async function fiscaalMeldingen(admin: Admin) {
  const vandaag = vandaagBrussel()
  return (await fiscaleHerinneringen(admin)).slice(0, 30).map(({ taak, drempel, deadline }) => ({
    id: `fiscaal:${taak.id}:${drempel}`, kind: 'fiscaal', priority: (drempel <= 7 ? 'high' : 'med') as 'high' | 'med',
    title: `${drempel < 0 ? 'Te laat' : drempel === 0 ? 'Vandaag' : `Over ${drempel === 1 ? '1 dag' : `${drempel} dagen`}`}: ${taak.titel} (${ondernemingLabel(taak.onderneming)}), ${resterend(deadline, vandaag).toLowerCase()}`,
    date: deadline, href: `/admin/fiscaal?taak=${taak.id}`,
  }))
}
