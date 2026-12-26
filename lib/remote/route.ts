import 'server-only'
import { NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { requireStaff } from '@/lib/supabase/server'
import { tweedeStapVoltooid } from '@/lib/twofa/server'
import { RemoteFout, wieBenIk, type Ik } from './server'

/** De ingelogde gebruiker met recht op Remote control (admin of medewerker met de module), na de tweede stap. */
export async function ikOfFout(): Promise<Ik | NextResponse> {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  if (!(await tweedeStapVoltooid(user.id))) {
    return NextResponse.json({ error: 'Bevestig eerst met je tweestapscode.', code: 'tweede_stap' }, { status: 401 })
  }
  const ik = await wieBenIk(user)
  if (!ik) return NextResponse.json({ error: 'Geen toegang tot Remote control' }, { status: 403 })
  return ik
}

export function foutAntwoord(err: unknown): NextResponse {
  if (err instanceof RemoteFout) {
    return NextResponse.json({ error: err.message, code: err.code, ...err.extra }, { status: err.status, headers: { 'Cache-Control': 'no-store' } })
  }
  return NextResponse.json({ error: safeMessage(err) }, { status: 500 })
}

export async function leesJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const t = await req.text()
    if (t.length > 20_000) return {}
    const v = t ? JSON.parse(t) : {}
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

export const UUID = /^[0-9a-f-]{36}$/i
export const GEEN_CACHE = { 'Cache-Control': 'no-store' }
