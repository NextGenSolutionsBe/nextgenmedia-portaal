import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { schoonDocJson, markdownVanDoc, type DocNode } from '@/lib/agenda/doc-opmaak'
import { leesLink, linkTitel, VERBODEN_BESTAND, MAX_BIJLAGE_MB } from '@/lib/agenda/bijlagen'
import { appPersonen, kiesPersoon, maakAppTaak, sluitAppTaak, heropenAppTaak, heropenKoppeling, zetAppToegewezen, deadlineVan } from '@/lib/agenda/app-taken-server'
import { nieuweBeschrijving } from '@/lib/agenda/eigen-tekst'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { TEKST_BOTSING, tekstGekend } from '@/lib/op-nieuwste'
import { voegNotitieToe } from '@/lib/opdrachten-notities'
import { BEDRIJF_NAAM, beginFase, isUitvoeringBedrijf, leesDeadline, leesWie, soortInfo, KIEZEN, type UitvoeringBedrijf } from './model'
import { UitvoeringFout, leesFaseInstellingen } from './server'

/**
 * Werk geven op een projectkaart en een pipelinekaart (2 dec 2026): een briefing
 * als opgemaakte tekst, bestanden en links, taken (gewone agendataken van wie ze
 * krijgt) en een project zonder Pipeline. Alles is optioneel. Nooit iets
 * verwijderd: weghalen zet `verwijderd_op`, het bestand blijft in de opslag.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = ReturnType<typeof createAdminSupabaseClient> | { from: (t: string) => any; storage?: any }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const WERK_BUCKET = 'projecten'
const nu = () => new Date().toISOString()
const veiligeNaam = (n: string) => n.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-120) || 'bestand'

/** Een bijlage hoort bij een projectkaart of bij een pipelinekaart (het voorstel). */
export type WerkDoel = { soort: 'kaart' | 'opdracht'; id: string }
export const taakRef = (d: WerkDoel) => (d.soort === 'kaart' ? `project:${d.id}:` : `voorstel:${d.id}:`)
const doelKolom = (d: WerkDoel) => (d.soort === 'kaart' ? 'kaart_id' : 'opdracht_id')
const padBegin = (d: WerkDoel) => `${d.soort === 'kaart' ? 'kaarten' : 'pipeline'}/${d.id}/`

export type WerkBijlage = { id: string; naam: string; url: string | null; type: string | null; grootte: number | null; door: string | null; created_at: string; bestand: boolean }
export type WerkTaak = { id: string; titel: string; status: string; deadline_op: string | null; afgerond_op: string | null; wie: string[] }

// ── Lezen ───────────────────────────────────────────────────────────────────

export async function werkVan(admin: Admin, d: WerkDoel): Promise<{ bijlagen: WerkBijlage[]; taken: WerkTaak[] }> {
  const [bijR, takR] = await Promise.all([
    admin.from('werk_bijlagen').select('id, naam, pad, url, type, grootte, door, created_at').eq(doelKolom(d), d.id).is('verwijderd_op', null).order('created_at').limit(200),
    admin.from('ag_items').select('id, titel, status, deadline_op, afgerond_op').like('bron_ref', `${taakRef(d)}%`).is('verwijderd_op', null).order('created_at').limit(200),
  ])
  stopBijLeesfout(bijR, takR)
  const bijlagen = ((bijR.data ?? []) as { id: string; naam: string; pad: string | null; url: string | null; type: string | null; grootte: number | null; door: string | null; created_at: string }[])
    .map((b) => ({ id: b.id, naam: b.naam, url: b.pad ? null : b.url, type: b.type, grootte: b.grootte, door: b.door, created_at: b.created_at, bestand: !!b.pad }))
  const items = (takR.data ?? []) as { id: string; titel: string; status: string; deadline_op: string | null; afgerond_op: string | null }[]
  const wieVan = new Map<string, string[]>()
  if (items.length) {
    const tw = await lijstOfFout(admin.from('ag_toegewezen').select('item_id, ag_personen(naam)').in('item_id', items.map((i) => i.id)))
    for (const r of tw as { item_id: string; ag_personen: { naam: string } | { naam: string }[] | null }[]) {
      const p = Array.isArray(r.ag_personen) ? r.ag_personen[0] : r.ag_personen
      if (p?.naam) wieVan.set(r.item_id, [...(wieVan.get(r.item_id) ?? []), p.naam])
    }
  }
  return { bijlagen, taken: items.map((i) => ({ ...i, wie: wieVan.get(i.id) ?? [] })) }
}

