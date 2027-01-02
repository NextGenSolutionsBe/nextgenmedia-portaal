import 'server-only'
import { appPersonen, kiesPersoon, maakAppTaak, appTaakMetRef, werkAppTaakBij, zetAppToegewezen, verwijderAppTaak } from '@/lib/agenda/app-taken-server'
import { brusselNaarIso } from './tijd'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'
import type { Admin } from './server'

export type ClickupSyncResultaat = { status: 'toegewezen' | 'zonder_toegewezene' | 'fout'; toegewezen: string | null; fout: string | null }

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'https://app.nextgenmedia.be').replace(/\/$/, '')
const dagNl = (d: string) => String(d).split('-').reverse().join('/')
const uur = (t: unknown) => String(t ?? '').slice(0, 5)

/**
 * Een BEVESTIGD werkblok komt als blok in de Agenda van de app (versie 3, 28
 * nov 2026: vroeger een ClickUp-taak), op het uur van het werkblok en
 * toegewezen aan de medewerker. Eén blok per werkblok (vaste ref). Best-effort:
 * het resultaat staat op het werkblok, een fout breekt de bevestiging nooit.
 */
export async function syncWerkblokNaarClickup(admin: Admin, planningId: string): Promise<ClickupSyncResultaat> {
  const bewaar = async (r: ClickupSyncResultaat) => {
    await admin.from('personeel_planning').update({ clickup_status: r.status, clickup_toegewezen: r.toegewezen, clickup_fout: r.fout }).eq('id', planningId)
    return r
  }
  try {
    const { data: w, error: wFout } = await admin.from('personeel_planning').select('*').eq('id', planningId).maybeSingle()
    nietTeLezen(wFout)
    if (!w) return { status: 'fout', toegewezen: null, fout: 'Werkblok niet gevonden' }
    const [medewerker, klant, opdracht] = await Promise.all([
      admin.from('personeel').select('voornaam, achternaam, email, auth_user_id').eq('id', w.personeel_id).maybeSingle(),
      w.client_id ? admin.from('clients').select('company_name').eq('id', w.client_id).maybeSingle().then((r: { data: { company_name?: string } | null }) => r.data?.company_name as string | undefined) : Promise.resolve(undefined),
      w.opdracht_id ? admin.from('opdrachten').select('titel').eq('id', w.opdracht_id).maybeSingle().then((r: { data: { titel?: string } | null }) => r.data?.titel as string | undefined) : Promise.resolve(undefined),
    ])
    // Zonder de medewerker of de personen zou het blok bij niemand in de agenda komen: dan liever een fout op het werkblok.
    const pp = rijOfFout(medewerker) as { voornaam?: string | null; achternaam?: string | null; email?: string | null; auth_user_id?: string | null } | null
    const naam = [pp?.voornaam, pp?.achternaam].filter(Boolean).join(' ') || 'Medewerker'
    const personen = await appPersonen(admin)
    if (!personen.length) throw new Error('De personen konden niet gelezen worden.')
    const persoon = kiesPersoon(personen, { userId: pp?.auth_user_id ?? null, email: pp?.email ?? null, naam })
    const toegewezen = persoon ? personen.find((x) => x.id === persoon)?.naam ?? naam : null
    const status = (persoon ? 'toegewezen' : 'zonder_toegewezene') as ClickupSyncResultaat['status']
    const moment = `${dagNl(w.datum)} ${uur(w.start_tijd)}–${uur(w.eind_tijd)}`
    const wat = w.taak || w.project || 'Werkblok'
    const omschrijving = [
      `Ingeboekt: ${naam} (${moment})`,
      klant ? `Klant: ${klant}` : null,
      opdracht ? `Opdracht: ${opdracht}` : null,
      w.project && w.project !== wat ? `Project: ${w.project}` : null,
      w.thuiswerk ? 'Locatie: thuiswerk' : w.locatie ? `Locatie: ${w.locatie}` : null,
      w.deadline ? `Deadline: ${dagNl(w.deadline)}` : null,
      w.briefing ? `\nBriefing:\n${w.briefing}` : null,
      w.deliverables ? `\nDeliverables:\n${w.deliverables}` : null,
      persoon ? null : `\n(Nog niemand toegewezen: ${naam} heeft nog geen account in de app.)`,
      `\nIn de app: ${APP_URL}/admin/personeel?tab=planning`,
    ].filter(Boolean).join('\n')
    const ref = `werkblok:${w.id}`
    const velden = {
      titel: `${naam.split(' ')[0]} — ${wat}${klant ? ` (${klant})` : ''}`, beschrijving: omschrijving,
      start_op: brusselNaarIso(String(w.datum), uur(w.start_tijd)), eind_op: brusselNaarIso(String(w.datum), uur(w.eind_tijd)),
    }
    const al = await appTaakMetRef(admin, ref)
    if (al) {
      await werkAppTaakBij(admin, al.id, velden)
      // Enkel erbij: wie iemand er in de agenda zelf bijzette, blijft erop staan.
      const erop = (rijOfFout<{ persoon_id: string }[] | null>(await admin.from('ag_toegewezen').select('persoon_id').eq('item_id', al.id)) ?? []).map((r) => r.persoon_id)
      if (persoon && !erop.includes(persoon)) await zetAppToegewezen(admin, al.id, [persoon, ...erop])
    } else {
      await maakAppTaak(admin, { bron_ref: ref, lijst: 'algemeen', ...velden, velden: { app_tekst: omschrijving }, toegewezen: persoon ? [persoon] : [], client_id: w.client_id ?? null, gemaakt_door: 'Planning medewerkers' })
    }
    return bewaar({ status, toegewezen, fout: null })
  } catch (e) {
    return bewaar({ status: 'fout', toegewezen: null, fout: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
  }
}

/** Staat het blok al in de agenda (eens bevestigd), dan volgt het een ander uur, een andere klant of tekst. Geeft terug of de agenda klopt. */
export async function volgWerkblokInAgenda(admin: Admin, id: string): Promise<boolean> {
  try { return !(await appTaakMetRef(admin, `werkblok:${id}`)) || (await syncWerkblokNaarClickup(admin, id)).status !== 'fout' } catch { return false }
}

/**
 * Werkblok geannuleerd of verwijderd: het blok naar de prullenbak van de agenda (terug te zetten). Geeft terug of het
 * daar echt weg is: anders blijft het bij de medewerker staan als bezet en moet iemand het zelf weghalen.
 */
export async function annuleerWerkblokInClickup(admin: Admin, w: { id: string; clickup_task_id?: string | null }, bewaren = true): Promise<boolean> {
  const ref = `werkblok:${w.id}`
  try {
    const al = await appTaakMetRef(admin, ref)
    if (al) await verwijderAppTaak(admin, al.id, 'Planning medewerkers (werkblok geannuleerd)')
    if (bewaren) await admin.from('personeel_planning').update({ clickup_fout: null }).eq('id', w.id)
    return !rijOfFout(await admin.from('ag_items').select('id').eq('bron_ref', ref).is('verwijderd_op', null).maybeSingle())
  } catch { return false }
}
