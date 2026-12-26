import { toast } from 'sonner'
import type { KlantOptie } from '@/components/admin/klant-kiezer'
import { HERKANS_HEADER, isHerkansbaar } from '@/lib/snel-laden-regels'

const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * De klanten voor een keuzelijst. Hapert het laden, dan probeert de app het zelf nog twee keer; lukt het dan nog niet,
 * dan staat dat er: een lege lijst lijkt anders "geen klanten", en dan maakt iemand een klant die er al is.
 * Zegt de middleware dat de databank het druk heeft, dan vroeg de browser het zelf al drie keer (lib/snel-laden.ts):
 * dan meteen de melding, en niet nog eens zes vragen erbovenop.
 */
export async function haalKlanten(): Promise<KlantOptie[]> {
  for (const straks of [700, 1500, 0]) {
    try {
      const r = await fetch('/api/admin/clients-list', { cache: 'no-store' })
      const j = await r.json()
      if (r.ok) return (j.clients ?? []) as KlantOptie[]
      // Geen toegang is geen storing.
      if (r.status === 401 || r.status === 403) return []
      if (isHerkansbaar(r.status, r.headers.get(HERKANS_HEADER))) break
    } catch { /* nog eens */ }
    if (straks) await wacht(straks)
  }
  toast.error('De klanten konden niet geladen worden. Herlaad de pagina.')
  return []
}