/** Open taken per projectkaart (voor het bord). */
export async function openTakenPerKaart(admin: Admin): Promise<Map<string, number>> {
  const m = new Map<string, number>()
  const { data } = await admin.from('ag_items').select('bron_ref').like('bron_ref', 'project:%').neq('status', 'klaar').is('verwijderd_op', null).limit(5000)
  for (const r of (data ?? []) as { bron_ref: string }[]) {
    const id = r.bron_ref.split(':')[1]
    if (id) m.set(id, (m.get(id) ?? 0) + 1)
  }
  return m
}

// ── Briefing ────────────────────────────────────────────────────────────────

/** De briefing van een projectkaart: opgemaakt (json) met de gewone tekst ernaast. */
export async function bewaarBriefing(admin: Admin, kaartId: string, json: unknown, tekst: unknown, gezien?: unknown): Promise<void> {
  const schoon = json && typeof json === 'object' ? schoonDocJson(json) : null
  const briefing = schoon ? markdownVanDoc(schoon).slice(0, 40_000) || null : typeof tekst === 'string' ? tekst.trim().slice(0, 40_000) || null : null
  // Ze bewaart vanzelf tijdens het typen: schreef een collega er intussen in, dan blijft zijn tekst staan.
  if (gezien !== undefined && !tekstGekend(gezien, briefing, (await leesBriefing(admin, kaartId)).briefing)) throw new UitvoeringFout(TEKST_BOTSING, 409)
  const { error } = await admin.from('uitvoering_kaarten').update({ briefing, briefing_json: schoon, updated_at: nu() }).eq('id', kaartId)
  if (error) throw new UitvoeringFout(/briefing/.test(error.message) ? 'De briefing is nog niet klaar in de databank.' : error.message, 500)
}

/** De briefing op de kaart. Kon ze niet gelezen worden, dan een fout: anders lijkt ze leeg en schrijf je eroverheen (zoals leesVoorstel). */
export async function leesBriefing(admin: Admin, kaartId: string): Promise<{ briefing: string | null; briefing_json: unknown }> {
  const data = rijOfFout(await admin.from('uitvoering_kaarten').select('briefing, briefing_json').eq('id', kaartId).maybeSingle())
  return (data as { briefing: string | null; briefing_json: unknown } | null) ?? { briefing: null, briefing_json: null }
}

// ── Bestanden en links ──────────────────────────────────────────────────────

export async function uploadLink(admin: Admin, d: WerkDoel, naam: unknown, grootte: unknown): Promise<{ pad: string; token: string; bucket: string }> {
  const n = typeof naam === 'string' ? naam.trim() : ''
  const g = Number(grootte)
  if (!n) throw new UitvoeringFout('Geen bestandsnaam.')
  if (VERBODEN_BESTAND.test(n)) throw new UitvoeringFout('Dit soort bestand kan niet (geen programma\'s of webpagina\'s).')
  if (!Number.isFinite(g) || g <= 0) throw new UitvoeringFout('Leeg bestand.')
  if (g > MAX_BIJLAGE_MB * 1024 * 1024) throw new UitvoeringFout(`Het bestand is groter dan ${MAX_BIJLAGE_MB} MB.`)
  const pad = `${padBegin(d)}${crypto.randomUUID()}/${veiligeNaam(n)}`
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (admin as any).storage.from(WERK_BUCKET).createSignedUploadUrl(pad)
  if (error || !data?.token) throw new UitvoeringFout(error?.message ?? 'Uploadlink maken mislukt', 500)
  return { pad, token: data.token, bucket: WERK_BUCKET }
}

