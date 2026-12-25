/**
 * Wat het nieuwe Vesting-scherm krijgt: alles al uitgerekend op de server
 * (lib/vesting-data-server.ts), zodat scherm en tekenen exact dezelfde cijfers
 * gebruiken. Enkel types; geen logica.
 */

import type { Akkoord, AkkoordStand, KostSoort, Registratie, Vennoot } from './vesting-akkoord'
import type { DienstDeel, Herkomst, LeadSoort } from './vesting'
import type { KandidaatContract } from './vesting-snel'

export type AkkoordWeergave = { inhoud: Akkoord; tekst: string; stand: AkkoordStand; wijzigingen: string[] }

/** Het laatste certificaat van een kaart (als alle drie ooit tekenden). */
export type CertificaatKort = { id: string; nummer: string; volledig_op: string; mail_status: 'wacht' | 'verstuurd' | 'mislukt'; mail_op: string | null; mail_fout: string | null; huidig: boolean }

export type ContractWeergave = {
  id: string
  nr: string
  klant: string
  client_id: string | null
  /** Titel van het contract in Contracten, als het gekoppeld is. */
  titel: string | null
  contract_id: string | null
  ondertekend_op: string | null
  /** Gekoppeld contract dat de klant nog niet tekende. */
  wachtOpKlant: boolean
  facturatiemodel: 'maandcontract' | 'eenmalig'
  maandbedrag: number | null
  duur: number | null
  totaal: number | null
  kostLijnen: { id: string; soort: KostSoort; omschrijving: string | null; bedrag: number; verantwoording: string | null; bewijs: { pad: string; naam: string } | null; updated_at: string | null }[]
  /** Directe kosten op de facturen van het contract (afgeleid), als die er zijn. */
  kostenFacturen: number | null
  kostenAftrek: number
  netto: number | null
  afspraak: boolean
  closing: boolean
  toerekening_pct: number | null
  /** Soort inbound (bepaalt het deel); null = outbound of nog niet aangeduid. */
  lead_soort: LeadSoort | null
  /** Wat aangeduid is: outbound of een soort inbound; null = nog niet aangeduid (rekent als outbound). */
  herkomst: Herkomst | null
  /** Opgesplitst per dienst (bedrag en rol van Marco per dienst); null = niet opgesplitst. */
  verdeling: DienstDeel[] | null
  /** Klant vroeger gestopt: het vastgelegde bedrag dat meetelt en de beschrijving. */
  vast: number | null
  vastUitleg: string | null
  /** Vroegtijdig stopgezet: wat de klant betaalde, als het ingevuld is (oude manier). */
  betaaldBijStop: number | null
  factor: number
  /** Wat er voor Marco meetelt (zoals getekend). */
  teltMee: number
  /** Deel van de algemene kosten dat op dit contract valt (als WAM ze niet kon dragen). */
  algemeneKostenAftrek: number
  /** Wat er na de algemene kosten in de aandelen telt. */
  teltVoorAandeel: number
  status: 'actief' | 'voltooid' | 'stopgezet' | 'niet_betaler'
  /** Telt het nu effectief mee (niet uitgesloten door status, periode of betalingen)? */
  telt: boolean
  definitief: boolean
  /** Het aandeel dat dit contract Marco oplevert (fractie, 0,003 = 0,30%). */
  ruweVesting: number
  /** Hoe dat aandeel berekend werd: deel aan het reguliere tarief, deel aan het jaartarief. */
  schijven: { goedkoop: number; jaar: number; regulierTarief: number; jaarTarief: number | null; jaar_label: string }
  akkoord: AkkoordWeergave
  certificaat: CertificaatKort | null
  /** Uit de vesting geschrapt na de handtekeningen: telt niet meer mee, blijft zichtbaar. */
  geschrapt: boolean
}

/** Een WAM-contract (Marco's klanten van vóór de samenwerking), met termijnen en akkoord. */
export type WamWeergave = {
  id: string
  nr: string
  klant: string
  omschrijving: string | null
  client_id: string | null
  contractwaarde: number
  status: 'actief' | 'voltooid' | 'stopgezet' | 'niet_betaler'
  betalingenOpSchema: boolean
  notitie: string | null
  /** Het schema (enkel ter info). */
  schema: { start: string | null; frequentie: string | null; bedrag: number | null; maanden: number | null }
  termijnen: { id: string; volgnr: number; periode: string; factuurdatum: string; bedrag: number; status: 'gepland' | 'gefactureerd' | 'betaald' | 'geannuleerd'; betaald_op: string | null; heeftFactuur: boolean }[]
  /** Effectief ontvangen (historiek + betaalde termijnen). */
  ontvangen: number
  /** Nog te komen bij een lopende klant. */
  nogBinnen: number
  /** Wat er voor Marco meetelt. */
  teltMee: number
  geschrapt: boolean
  akkoord: AkkoordWeergave
  certificaat: CertificaatKort | null
}

/** Een inkomst (bv. via WAM) of algemene kost, met verantwoording en akkoord. */
export type RegistratieWeergave = Registratie & { akkoord: AkkoordWeergave; certificaat: CertificaatKort | null }

export type AandelenWeergave = {
  marco: number
  marcoDefinitief: number
  /** Marco's aandeel als enkel de contracten tellen die alle drie getekend hebben. */
  marcoGetekend: number
  bramGetekend: number
  bram: number
  chiara: number
  maxMarco: number
  /** Alles wat voor Marco meetelt na kosten: WAM netto + contracten. */
  meetellend: number
  /** Inkomsten via WAM of een andere weg (WAM-contracten en registraties). */
  wam: { ontvangen: number; aantal: number; aandeel: number; bedragPerPct: number; max: number }
  contracten: { teltMee: number; aantal: number; aandeel: number }
  algemeneKosten: { totaal: number; vanWam: number; vanContracten: number; nietGedekt: number }
  volgendeProcent: { nodig: number; tarief: number } | null
  getekend: { volledig: number; totaal: number }
}

export type VestingWeergave = {
  aandelen: AandelenWeergave
  contracten: ContractWeergave[]
  registraties: RegistratieWeergave[]
  wam: WamWeergave[]
  teBeoordelen: KandidaatContract[]
  nietMee: KandidaatContract[]
  klanten: { id: string; naam: string; closer: string | null; setter: string | null }[]
  /** Wie kijkt: een vennoot (mag tekenen) of niet. */
  ik: { vennoot: Vennoot | null; naam: string | null }
  vennoten: Record<Vennoot, string>
}
