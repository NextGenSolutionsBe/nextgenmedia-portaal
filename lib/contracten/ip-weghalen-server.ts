import type { SupabaseClient } from '@supabase/supabase-js'
import { logContractEvent } from '@/lib/contract-audit'
import { haalIpUitPdf } from './ip-weghalen'

type Admin = SupabaseClient

export type IpBestand = { soort: 'klant' | 'getekend'; pad: string; weg: number; ipNogErin: boolean; naamErin: boolean; nieuwPad?: string }
export type IpUitkomst = { ok: boolean; toegepast: boolean; bestanden: IpBestand[]; fout?: string }

/**
 * Het IP-adres van de ondertekenaar uit de getekende pdf's van één contract halen
 * (op vraag, 3 dec 2026). Enkel de tekst " · IP: …" onder de handtekening gaat weg.
 * Elke pdf komt op een nieuw pad, de vorige blijft bewaard; klant_getekend_pdf_path
 * en signed_pdf_path wijzen daarna naar de nieuwe. Het IP-adres zelf blijft in de
 * databank (contract_signatures), op het certificaat en in het archief als bewijs.
 * Zonder `toepassen` = proef: enkel nakijken, niets bewaard.
 */
export async function ipVanContractPdf(admin: Admin, contractId: string, opts: { toepassen: boolean; door?: string | null }): Promise<IpUitkomst> {
  const { data: c, error } = await admin.from('contracts').select('id, signed_pdf_path, klant_getekend_pdf_path').eq('id', contractId).maybeSingle()
  if (error || !c) return { ok: false, toegepast: false, bestanden: [], fout: error ? 'Het contract kon niet gelezen worden. Probeer het opnieuw.' : 'Contract niet gevonden.' }
  const { data: sig, error: sigFout } = await admin.from('contract_signatures').select('signer_name, ip_address').eq('contract_id', contractId).order('signed_at', { ascending: false }).limit(1).maybeSingle()
  if (sigFout) return { ok: false, toegepast: false, bestanden: [], fout: 'De handtekening kon niet gelezen worden. Probeer het opnieuw.' }
  const ip = String(sig?.ip_address ?? '').trim()
  const naam = String(sig?.signer_name ?? '').trim()
  if (!ip || !naam) return { ok: false, toegepast: false, bestanden: [], fout: 'Geen handtekening met IP-adres gevonden.' }

  const signed = (c.signed_pdf_path as string | null) ?? null
  const klant = (c.klant_getekend_pdf_path as string | null) ?? null
  const paden: Array<{ soort: IpBestand['soort']; pad: string }> = []
  if (klant) paden.push({ soort: 'klant', pad: klant })
  if (signed && signed !== klant) paden.push({ soort: 'getekend', pad: signed })
  if (!paden.length) return { ok: false, toegepast: false, bestanden: [], fout: 'Geen getekende pdf.' }

  const tijdstip = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
  const bestanden: IpBestand[] = []
  const nieuw: Array<{ soort: IpBestand['soort']; pad: string; bytes: Uint8Array }> = []
  for (const p of paden) {
    const { data: blob, error: dl } = await admin.storage.from('contracts').download(p.pad)
    if (dl || !blob) return { ok: false, toegepast: false, bestanden, fout: `Pdf niet te openen (${p.soort}).` }
    const r = await haalIpUitPdf(new Uint8Array(await blob.arrayBuffer()), ip, naam)
    const map = p.pad.includes('/') ? p.pad.slice(0, p.pad.lastIndexOf('/')) : 'signed'
    const nieuwPad = `${map}/${contractId}-zonder-ip-${tijdstip}.pdf`
    bestanden.push({ soort: p.soort, pad: p.pad, weg: r.weg, ipNogErin: r.ipNogErin, naamErin: r.naamErin, nieuwPad })
    nieuw.push({ soort: p.soort, pad: nieuwPad, bytes: r.bytes })
  }
  const fout = bestanden.find((b) => b.weg === 0 || b.ipNogErin || !b.naamErin)
  if (fout) return { ok: false, toegepast: false, bestanden, fout: `Niet veilig aan te passen (${fout.soort}): ${fout.weg === 0 ? 'IP niet gevonden' : fout.ipNogErin ? 'IP staat er nog' : 'naam niet meer gevonden'}.` }
  if (!opts.toepassen) return { ok: true, toegepast: false, bestanden }

  for (const n of nieuw) {
    const { error: up } = await admin.storage.from('contracts').upload(n.pad, Buffer.from(n.bytes), { contentType: 'application/pdf', upsert: false })
    if (up) return { ok: false, toegepast: false, bestanden, fout: `Opladen mislukt (${n.soort}).` }
  }
  const nieuwKlant = nieuw.find((n) => n.soort === 'klant')?.pad ?? null
  const nieuwSigned = nieuw.find((n) => n.soort === 'getekend')?.pad ?? nieuwKlant
  const wijziging: Record<string, string> = {}
  if (nieuwKlant) wijziging.klant_getekend_pdf_path = nieuwKlant
  if (nieuwSigned) wijziging.signed_pdf_path = nieuwSigned
  let q = admin.from('contracts').update(wijziging).eq('id', contractId)
  q = signed ? q.eq('signed_pdf_path', signed) : q.is('signed_pdf_path', null)
  const { data: bij, error: upd } = await q.select('id')
  if (upd || !bij?.length) return { ok: false, toegepast: false, bestanden, fout: 'Het contract veranderde intussen; niets aangepast.' }

  await logContractEvent(admin, contractId, 'ip_van_pdf', {
    actor: opts.door ?? null,
    meta: { regel: 'IP-adres van de getekende pdf gehaald, de vorige versie blijft bewaard', oud: { klant, signed }, nieuw: { klant: nieuwKlant, signed: nieuwSigned } },
  })
  return { ok: true, toegepast: true, bestanden }
}