export async function bewaarBestand(admin: Admin, d: WerkDoel, b: Record<string, unknown>, door: string | null): Promise<string> {
  const pad = typeof b.pad === 'string' && b.pad.startsWith(padBegin(d)) && /^[a-z]+\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^/]+$/i.test(b.pad) ? b.pad : null
  if (!pad) throw new UitvoeringFout('Laad het bestand eerst op.')
  // Staat het er echt? (de browser laadde rechtstreeks op)
  const map = pad.split('/').slice(0, 3).join('/')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: lijst, error: lijstFout } = await (admin as any).storage.from(WERK_BUCKET).list(map, { limit: 5 })
  nietTeLezen(lijstFout)
  const bestand = ((lijst ?? []) as { name: string; metadata?: { size?: number } | null }[]).find((f) => `${map}/${f.name}` === pad)
  if (!bestand) throw new UitvoeringFout('Het bestand is niet (volledig) opgeladen. Probeer opnieuw.')
  const naam = typeof b.naam === 'string' && b.naam.trim() ? b.naam.trim().slice(0, 200) : pad.split('/').pop()!
  const { data, error } = await admin.from('werk_bijlagen').insert({
    [doelKolom(d)]: d.id, pad, naam, type: typeof b.type === 'string' ? b.type.slice(0, 120) : null,
    grootte: Number(bestand.metadata?.size ?? b.grootte) || null, door,
  }).select('id').single()
  if (error) throw new UitvoeringFout(/werk_bijlagen/.test(error.message) ? 'Bestanden zijn nog niet klaar in de databank.' : error.message, 500)
  return (data as { id: string }).id
}

export async function bewaarLink(admin: Admin, d: WerkDoel, url: unknown, naam: unknown, door: string | null): Promise<string> {
  const u = leesLink(url)
  if (!u) throw new UitvoeringFout('Dat is geen geldige link. Begin met https:// of www.')
  const { data, error } = await admin.from('werk_bijlagen').insert({ [doelKolom(d)]: d.id, pad: null, url: u, naam: linkTitel(u, naam), type: 'link', door }).select('id').single()
  if (error) throw new UitvoeringFout(/werk_bijlagen/.test(error.message) ? 'Links zijn nog niet klaar in de databank.' : error.message, 500)
  return (data as { id: string }).id
}

/** Weghalen uit de kaart; het bestand blijft in de opslag. */
export async function haalBijlageWeg(admin: Admin, d: WerkDoel, id: unknown): Promise<void> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new UitvoeringFout('Onbekend bestand.')
  const { error } = await admin.from('werk_bijlagen').update({ verwijderd_op: nu() }).eq('id', id).eq(doelKolom(d), d.id)
  if (error) throw new Error(error.message)
}

/** Waar een bijlage staat (na de toegangscontrole van de route): een link van 2 minuten of de website. */
export async function bijlageAdres(admin: Admin, id: string): Promise<{ doel: WerkDoel; adres: string } | null> {
  if (!UUID.test(id)) return null
  const b = rijOfFout(await admin.from('werk_bijlagen').select('kaart_id, opdracht_id, pad, url').eq('id', id).is('verwijderd_op', null).maybeSingle()) as { kaart_id: string | null; opdracht_id: string | null; pad: string | null; url: string | null } | null
  if (!b) return null
  const doel: WerkDoel = b.kaart_id ? { soort: 'kaart', id: b.kaart_id } : { soort: 'opdracht', id: b.opdracht_id! }
  if (!b.pad) { const u = leesLink(b.url); return u ? { doel, adres: u } : null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: s } = await (admin as any).storage.from(WERK_BUCKET).createSignedUrl(b.pad, 120, { download: false })
  return s?.signedUrl ? { doel, adres: s.signedUrl as string } : null
}

// ── Taken ───────────────────────────────────────────────────────────────────

/**
 * Een taak bij een kaart: een gewone agendataak (in de lijst van het bedrijf)
 * voor wie je kiest, dus ze staat in diens agenda en Dag afsluiten.
 */
