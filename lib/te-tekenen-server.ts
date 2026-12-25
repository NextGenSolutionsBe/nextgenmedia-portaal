import 'server-only'
import { VENNOTEN, VENNOTEN_SLEUTEL, leesVennoten, type Vennoot } from '@/lib/vesting-akkoord'
import { tekenStandVoor } from '@/lib/regels-akkoord'
import { laadVestingRegels } from '@/lib/vesting-regels-server'
import { laadVestingData } from '@/lib/vesting-data-server'
import { laadVennotenData } from '@/lib/vennoot-uitgaven-server'
import { openAkkoorden, openAkkoordenTekst, tekenStand } from '@/lib/vennoot-uitgaven'
import { algemeneTaken, tegentekenTaken, voornaam, type AlgemeenTeTekenen, type TeTekenenItem, type TegentekenContract } from '@/lib/te-tekenen'

import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { KLANT_TEKENDE_IN_APP, wachtOpOnsEnkel } from '@/lib/contracten/tegenhandtekening'
import { stopBijLeesfout } from '@/lib/leesfout'

type Admin = ReturnType<typeof createAdminSupabaseClient>

const meervoud = (n: number, een: string, meer: string) => `${n} ${n === 1 ? een : meer}`

/**
 * Alles wat nog op een handtekening (of akkoord) van iemand van ons wacht, als
 * taken voor het Command Center. Elk deel apart: lukt er één niet, dan tonen we de rest
 * en komt dat deel in `nietGelezen`. Zo staat er nooit "niets te tekenen" terwijl er een contract wacht.
 */
export async function teTekenenOverzicht(admin: Admin, nietGelezen: string[] = []): Promise<TeTekenenItem[]> {
  async function veilig<T>(naam: string, f: () => Promise<T>, leeg: T): Promise<T> {
    try { return await f() } catch (e) { console.warn(`[te-tekenen] ${naam}:`, e instanceof Error ? e.message : e); nietGelezen.push(naam); return leeg }
  }
  const { data: rij } = await admin.from('app_settings').select('value').eq('key', VENNOTEN_SLEUTEL).maybeSingle()
  const inst = leesVennoten((rij as { value?: unknown } | null)?.value)
  const wie = (k: Vennoot) => voornaam(inst[k].naam) || k.charAt(0).toUpperCase() + k.slice(1)

  const [regelsVesting, vennoten, vesting, tegen, algemeen] = await Promise.all([
    veilig('regels vesting', async (): Promise<TeTekenenItem[]> => {
      const d = await laadVestingRegels(admin, null)
      if (!d.versie) return []
      const stand = tekenStandVoor('vesting', d.versie, d.handtekeningen)
      const nog = VENNOTEN.filter((k) => !stand[k]).map(wie)
      if (!nog.length) return []
      return [{ id: `regels_vesting:${d.versie.versie}`, soort: 'regels_vesting', wat: `Regels vesting tekenen (versie ${d.versie.versie})`, sub: `nog te tekenen door ${nog.join(', ')}`, href: '/admin/vesting?regels=1', voor: nog, dringend: false }]
    }, []),
    veilig('uitgaven vennoten', async (): Promise<TeTekenenItem[]> => {
      const d = await laadVennotenData(admin, null)
      const uit: TeTekenenItem[] = []
      if (d.regels) {
        const stand = tekenStand(d.regels, d.handtekeningen)
        const nog = VENNOTEN.filter((k) => !stand[k]).map(wie)
        if (nog.length) uit.push({ id: `regels_vennoten:${d.regels.versie}`, soort: 'regels_vennoten', wat: `Regels uitgaven vennoten tekenen (versie ${d.regels.versie})`, sub: `nog te tekenen door ${nog.join(', ')}`, href: '/admin/vennoten?regels=1', voor: nog, dringend: false })
      }
      for (const k of VENNOTEN) {
        const open = openAkkoorden(d, k)
        if (open.totaal) uit.push({ id: `uitgaven:${k}`, soort: 'uitgaven', wat: `Uitgaven vennoten: akkoord op ${openAkkoordenTekst(open)}`, sub: null, href: '/admin/vennoten?akkoord=1', voor: [wie(k)], dringend: false })
      }
      return uit
    }, []),
    veilig('vesting', async (): Promise<TeTekenenItem[]> => {
      const data = await laadVestingData(admin)
      const uit: TeTekenenItem[] = []
      for (const k of VENNOTEN) {
        const contracten = Array.from(data.akkoordContract.values()).filter((a) => a.stand.per[k].stand !== 'getekend').length
        const overige = Array.from(data.akkoordRegistratie.values()).filter((a) => a.stand.per[k].stand !== 'getekend').length
        if (!contracten && !overige) continue
        const delen = [contracten ? meervoud(contracten, 'contract', 'contracten') : null, overige ? meervoud(overige, 'inkomst of kost', 'inkomsten en kosten') : null].filter(Boolean).join(' en ')
        uit.push({ id: `vesting:${k}`, soort: 'vesting', wat: `Vesting tekenen: ${delen}`, sub: null, href: '/admin/vesting?tekenen=1', voor: [wie(k)], dringend: false })
      }
      return uit
    }, []),
    veilig('tegentekenen', async (): Promise<TeTekenenItem[]> => tegentekenTaken(await tegentekenContracten(admin)), []),
    // Algemene contracten (huur, verzekering, NDA …) die op onze handtekening wachten.
    veilig('algemeen', async (): Promise<TeTekenenItem[]> => algemeneTaken(await algemeneTeTekenen(admin)), []),
  ])
  return [...tegen, ...algemeen, ...regelsVesting, ...vesting, ...vennoten]
}

