import { safeMessage } from '@/lib/api-error'
import { NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { metricoolConfigured, listBrands } from '@/lib/metricool'
import { vastVoor, klantenVoor } from '@/lib/bedrijven/afscherming-server'
import { stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// GET — alle Metricool-merken + de huidige app-klant-koppelingen (voor het koppelscherm).
export async function GET() {
  try {
    const ik = await requireStaff()
    if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!metricoolConfigured()) {
      return NextResponse.json({ configured: false, brands: [], clients: [] })
    }
    const admin = createAdminSupabaseClient()
    const brandsPromise = listBrands()
    brandsPromise.catch(() => null) // Een fout van Metricool volgt hieronder, waar we erop wachten.

    // Veerkrachtig: als de metricool-kolommen nog niet gemigreerd zijn, valt de
    // query terug op enkel id+naam zodat de klantenlijst tóch verschijnt.
    let migrated = true
    let clients: Array<{ id: string; company_name: string; metricool_blog_id: string | null; metricool_brand_name: string | null; metricool_feedback_url: string | null }> = []
    // Eerst met feedbacklink; ontbreekt die kolom nog, dan zonder; anders enkel id+naam.
    const met = await admin.from('clients')
      .select('id, company_name, metricool_blog_id, metricool_brand_name, metricool_feedback_url')
      .order('company_name', { ascending: true })
    // Enkel een kolom die nog ontbreekt; is de databank even niet te lezen, dan stopt het hier.
    stopBijLeesfout(met)
    if (!met.error) {
      clients = (met.data ?? []) as typeof clients
    } else {
      const full = await admin.from('clients')
        .select('id, company_name, metricool_blog_id, metricool_brand_name')
        .order('company_name', { ascending: true })
      stopBijLeesfout(full)
      if (full.error) {
        migrated = false
        const basic = await admin.from('clients').select('id, company_name').order('company_name', { ascending: true })
        stopBijLeesfout(basic)
        clients = (basic.data ?? []).map((c) => ({ ...c, metricool_blog_id: null, metricool_brand_name: null, metricool_feedback_url: null }))
      } else {
        clients = ((full.data ?? []) as Array<Omit<(typeof clients)[number], 'metricool_feedback_url'>>).map((c) => ({ ...c, metricool_feedback_url: null }))
      }
    }

    // Wie aan één bedrijf vastzit: enkel de klanten van dat bedrijf.
    const vast = await vastVoor(ik.id)
    if (vast) { const mijn = await klantenVoor(ik.id, vast); clients = clients.filter((c) => mijn.has(c.id)) }

    const brands = await brandsPromise
    return NextResponse.json({ configured: true, migrated, brands, clients })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