export async function nieuweTaak(admin: Admin, d: WerkDoel, b: Record<string, unknown>, ctx: { bedrijf: UitvoeringBedrijf; client_id: string | null; klant: string | null; door: string | null }): Promise<string> {
  const titel = typeof b.titel === 'string' ? b.titel.trim().slice(0, 300) : ''
  if (!titel) throw new UitvoeringFout('Wat moet er gebeuren?')
  const deadline = leesDeadline(b.deadline)
  if (deadline === undefined) throw new UitvoeringFout('Ongeldige datum.')
  const personen = await appPersonen(admin)
  const wie = leesWie(b.wie)
  // Niemand gelezen: de taak zou van niemand zijn, terwijl er staat dat ze in iemands agenda komt.
  if (wie.length && !personen.length) throw new UitvoeringFout('De personen konden niet gelezen worden. Probeer het opnieuw.', 500)
  // Wie geen account heeft, heeft geen agenda: dan zou er staan dat de taak daar staat, terwijl niemand ze ziet.
  const zonder = wie.filter((naam) => !kiesPersoon(personen, { naam }))
  if (zonder.length) throw new UitvoeringFout(`${zonder.join(' en ')} ${zonder.length === 1 ? 'heeft' : 'hebben'} geen account in de app, dus ook geen agenda. Kies iemand anders.`)
  const toegewezen = wie.map((naam) => kiesPersoon(personen, { naam })).filter((x): x is string => !!x)
  const beschrijving = [typeof b.beschrijving === 'string' ? b.beschrijving.trim().slice(0, 4000) : '', ctx.klant ? `Project: ${ctx.klant}` : ''].filter(Boolean).join('\n\n')
  return maakAppTaak(admin, {
    titel, beschrijving: beschrijving || null, lijst: ctx.bedrijf, client_id: ctx.client_id,
    deadline: deadline ?? null, toegewezen, gemaakt_door: ctx.door ?? 'De app', bron_ref: `${taakRef(d)}${crypto.randomUUID()}`,
  } as Parameters<typeof maakAppTaak>[1])
}

export async function taakKlaar(admin: Admin, d: WerkDoel, id: unknown, klaar: boolean, door: string | null): Promise<void> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new UitvoeringFout('Onbekende taak.')
  const { data, error: leesFout } = await admin.from('ag_items').select('id, bron_ref').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  if (!data || !String((data as { bron_ref: string | null }).bron_ref ?? '').startsWith(taakRef(d))) throw new UitvoeringFout('Deze taak hoort niet bij deze kaart.', 404)
  if (klaar) await sluitAppTaak(admin, id, door); else await heropenAppTaak(admin, id)
}

// ── Nieuw project zonder Pipeline ───────────────────────────────────────────

export async function nieuwProject(admin: Admin, b: Record<string, unknown>, door: string | null): Promise<string> {
  const bedrijf = isUitvoeringBedrijf(b.bedrijf) ? b.bedrijf : null
  if (!bedrijf) throw new UitvoeringFout('Kies Media of Solutions.')
  const soort = typeof b.soort === 'string' ? b.soort : ''
  const info = soortInfo(soort)
  // Solutions mag ook in de wachtrij beginnen (2 dec 2026); van daar naar audit of implementatie.
  const wachtrij = bedrijf === 'nextgensolutions' && soort === KIEZEN
  if (!wachtrij && (!info || info.bedrijf !== bedrijf)) throw new UitvoeringFout('Kies wat voor project het is.')
  const titel = typeof b.titel === 'string' ? b.titel.trim().slice(0, 200) : ''
  if (!titel) throw new UitvoeringFout('Geef het project een titel.')
  const deadline = leesDeadline(b.deadline)
  if (deadline === undefined) throw new UitvoeringFout('Ongeldige deadline.')
  let client_id: string | null = typeof b.client_id === 'string' && UUID.test(b.client_id) ? b.client_id : null
  let klant_naam = typeof b.klant_naam === 'string' ? b.klant_naam.trim().slice(0, 200) || null : null
  if (client_id) {
    // Niet te lezen is niet "bestaat niet": anders staat het project zonder klant op het bord.
    const c = rijOfFout(await admin.from('clients').select('id, company_name').eq('id', client_id).maybeSingle())
    if (!c) client_id = null; else klant_naam = (c as { company_name: string | null }).company_name ?? klant_naam
  }
  const inst = await leesFaseInstellingen(admin)
  const rij = {
    bedrijf, soort, titel, klant_naam, client_id, fase: beginFase(inst, soort), wie: leesWie(b.wie), deadline: deadline ?? null,
    omschrijving: typeof b.omschrijving === 'string' ? b.omschrijving.trim().slice(0, 4000) || null : null,
  }
  const { data, error } = await admin.from('uitvoering_kaarten').insert(rij).select('id').single()
  if (error || !data) throw new UitvoeringFout(error?.message ?? 'Project maken mislukt', 500)
  const id = (data as { id: string }).id
  await admin.from('uitvoering_notities').insert({ kaart_id: id, tekst: `Project aangemaakt voor ${BEDRIJF_NAAM[bedrijf]}${door ? ` door ${door}` : ''}.`, soort: 'systeem', auteur_naam: door })
  return id
}