/**
 * Contracten die op onze tegenhandtekening wachten: enkel wat de klant in de app
 * tekende (KLANT_TEKENDE_IN_APP), plus de contracten waar enkel wij tekenen
 * (enkel_ons). Ook gebruikt voor de taken in de agenda (akkoord-taken-server.ts).
 */
export async function tegentekenContracten(admin: Admin): Promise<TegentekenContract[]> {
  // Enkel wat de klant in de app tekende (KLANT_TEKENDE_IN_APP), niet wat handmatig op getekend kwam.
  // Plus de contracten van de klant of een andere partij waar enkel wij tekenen (enkel_ons, 3 dec 2026).
  const [{ data, error }, enkel] = await Promise.all([
    admin.from('contracts').select(`id, title, client_id, signed_at, ${KLANT_TEKENDE_IN_APP}`)
      .in('status', ['signed', 'getekend']).is('tegengetekend_op', null).order('signed_at', { ascending: false, nullsFirst: false }).limit(500),
    admin.from('contracts').select('id, title, client_id, signed_at, status, pdf_path, signed_pdf_path, tegengetekend_op, enkel_ons')
      .eq('enkel_ons', true).is('tegengetekend_op', null).order('created_at', { ascending: false }).limit(200),
  ])
  if (error) throw new Error(error.message)
  // Ook de rest moet gelezen zijn: met een halve lijst zou de agenda taken afvinken of aan de verkeerde persoon geven.
  stopBijLeesfout(enkel)
  const gezien = new Set(((data ?? []) as { id: string }[]).map((r) => r.id))
  type EnkelRij = { id: string; title: string | null; client_id: string | null; signed_at: string | null; status: string | null; pdf_path: string | null; signed_pdf_path: string | null; tegengetekend_op: string | null; enkel_ons: boolean | null }
  const enkelRijen = ((enkel.error ? [] : enkel.data ?? []) as EnkelRij[])
    .filter((r) => wachtOpOnsEnkel(r) && !gezien.has(r.id))
  const enkelIds = new Set(enkelRijen.map((r) => r.id))
  const rijen = [...((data ?? []) as { id: string; title: string | null; client_id: string | null; signed_at: string | null }[]), ...enkelRijen]
  if (!rijen.length) return []
  const klantIds = Array.from(new Set(rijen.map((r) => r.client_id).filter(Boolean))) as string[]
  const [klanten, kaarten] = await Promise.all([
    klantIds.length ? admin.from('clients').select('id, company_name').in('id', klantIds) : Promise.resolve({ data: [], error: null }),
    admin.from('opdrachten').select('contract_id, verantwoordelijke').in('contract_id', rijen.map((r) => r.id)),
  ])
  stopBijLeesfout(klanten, kaarten)
  const klant = new Map(((klanten.data ?? []) as { id: string; company_name: string | null }[]).map((k) => [k.id, k.company_name]))
  const verantw = new Map(((kaarten.data ?? []) as { contract_id: string; verantwoordelijke: string | null }[]).map((k) => [k.contract_id, k.verantwoordelijke]))
  const lijst: TegentekenContract[] = rijen
    .map((r) => ({ id: r.id, titel: String(r.title ?? 'Contract'), klant: r.client_id ? klant.get(r.client_id) ?? null : null, signed_at: r.signed_at, verantwoordelijke: verantw.get(r.id) ?? null, ...(enkelIds.has(r.id) ? { enkel_ons: true } : {}) }))
    .filter((c) => !/^test$/i.test(String(c.klant ?? '').trim()))
  return lijst
}

/** Contracten uit de bibliotheek die op onze handtekening wachten (niet gearchiveerd). */
export async function algemeneTeTekenen(admin: Admin): Promise<AlgemeenTeTekenen[]> {
  const { data, error } = await admin.from('algemene_contracten').select('id, titel, tegenpartij, created_at, ondertekenaar, ons_nodig, ons_tekenaars, ons_handtekeningen, ons_getekend_op, ons_getekend_door, ons_zone')
    .eq('ons_nodig', true).is('ons_getekend_op', null).is('gearchiveerd_op', null).limit(500)
  if (error) throw new Error(error.message)
  return (data ?? []) as AlgemeenTeTekenen[]
}
