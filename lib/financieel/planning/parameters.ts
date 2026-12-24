// Belgische parameters per inkomstenjaar voor de financiële planning
// (opgezocht op 24 dec 2026). Elke waarde met haar bron; wat nog niet officieel
// gepubliceerd is staat bij `nog_te_bevestigen`. Een nieuw jaar = een nieuwe
// sleutel in PARAMS, de rekenregels (belgie.ts) blijven dezelfde.

export type FiscaleParams = {
  /** Inkomstenjaar (= kalenderjaar en boekjaar van de BV). */
  jaar: number
  aanslagjaar: number
  pb: {
    /** Schijven van de personenbelasting: tot (exclusief bovengrens, null = rest) en tarief. */
    schijven: { tot: number | null; tarief: number }[]
    belastingvrije_som: number
  }
  /** Forfaitaire beroepskosten van een bedrijfsleider. */
  beroepskosten: { pct: number; max: number }
  /** Sociale bijdragen zelfstandige in hoofdberoep (definitief, op het inkomen van het jaar zelf). */
  sociaal: {
    pct1: number; grens1: number
    pct2: number; plafond: number
    min_kwartaal: number
    /** Vermenigvuldiger op het beroepsinkomen; 1 voor de definitieve bijdragen (de herwaardering geldt enkel voor de voorlopige). */
    inkomen_factor: number
    /** Het kalenderjaar waarvan deze cijfers komen (als dat jaar nog niet gepubliceerd is). */
    cijfers_van: number
  }
  venb: {
    normaal_pct: number
    kmo_pct: number
    kmo_grens: number
    /** Minimumbezoldiging van minstens één bedrijfsleider voor het verlaagd tarief. */
    min_bezoldiging: number
    /** Een startende kleine vennootschap is de eerste x belastbare tijdperken vrijgesteld van die voorwaarde. */
    start_vrijstelling_boekjaren: number
    /** Afzonderlijke aanslag op een te lage bezoldiging; null = bestaat niet (meer). */
    afzonderlijke_aanslag_pct: number | null
  }
  dividend: {
    rv: number
    /** VVPR-bis: tarief volgens het aantal boekjaren na dat van de inbreng (inbreng vanaf 1 jan 2026). */
    vvpr_bis: { na_inbreng_vanaf: number; na_inbreng_tot: number | null; rv: number }[]
    /** Vrijstelling voor de eerste schijf gewone dividenden in de aangifte, per persoon. */
    vrijstelling: number
  }
  liquidatiereserve: { aanslag_pct: number; wachttijd_jaren: number; rv_na_wachttijd: number; rv_voor_wachttijd: number; rv_bij_vereffening: number }
  /** Jaarlijkse vennootschapsbijdrage aan het RSVZ (kleine vennootschap). */
  vennootschapsbijdrage: number
  bronnen: string[]
  nog_te_bevestigen: string[]
}

const VVPR_BIS_NIEUW = [
  { na_inbreng_vanaf: 0, na_inbreng_tot: 2, rv: 0.30 },
  { na_inbreng_vanaf: 3, na_inbreng_tot: null, rv: 0.18 },
]
const LIQUIDATIERESERVE_NIEUW = { aanslag_pct: 0.10, wachttijd_jaren: 3, rv_na_wachttijd: 0.098, rv_voor_wachttijd: 0.30, rv_bij_vereffening: 0 }
const SOCIAAL_2026 = { pct1: 0.205, grens1: 75024.54, pct2: 0.1416, plafond: 110562.42, min_kwartaal: 890.42, inkomen_factor: 1, cijfers_van: 2026 }