// ── Voorstel voorbereiden op een pipelinekaart ──────────────────────────────

export type VoorstelStand = { briefing: string | null; door: string | null; deadline: string | null; klaar_op: string | null; taak_id: string | null }

/** Het voorstel op deze kaart, of null als er nog geen is. Kon het niet gelezen worden, dan een fout: anders lijkt het leeg en schrijf je eroverheen. */
export async function leesVoorstel(admin: Admin, opdrachtId: string): Promise<VoorstelStand | null> {
  const { data, error } = await admin.from('opdrachten').select('voorstel_briefing, voorstel_door, voorstel_deadline, voorstel_klaar_op, voorstel_taak_id').eq('id', opdrachtId).maybeSingle()
  stopBijLeesfout({ error })
  if (!data) return null
  const r = data as Record<string, string | null>
  if (!r.voorstel_door && !r.voorstel_briefing) return null
  return { briefing: r.voorstel_briefing, door: r.voorstel_door, deadline: r.voorstel_deadline, klaar_op: r.voorstel_klaar_op, taak_id: r.voorstel_taak_id }
}

/**
 * Wie maakt het voorstel, wat moet erin, tegen wanneer. Wie het maakt krijgt
 * één taak in de agenda ("Voorstel maken voor …"); een andere persoon of datum
 * past die taak aan. Alles behalve wie is optioneel.
 */
