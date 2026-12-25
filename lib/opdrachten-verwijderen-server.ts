import 'server-only'
import { verwijderPlan, VERHUIST_MEE, VERWIJZINGEN, type ContractKort, type KaartKort, type OfferteKort } from './opdrachten-verwijderen'
import { GEEN_TABEL, agendaTakenVan, linkAgendaTaken, verhuisAfgehandeld } from './opdrachten-verhuizen-server'
import { voegNotitieToe, type Auteur } from './opdrachten-notities'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

const SEL = 'id, titel, client_id, contract_id, created_at, merk, bedrijf, diensten'

export type VerwijderUit = { ok: true; naar: { id: string; titel: string } | null } | { ok: false; reden: string; status: number }

/**
 * Een projectkaart verwijderen zonder dat iets anders verloren gaat (zie opdrachten-verwijderen.ts).
 * De notities van de kaart gaan mee weg, en zonder andere kaart ook de bestanden en links van het
 * voorstel (dat staat in de bevestiging); al de rest blijft.
 */
export async function verwijderKaart(admin: Admin, id: string, auteur: Auteur | null): Promise<VerwijderUit> {
  const { data: k } = await admin.from('opdrachten').select(SEL).eq('id', id).maybeSingle()
  const kaart = k as KaartKort | null
  if (!kaart) return { ok: false, reden: 'Deze kaart bestaat niet meer.', status: 404 }

  const [{ data: andere }, { data: offs }, { data: contract, error: contractFout }] = await Promise.all([
    kaart.client_id
      ? admin.from('opdrachten').select(SEL).eq('client_id', kaart.client_id).neq('id', id).order('created_at', { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
    admin.from('offertes').select('id, titel, status').eq('opdracht_id', id),
    kaart.contract_id ? admin.from('contracts').select('bedrijf, ngs_deal_id').eq('id', kaart.contract_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  // Zonder het bedrijf van het contract zou het op een kaart van het andere bedrijf kunnen belanden.
  if (contractFout) throw new Error(contractFout.message)
  const lijst = (andere ?? []) as KaartKort[]
  const plan = verwijderPlan(kaart, lijst, (offs ?? []) as OfferteKort[], contract as ContractKort | null)
  if (!plan.ok) return { ok: false, reden: plan.reden, status: 409 }

  const nu = new Date().toISOString()
  // Het contract hangt aan hoogstens één kaart. Lukt een latere stap niet, dan komt het terug op deze kaart.
  const contractTerug = async () => {
    if (!plan.contractNaar || !kaart.contract_id) return
    await admin.from('opdrachten').update({ contract_id: null }).eq('id', plan.contractNaar).eq('contract_id', kaart.contract_id)
    const { error } = await admin.from('opdrachten').update({ contract_id: kaart.contract_id }).eq('id', id)
    if (error) console.error(`[opdrachten] verwijderen: contract ${kaart.contract_id} hangt aan geen kaart meer:`, error.message)
  }
  try {
    // Het contract eerst naar de andere kaart.
    if (plan.contractNaar && kaart.contract_id) {
      await admin.from('opdrachten').update({ contract_id: null, updated_at: nu }).eq('id', id)
      const { data: gelukt, error } = await admin.from('opdrachten').update({ contract_id: kaart.contract_id, updated_at: nu }).eq('id', plan.contractNaar).is('contract_id', null).select('id')
      if (error) throw new Error(error.message)
      // De andere kaart kreeg intussen zelf een contract: niets doen, anders hangt dit contract nergens meer aan.
      if (!(gelukt ?? []).length) {
        await contractTerug()
        return { ok: false, reden: 'De andere kaart van deze klant kreeg intussen een eigen contract. Herlaad het bord en probeer opnieuw.', status: 409 }
      }
    }
    if (plan.restNaar) await verhuisMee(admin, id, plan.restNaar)
    // Offertes en mail-opvolging verhuizen mee of worden losgekoppeld, de rest losgekoppeld; niets wordt verwijderd.
    for (const v of VERWIJZINGEN) {
      const { error } = await admin.from(v.tabel).update({ [v.kolom]: v.volgt ? plan.restNaar : null }).eq(v.kolom, id)
      if (error && !GEEN_TABEL.test(String(error.message))) throw new Error(`${v.tabel}: ${error.message}`)
    }

    const { error } = await admin.from('opdrachten').delete().eq('id', id)
    if (error) throw new Error(error.message)
  } catch (e) {
    await contractTerug()
    throw e
  }

  const naar = plan.restNaar ? lijst.find((a) => a.id === plan.restNaar) ?? null : null
  if (naar) {
    await voegNotitieToe(admin, naar.id, `De kaart "${kaart.titel}" werd verwijderd${plan.contractNaar ? '; het contract en wat eraan hing staan nu op deze kaart' : '; de offerte en de mails ervan staan nu op deze kaart'}.`, 'systeem', auteur).catch(() => null)
  }
  return { ok: true, naar: naar ? { id: naar.id, titel: naar.titel } : null }
}

/** Wat de databank anders samen met de kaart wist, eerst naar de andere kaart. */
async function verhuisMee(admin: Admin, van: string, naar: string): Promise<void> {
  const agItems = await agendaTakenVan(admin, van)
  for (const tabel of VERHUIST_MEE) {
    const { error } = await admin.from(tabel).update({ opdracht_id: naar }).eq('opdracht_id', van)
    if (error && !GEEN_TABEL.test(String(error.message))) throw new Error(`${tabel}: ${error.message}`)
  }
  // Hoogstens één doorverwijzing per kaart: die van de andere kaart gaat voor.
  const { data: al, error: leesFout } = await admin.from('doorverwijzingen').select('id').eq('opdracht_id', naar).limit(1)
  if (leesFout && !GEEN_TABEL.test(String(leesFout.message))) throw new Error(`doorverwijzingen: ${leesFout.message}`)
  if (!leesFout && !(al ?? []).length) {
    const { error } = await admin.from('doorverwijzingen').update({ opdracht_id: naar }).eq('opdracht_id', van)
    if (error) throw new Error(`doorverwijzingen: ${error.message}`)
  }
  await verhuisAfgehandeld(admin, van, naar)
  await linkAgendaTaken(admin, agItems, van, naar)
}