export const PARAMS: Record<number, FiscaleParams> = {
  2026: {
    jaar: 2026, aanslagjaar: 2027,
    pb: { schijven: [{ tot: 16720, tarief: 0.25 }, { tot: 29510, tarief: 0.40 }, { tot: 51070, tarief: 0.45 }, { tot: null, tarief: 0.50 }], belastingvrije_som: 11550 },
    beroepskosten: { pct: 0.03, max: 3200 },
    sociaal: SOCIAAL_2026,
    venb: { normaal_pct: 0.25, kmo_pct: 0.20, kmo_grens: 100000, min_bezoldiging: 51000, start_vrijstelling_boekjaren: 4, afzonderlijke_aanslag_pct: null },
    dividend: { rv: 0.30, vvpr_bis: VVPR_BIS_NIEUW, vrijstelling: 833 },
    liquidatiereserve: LIQUIDATIERESERVE_NIEUW,
    vennootschapsbijdrage: 409.30,
    bronnen: [
      'https://www.practicali.be/blog/geindexeerde-bedragen-aj-2027',
      'https://socialsecurity.belgium.be/sites/default/files/content/docs/nl/sociaal-beleid-vorm-geven/zelfstandigen/bijdragennota_2026_tabel_nl.pdf',
      'https://www.kbc.be/private-banking/nl/nieuws/ondernemen/Minimumbezoldiging-bedrijfsleiders-aangescherpt-op-twee-punten.html',
      'https://kpmg.com/be/nl/insights/my-tax-compass-de-trends-die-op-uw-fiscale-radar-moeten-staan/corporate-tax-updates/program-law-implementing-budget-agreement-published-in-belgian-official-gazette.html',
      'https://www.rsvz.be/nl/faq/hoeveel-vennootschapsbijdrage-moet-ik-betalen',
    ],
    nog_te_bevestigen: [],
  },
  2027: {
    jaar: 2027, aanslagjaar: 2028,
    pb: { schijven: [{ tot: 17320, tarief: 0.25 }, { tot: 30570, tarief: 0.40 }, { tot: 52910, tarief: 0.45 }, { tot: null, tarief: 0.50 }], belastingvrije_som: 12080 },
    beroepskosten: { pct: 0.03, max: 3320 },
    // De bijdragen van 2027 zijn nog niet gepubliceerd: de cijfers van 2026.
    sociaal: SOCIAAL_2026,
    venb: { normaal_pct: 0.25, kmo_pct: 0.20, kmo_grens: 100000, min_bezoldiging: 53000, start_vrijstelling_boekjaren: 4, afzonderlijke_aanslag_pct: null },
    dividend: { rv: 0.30, vvpr_bis: VVPR_BIS_NIEUW, vrijstelling: 833 },
    liquidatiereserve: LIQUIDATIERESERVE_NIEUW,
    vennootschapsbijdrage: 409.30,
    bronnen: [
      'https://www.practicali.be/blog/geindexeerde-bedragen-aj-2028',
      'https://blog.forumforthefuture.be/nl/article/circulaire-2026c101-over-de-wijzigingen-met-betrekking-tot-de-belastingvrije-som/33362',
      'https://socialsecurity.belgium.be/sites/default/files/content/docs/nl/sociaal-beleid-vorm-geven/zelfstandigen/bijdragennota_2026_tabel_nl.pdf',
      'https://www.kbc.be/private-banking/nl/nieuws/ondernemen/Minimumbezoldiging-bedrijfsleiders-aangescherpt-op-twee-punten.html',
      'https://baakn.be/nl/blogs/liquidatiereserve-en-vvprbis-na-de-programmawet-van-30-mei-2026-wat-verandert-er',
    ],
    nog_te_bevestigen: [
      'Schijven, belastingvrije som, forfait en minimumbezoldiging (€ 53.000) zijn berekend uit de indexcijfers; de officiële bekendmaking van de FOD Financiën volgt nog.',
      'Sociale bijdragen 2027 zijn nog niet gepubliceerd: er wordt gerekend met de grenzen van 2026.',
      'De vennootschapsbijdrage 2027 is nog niet gepubliceerd: er wordt gerekend met die van 2026 (€ 409,30).',
    ],
  },
}
