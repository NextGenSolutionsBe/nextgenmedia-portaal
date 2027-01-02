import 'server-only'
import { NextResponse } from 'next/server'
import { leesInstellingen, leesPersoon } from '@/lib/instellingen/laden'
import { magActie } from '@/lib/instellingen/model'
import { rechtVoorActie } from './rechten'

/**
 * Weigert als de rol deze knop niet mag; null = in orde. Eén van de modules volstaat, zoals in de
 * middleware. Voor "toevoegen" keek die al: dan leest dit niets.
 */
export async function weigerActie(modules: string[], actie: unknown): Promise<NextResponse | null> {
  const recht = rechtVoorActie(actie)
  if (recht === 'toevoegen') return null
  const persoon = await leesPersoon()
  if (persoon?.isAdmin) return null
  if (persoon) {
    const inst = await leesInstellingen()
    if (modules.some((m) => magActie(inst, persoon, m, recht))) return null
  }
  return NextResponse.json({ error: `Jouw rol mag hier niet ${recht}` }, { status: 403 })
}
