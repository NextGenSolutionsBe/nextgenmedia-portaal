// Clearfacts-koppeling — VOORBEREID, nog niet gebouwd. Enkel op de server.
//
// Instellen: zet CLEARFACTS_API_TOKEN in de omgeving (Vercel → Settings →
// Environment Variables). Nooit een token in de code of de databank.
//
// Wat de officiële documentatie zegt (https://developer.clearfacts.be,
// broncode van die documentatie: https://github.com/Clearfacts/cf_developer_docs,
// nagekeken op 2 dec 2026):
//  · één GraphQL-endpoint, https://api.clearfacts.be/graphql, met
//    `Authorization: Bearer <token>`;
//  · een token is een persoonlijke toegangstoken (aan te maken in Clearfacts
//    bij Integraties, verloopt niet) of komt uit OpenID Connect
//    (Authorization Code flow);
//  · één document ophalen kan met de query `document(id: …)`, maar "We don't
//    provide a way to request a list of documents on Clearfacts": een lijst
//    van aankoopfacturen per periode ophalen biedt de API niet aan.
//
// TODO (zodra er een manier is om aankoopfacturen per periode te krijgen,
// bv. een export of webhook van Clearfacts of de boekhouder, of via Kite):
// `haalKosten` invullen en de velden naar Aankoopfactuur omzetten (datum,
// leverancier, bedrag excl. en incl. btw, categorie). Geen endpoints of
// velden raden die niet in de documentatie staan.

import type { Aankoopfactuur, BoekhoudingAdapter, KoppelingStatus } from './model'

const ENV = 'CLEARFACTS_API_TOKEN'

export const clearfacts: BoekhoudingAdapter = {
  sleutel: 'clearfacts',
  naam: 'Clearfacts',
  status(): KoppelingStatus {
    const token = (process.env[ENV] ?? '').trim()
    if (!token) return { sleutel: 'clearfacts', naam: 'Clearfacts', gekoppeld: false, melding: 'Nog niet gekoppeld' }
    // Token staat klaar, maar het ophalen is nog niet gebouwd: dus nog niet "gekoppeld",
    // anders zouden de kosten uit de app wegvallen terwijl er niets in de plaats komt.
    return { sleutel: 'clearfacts', naam: 'Clearfacts', gekoppeld: false, melding: 'Token ingesteld, ophalen nog niet gebouwd' }
  },
  async haalKosten(): Promise<Aankoopfactuur[]> {
    // TODO: zie bovenaan. Tot dan: niets (nooit verzonnen cijfers).
    return []
  },
}

/** Alle koppelingen die de app kent. Kite komt hier later als tweede adapter bij. */
export const BOEKHOUDING_ADAPTERS: BoekhoudingAdapter[] = [clearfacts]
