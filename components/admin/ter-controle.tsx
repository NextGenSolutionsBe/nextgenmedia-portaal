'use client'

import { zekerWeten } from '@/lib/bevestig'
import { toast } from 'sonner'

/**
 * De eerste keren nakijken (werking versie 3, fase 4), in het scherm. Weigert de
 * server iets omdat het eerst nagekeken moet worden (409 met `controle`), dan
 * vraagt dit of het ter controle mag en zet het daar. De verantwoordelijke keurt
 * goed in Personeel → Te beslissen; daarna verstuurt de medewerker het zelf.
 */

export type Controle = { soort: string; ref: string; titel: string; href: string | null }
type Antwoord = { error?: string; controle?: Controle; wacht?: boolean }

/** Zet dit werk ter controle (na een vraag). Geeft altijd true: de klik is afgehandeld. */
export async function vraagTerControle(c: Controle, uitleg?: string): Promise<boolean> {
  if (!(await zekerWeten(`${uitleg ?? 'Dit wordt eerst nagekeken.'}\n\nNu ter controle zetten?`))) return true
  try {
    const r = await fetch('/api/admin/account/medewerker', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'nakijken.aanvragen', ...c }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error((j as { error?: string }).error || 'Ter controle zetten mislukt')
    toast.success('Staat ter controle. Je krijgt een melding zodra het goedgekeurd is.')
  } catch (e) { toast.error(e instanceof Error ? e.message : 'Ter controle zetten mislukt') }
  return true
}

/** Antwoord van de server nakijken. true = het ging om nakijken en is afgehandeld (niets anders tonen). */
export async function naControle(res: Response): Promise<boolean> {
  if (res.status !== 409) return false
  const j = (await res.json().catch(() => ({}))) as Antwoord
  return naControleJson(j)
}

/** Zelfde, voor wie de json al las. */
export async function naControleJson(j: Antwoord): Promise<boolean> {
  if (j.wacht) { toast.message(j.error ?? 'Dit staat al ter controle.'); return true }
  if (!j.controle) return false
  return vraagTerControle(j.controle, j.error)
}
