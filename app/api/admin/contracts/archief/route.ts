import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { archiveerContract, ARCHIEF_BUCKET } from '@/lib/contract-archief'
import { veiligeNaam, referentie } from '@/lib/contract-archief-model'
import { logAudit, requestMeta } from '@/lib/audit'
import { canonicalStatus } from '@/lib/contract-status'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { mijnContractIds } from '@/lib/contracten/zicht-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Admin = ReturnType<typeof createAdminSupabaseClient>

/** Contracten die buiten de app ondertekend werden: die krijgen geen archief/certificaat. Kolom ontbreekt → leeg. */
async function manueelGetekend(admin: Admin): Promise<Set<string>> {
  const { data, error } = await admin.from('contracts').select('id').eq('ondertekening_wijze', 'manueel')
  stopBijLeesfout({ error }) // anders krijgt een contract zonder handtekening in de app toch een certificaat
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id))
}

/**
 * GET — het contractarchief: per getekend contract de laatste archiefversie,
 * met tijdelijke downloadlinks (2 uur) zodat de browser alles als één ZIP kan
 * bundelen. Ook een lijst van getekende contracten die nog niet gearchiveerd
 * zijn (oudere contracten van vóór het archief).
 */
export async function GET() {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const [{ data: rijen, error }, { data: getekend, error: getekendFout }, manueel, mijn] = await Promise.all([
      admin.from('contract_archief').select('contract_id, versie, titel, klant_naam, signer_name, signed_at, sha256_contract, pad_contract, pad_certificaat, pad_dossier, gearchiveerd_op').order('gearchiveerd_op', { ascending: false }).limit(2000),
      admin.from('contracts').select('id, title, signed_at').eq('status', 'signed'),
      manueelGetekend(admin),
      mijnContractIds(user.id),
    ])
    if (error) throw new Error(error.message)
    stopBijLeesfout({ error: getekendFout }) // anders lijkt alles al gearchiveerd en is de ZIP stil onvolledig
    type R = { contract_id: string; versie: number; titel: string | null; klant_naam: string | null; signer_name: string | null; signed_at: string | null; sha256_contract: string; pad_contract: string; pad_certificaat: string; pad_dossier: string; gearchiveerd_op: string }
    // Enkel de hoogste versie per contract.
    const laatste = new Map<string, R>()
    for (const r of ((rijen ?? []) as R[]).filter((x) => !mijn || mijn.has(x.contract_id))) if (!laatste.has(r.contract_id) || laatste.get(r.contract_id)!.versie < r.versie) laatste.set(r.contract_id, r)

    const paden = [...laatste.values()].flatMap((r) => [r.pad_contract, r.pad_certificaat, r.pad_dossier])
    const { data: urls } = paden.length ? await admin.storage.from(ARCHIEF_BUCKET).createSignedUrls(paden, 2 * 3600) : { data: [] }
    const urlVan = new Map(((urls ?? []) as { path: string | null; signedUrl: string }[]).map((u) => [u.path ?? '', u.signedUrl]))

    const items = [...laatste.values()].map((r) => {
      const map = `${veiligeNaam(r.klant_naam, 'zonder-klant')}/${veiligeNaam(r.titel)}-${referentie(r.contract_id).toLowerCase()}`
      return {
        contract_id: r.contract_id, versie: r.versie, titel: r.titel, klant_naam: r.klant_naam, signer_name: r.signer_name, signed_at: r.signed_at,
        sha256: r.sha256_contract, gearchiveerd_op: r.gearchiveerd_op,
        bestanden: [
          { pad: `${map}/contract-getekend.pdf`, url: urlVan.get(r.pad_contract) ?? null },
          { pad: `${map}/certificaat.pdf`, url: urlVan.get(r.pad_certificaat) ?? null },
          { pad: `${map}/dossier.json`, url: urlVan.get(r.pad_dossier) ?? null },
        ],
      }
    })
    const nogNiet = ((getekend ?? []) as { id: string; title: string | null; signed_at: string | null }[]).filter((c) => !laatste.has(c.id) && !manueel.has(c.id) && (!mijn || mijn.has(c.id)))
    return NextResponse.json({ items, nogNietGearchiveerd: nogNiet.map((c) => ({ id: c.id, titel: c.title, signed_at: c.signed_at })) })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/**
 * POST { action: 'inhalen' } — alle getekende contracten die nog niet in het
 * archief staan, alsnog archiveren (zonder melding: dat zijn oude handtekeningen).
 * POST { action: 'archiveer', id } — één contract (opnieuw) archiveren.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json().catch(() => ({})) as { action?: string; id?: string }
    const admin = createAdminSupabaseClient()
    const meta = requestMeta(req)

    if (b.action === 'archiveer' && b.id) {
      const cid = String(b.id)
      if (!(await magRijZien(actor.id, 'contracts', cid))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      // Een certificaat bewijst een ondertekening: zonder ondertekening komt er geen.
      const { data: contract, error: contractFout } = await admin.from('contracts').select('status').eq('id', cid).maybeSingle()
      nietTeLezen(contractFout)
      if (!contract) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      if (canonicalStatus(contract.status) !== 'getekend') return NextResponse.json({ error: 'Enkel een getekend contract kan gearchiveerd worden.' }, { status: 409 })
      const r = await archiveerContract(admin, cid, 'handmatig', actor.email ?? null)
      return NextResponse.json({ ok: true, versie: r.versie, bestaandAl: r.bestaandAl })
    }

    if (b.action === 'inhalen') {
      const [{ data: getekend, error: getekendFout }, { data: rijen, error: archiefFout }, manueel, mijn] = await Promise.all([
        admin.from('contracts').select('id, title').eq('status', 'signed').order('signed_at', { ascending: true }),
        admin.from('contract_archief').select('contract_id'),
        manueelGetekend(admin),
        mijnContractIds(actor.id),
      ])
      stopBijLeesfout({ error: getekendFout }, { error: archiefFout })
      const al = new Set(((rijen ?? []) as { contract_id: string }[]).map((r) => r.contract_id))
      const todo = ((getekend ?? []) as { id: string; title: string | null }[]).filter((c) => !al.has(c.id) && !manueel.has(c.id) && (!mijn || mijn.has(c.id)))
      const gestart = Date.now()
      const uit: { id: string; titel: string | null; ok: boolean; fout?: string }[] = []
      for (const c of todo) {
        if (Date.now() - gestart > 45_000) break   // onder de 60 s van Vercel blijven; de rest bij een volgende klik
        try { await archiveerContract(admin, c.id, 'backfill', actor.email ?? null); uit.push({ id: c.id, titel: c.title, ok: true }) }
        catch (e) { uit.push({ id: c.id, titel: c.title, ok: false, fout: e instanceof Error ? e.message : String(e) }) }
      }
      await logAudit({
        action: 'contract.archief.inhalen', entityType: 'contract_archief', entityId: null,
        summary: `Contractarchief ingehaald: ${uit.filter((x) => x.ok).length} gearchiveerd, ${uit.filter((x) => !x.ok).length} mislukt, ${todo.length - uit.length} nog te doen`,
        actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
      })
      return NextResponse.json({ ok: true, verwerkt: uit, resterend: todo.length - uit.length })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
