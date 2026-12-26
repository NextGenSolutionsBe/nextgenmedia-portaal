import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import {
  MedewerkerFout, wieBenIk, dossierWerking, teBeslissen, gebrokenVennoten, zetDossier, zetVastGesprek, stopVastGesprek,
  zetZiekte, wijzigZiekte, beslisVerlof, beoordeel, zetTellerTerug, beslisGebroken, maakGebrokenOngedaan, zetStap, verschuifDeadline,
} from '@/lib/team/medewerkers-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'

export const dynamic = 'force-dynamic'

/**
 * Medewerkers (werking versie 3, fase 4), enkel voor de zaakvoerders:
 *  GET ?deel=dossier&personeel=<id> → groeifase, 1-op-1, verlof, ziekte, tellers en gebroken afspraken van één medewerker
 *  GET ?deel=beslissen              → wat op jou wacht: verlof, controles, gebroken afspraken en open stappen
 *  GET ?deel=vennoten               → de gebroken afspraken van de vennoten (bovenaan het weekoverleg)
 *  POST { actie, … }                → dossier, een_op_een.vast|stop, ziekte, ziekte.wijzig, verlof.beslis,
 *                                     nakijken.beoordeel|terug, gebroken.beslis|ongedaan|stap, deadline.verschuif
 * De app plant en registreert niets vanzelf: elke actie is een klik.
 */
async function ik() {
  const user = await requireAdmin()
  if (!user) return null
  const admin = createAdminSupabaseClient()
  return { admin, ik: await wieBenIk(admin, { userId: user.id, isAdmin: true, naam: null, email: user.email ?? null }) }
}

function fout(e: unknown, plek: string) {
  if (e instanceof MedewerkerFout) return NextResponse.json({ error: e.message }, { status: e.status })
  return NextResponse.json({ error: safeMessage(e, plek) }, { status: 500 })
}

export async function GET(req: NextRequest) {
  try {
    const c = await ik()
    if (!c) return NextResponse.json({ error: 'Enkel voor de zaakvoerders.' }, { status: 403 })
    const sp = req.nextUrl.searchParams
    const deel = sp.get('deel')
    const kop = { headers: { 'Cache-Control': 'no-store' } }
    if (deel === 'dossier') return NextResponse.json(await dossierWerking(c.admin, c.ik, String(sp.get('personeel') ?? '')), kop)
    if (deel === 'beslissen') return NextResponse.json(await teBeslissen(c.admin, c.ik), kop)
    if (deel === 'vennoten') return NextResponse.json(await gebrokenVennoten(c.admin), kop)
    return NextResponse.json({ error: 'Onbekend deel.' }, { status: 400 })
  } catch (e) { return fout(e, 'medewerkers.GET') }
}

async function postMetAkkoord(req: NextRequest) {
  try {
    const c = await ik()
    if (!c) return NextResponse.json({ error: 'Enkel voor de zaakvoerders.' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const { admin, ik: mij } = c
    switch (b.actie) {
      case 'dossier': await zetDossier(admin, mij, b); return NextResponse.json({ ok: true })
      case 'een_op_een.vast': return NextResponse.json({ ok: true, ...(await zetVastGesprek(admin, mij, b)) })
      case 'een_op_een.stop': await stopVastGesprek(admin, mij, b.personeel); return NextResponse.json({ ok: true })
      case 'ziekte': return NextResponse.json({ ok: true, ...(await zetZiekte(admin, mij, b)) })
      case 'ziekte.wijzig': await wijzigZiekte(admin, mij, b); return NextResponse.json({ ok: true })
      case 'verlof.beslis': return NextResponse.json({ ok: true, ...(await beslisVerlof(admin, mij, b)) })
      case 'nakijken.beoordeel': return NextResponse.json({ ok: true, ...(await beoordeel(admin, mij, b)) })
      case 'nakijken.terug': await zetTellerTerug(admin, mij, b.user_id, b.soort); return NextResponse.json({ ok: true })
      case 'gebroken.beslis': return NextResponse.json({ ok: true, ...(await beslisGebroken(admin, mij, b)) })
      case 'gebroken.ongedaan': await maakGebrokenOngedaan(admin, mij, b.id); return NextResponse.json({ ok: true })
      case 'gebroken.stap': return NextResponse.json({ ok: true, ...(await zetStap(admin, mij, b.id)) })
      case 'punt.besproken': {
        if (typeof b.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.id)) throw new MedewerkerFout('Onbekend punt.')
        const { error } = await admin.from('een_op_een_punten').update({ besproken_op: new Date().toISOString() }).eq('id', b.id).is('besproken_op', null)
        if (error) throw new Error(error.message)
        return NextResponse.json({ ok: true })
      }
      case 'deadline.verschuif': return NextResponse.json({ ok: true, ...(await verschuifDeadline(admin, mij, b)) })
      default: return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
    }
  } catch (e) { return fout(e, 'medewerkers.POST') }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['verlof'], postMetAkkoord)
