import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { normaliseerDiensten, isBron, projectVerantwoordelijke, normaliseerBtw } from '@/lib/opdrachten-kanban'
import { logAudit, requestMeta } from '@/lib/audit'
import { magKaartZien } from '@/lib/bedrijven/afscherming-server'
import { weigerActie } from '@/lib/uitvoering/rechten-server'

export const dynamic = 'force-dynamic'

/**
 * POST { items: [{ id, diensten?, verantwoordelijke?, bron?, btw_nummer? }] } — kaarten in één
 * keer aanvullen, na nakijken in het venster "Kaarten aanvullen". Enkel de verantwoordelijke is
 * verplicht op een kaart; dienst en btw-nummer zijn er optioneel bij. De dienst is een voorstel uit
 * de titel: enkel op een kaart die er nog geen heeft. Het btw-nummer hoort bij de
 * klant (enkel als die er nog geen heeft), anders op de kaart (prospect). Enkel wat meegestuurd
 * wordt verandert; status en koppelingen blijven ongemoeid. Wie aan één bedrijf vastzit, past
 * enkel kaarten van dat bedrijf aan (magKaartZien).
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const geenRecht = await weigerActie(['opdrachten'], 'wijzig')
    if (geenRecht) return geenRecht
    const b = await req.json().catch(() => ({}))
    const items = Array.isArray(b.items) ? b.items.slice(0, 300) : []
    if (!items.length) return NextResponse.json({ error: 'Niets om te bewaren.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const nu = new Date().toISOString()
    let gelukt = 0
    const fouten: string[] = []
    for (const it of items as Record<string, unknown>[]) {
      const id = String(it.id ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) continue
      if (!(await magKaartZien(actor.id, id))) continue
      const patch: Record<string, unknown> = { updated_at: nu }
      if ('bron' in it) { if (it.bron && !isBron(it.bron)) continue; patch.bron = it.bron || null }
      if ('verantwoordelijke' in it) { const v = projectVerantwoordelijke(it.verantwoordelijke); if (!v) continue; patch.verantwoordelijke = v }
      // Btw-nummer (optioneel): bij de klant als die er nog geen heeft, anders op de kaart van een prospect.
      let btwBijKlant = false
      const btw = 'btw_nummer' in it ? normaliseerBtw(it.btw_nummer) : null
      if (btw || 'diensten' in it) {
        // Niet te lezen: deze kaart telt als niet gelukt, en een dienst of btw-nummer dat er al staat overschrijven we nooit.
        const { data: kaart, error: kaartFout } = await admin.from('opdrachten').select('client_id, btw_nummer, diensten').eq('id', id).maybeSingle()
        if (kaartFout) { fouten.push(kaartFout.message); continue }
        const k = (kaart ?? {}) as { client_id?: string | null; btw_nummer?: string | null; diensten?: string[] | null }
        if ('diensten' in it && !k.diensten?.length) patch.diensten = normaliseerDiensten(it.diensten)
        if (btw && k.client_id) {
          const { data: kl, error: klantFout } = await admin.from('clients').select('btw_nummer').eq('id', k.client_id).maybeSingle()
          if (klantFout) { fouten.push(klantFout.message); continue }
          if (!normaliseerBtw((kl as { btw_nummer?: string | null } | null)?.btw_nummer)) {
            const { error } = await admin.from('clients').update({ btw_nummer: btw }).eq('id', k.client_id)
            if (error) fouten.push(error.message); else btwBijKlant = true
          }
        } else if (btw && kaart && !normaliseerBtw(k.btw_nummer)) patch.btw_nummer = btw
      }
      if (Object.keys(patch).length === 1) { if (btwBijKlant) gelukt++; continue }
      const { error } = await admin.from('opdrachten').update(patch).eq('id', id)
      if (error) fouten.push(error.message); else gelukt++
    }
    if (!gelukt && fouten.length) throw new Error(fouten[0])
    const meta = requestMeta(req)
    await logAudit({
      action: 'opdracht.aanvullen', entityType: 'opdracht', entityId: null,
      summary: `${gelukt} opdracht${gelukt === 1 ? '' : 'en'} aangevuld (verantwoordelijke, dienst of btw)`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
    })
    return NextResponse.json({ ok: true, gelukt, mislukt: fouten.length })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
