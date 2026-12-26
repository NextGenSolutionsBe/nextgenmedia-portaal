/**
 * Na het omzetten (9 dec 2026): de oude taak afvinken met een regel onderaan
 * "Omgezet naar …". Niets wordt verwijderd; de taak blijft bij Afgevinkt.
 * Klein en zonder de rest van de agenda, zodat de Shoot planner het ook kan laden.
 */
import { omzetNotitie, type OmzetNaar } from '@/lib/agenda/omzetten'
import { vandaag } from '@/lib/agenda/model'

async function json<T>(res: Response): Promise<T> {
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((j as { error?: string }).error ?? 'Er ging iets mis')
  return j as T
}

export async function markeerOmgezet(itemId: string, naar: OmzetNaar, wat: string): Promise<void> {
  const d = await json<{ item: { beschrijving: string | null; status: string } }>(await fetch(`/api/admin/agenda?item=${encodeURIComponent(itemId)}`, { cache: 'no-store' }))
  if (d.item.status === 'klaar') return
  await json(await fetch('/api/admin/agenda', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actie: 'item.wijzig', id: itemId, status: 'klaar', beschrijving: omzetNotitie(d.item.beschrijving, naar, wat, vandaag()) }),
  }))
}