export async function zetVoorstel(admin: Admin, opdrachtId: string, invoer: Record<string, unknown>, ctx: { bedrijf: UitvoeringBedrijf; klant: string; client_id: string | null; door: string | null }): Promise<VoorstelStand> {
  // Wat niet meekomt, paste je niet aan: dat blijft zoals het nu op de kaart staat.
  const oud = await leesVoorstel(admin, opdrachtId)
  const b: Record<string, unknown> = { ...oud, ...invoer }
  const wie = typeof b.door === 'string' ? b.door.trim().slice(0, 120) : ''
  if (!wie) throw new UitvoeringFout('Kies wie het voorstel maakt.')
  const deadline = leesDeadline(b.deadline)
  if (deadline === undefined) throw new UitvoeringFout('Ongeldige datum.')
  const briefing = typeof b.briefing === 'string' ? b.briefing.trim().slice(0, 8000) || null : null
  const personen = await appPersonen(admin)
  // Niemand gelezen is niet hetzelfde als "heeft geen account": anders ging wie het voorstel maakt van zijn taak.
  if (!personen.length) throw new UitvoeringFout('De personen konden niet gelezen worden. Probeer het opnieuw.', 500)
  const persoon = kiesPersoon(personen, { naam: wie })
  if (!persoon && wie !== oud?.door) throw new UitvoeringFout(`${wie} heeft geen account in de app, dus ook geen agenda. Kies iemand anders.`)
  // De link is de vaste laatste regel: alles daaronder typte iemand zelf (metEigenTekst).
  const link = `Pipelinekaart: /admin/opdrachten?opdracht=${opdrachtId}`
  const tekstVoor = (tekst: string | null) => [tekst, link].filter(Boolean).join('\n\n')
  let taakId = oud?.taak_id ?? null
  let inTaak: string | null = null, wasAf = false
  if (taakId) {
    const { data, error } = await admin.from('ag_items').select('id, status, beschrijving, beschrijving_json').eq('id', taakId).is('verwijderd_op', null).maybeSingle()
    stopBijLeesfout({ error })
    const t = data as { status: string; beschrijving: string | null; beschrijving_json: DocNode | null } | null
    // De opmaak gaat voor: die toont het taakvenster, en een notitie kan enkel daar staan.
    if (t) { inTaak = t.beschrijving_json ? markdownVanDoc(t.beschrijving_json) : t.beschrijving; wasAf = t.status === 'klaar' } else taakId = null
  }
  if (!taakId) {
    taakId = await maakAppTaak(admin, {
      titel: `Voorstel maken voor ${ctx.klant}`, beschrijving: tekstVoor(briefing), lijst: ctx.bedrijf, client_id: ctx.client_id,
      deadline: deadline ?? null, toegewezen: persoon ? [persoon] : [], gemaakt_door: ctx.door ?? 'De app', bron_ref: `${taakRef({ soort: 'opdracht', id: opdrachtId })}taak`,
    } as Parameters<typeof maakAppTaak>[1])
  } else {
    const { error } = await admin.from('ag_items').update({
      ...nieuweBeschrijving(tekstVoor(briefing), inTaak, link, tekstVoor(oud?.briefing ?? null)),
      // Het voorstel staat hierna weer open op de kaart, dus de taak ook.
      ...(wasAf ? { status: 'open', afgerond_op: null, afgerond_door: null } : {}),
      deadline_op: deadline ? deadlineVan(deadline) : null, in_app_gewijzigd_op: nu(), updated_at: nu(),
    }).eq('id', taakId)
    // Dan ook de kaart niet: anders lijkt de briefing al in de taak te staan en komt ze er nooit meer in.
    if (error) throw new Error(error.message)
    if (wasAf) await heropenKoppeling(admin, taakId)
    await zetAppToegewezen(admin, taakId, persoon ? [persoon] : [])
  }
  const stand = { voorstel_door: wie, voorstel_briefing: briefing, voorstel_deadline: deadline ?? null, voorstel_taak_id: taakId, voorstel_klaar_op: null }
  const { error } = await admin.from('opdrachten').update(stand).eq('id', opdrachtId)
  if (error) throw new UitvoeringFout(/voorstel_/.test(error.message) ? 'Voorstel voorbereiden is nog niet klaar in de databank.' : error.message, 500)
  if (!oud || oud.door !== wie) {
    await voegNotitieToe(admin as never, opdrachtId, `Voorstel te maken door ${wie}${deadline ? ` tegen ${new Date(`${deadline}T12:00:00`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })}` : ''}.`, 'systeem', ctx.door ? { id: null, email: null, naam: ctx.door } as never : null).catch(() => undefined)
  }
  return { briefing, door: wie, deadline: deadline ?? null, klaar_op: null, taak_id: taakId }
}

/** Het voorstel is klaar: de taak gaat af, de kaart krijgt een regel; een vennoot verstuurt. Terug open kan ook. */
export async function voorstelKlaar(admin: Admin, opdrachtId: string, klaar: boolean, door: string | null): Promise<void> {
  const oud = await leesVoorstel(admin, opdrachtId)
  if (!oud) throw new UitvoeringFout('Er is nog niemand aangeduid voor het voorstel.')
  // Eerst de kaart: staat het daar niet op klaar, dan blijft de taak ook open.
  const { error } = await admin.from('opdrachten').update({ voorstel_klaar_op: klaar ? nu() : null }).eq('id', opdrachtId)
  if (error) throw new Error(error.message)
  if (oud.taak_id) { if (klaar) await sluitAppTaak(admin, oud.taak_id, door); else await heropenAppTaak(admin, oud.taak_id) }
  await voegNotitieToe(admin as never, opdrachtId, klaar ? `Voorstel klaar${door ? ` (${door})` : ''}. Klaar om te versturen.` : 'Voorstel terug open gezet.', 'systeem', door ? { id: null, email: null, naam: door } as never : null).catch(() => undefined)
}
