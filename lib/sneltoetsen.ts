// Alle sneltoetsen van de app op één plek, voor het overzicht achter `?` (2 jan 2027). Enkel wat de schermen echt doen:
// komt er ergens een toets bij of gaat er een weg, dan hier ook (tests/sneltoetsen.test.ts kijkt de agenda en het bellen na).
// `mod` = Cmd op een Mac, Ctrl elders.

export type Toets = { toetsen: string[]; wat: string }
export type ToetsGroep = { titel: string; paden: string[] | null; toetsen: Toets[] }

export const TOETS_GROEPEN: ToetsGroep[] = [
  { titel: 'Overal', paden: null, toetsen: [
    { toetsen: ['mod', 'K'], wat: 'Zoeken en naar een pagina gaan' },
    { toetsen: ['Esc'], wat: 'Venster of menu sluiten' },
    { toetsen: ['?'], wat: 'Dit overzicht' },
  ] },
  { titel: 'Agenda', paden: ['/admin/agenda'], toetsen: [
    { toetsen: ['←'], wat: 'Vorige dag, week of maand' },
    { toetsen: ['→'], wat: 'Volgende dag, week of maand' },
    { toetsen: ['T'], wat: 'Vandaag' },
    { toetsen: ['D'], wat: 'Dag' },
    { toetsen: ['W'], wat: 'Week' },
    { toetsen: ['M'], wat: 'Maand' },
    { toetsen: ['P'], wat: 'Planning' },
  ] },
  { titel: 'Bellen in focus mode', paden: ['/admin/bellijsten', '/admin/agenda'], toetsen: [
    { toetsen: ['←'], wat: 'Vorige lead' },
    { toetsen: ['→'], wat: 'Volgende lead' },
    { toetsen: ['B'], wat: 'Bellen' },
    { toetsen: ['N'], wat: 'Niet opgenomen' },
    { toetsen: ['G'], wat: 'Geen interesse' },
    { toetsen: ['T'], wat: 'Later terugbellen' },
    { toetsen: ['A'], wat: 'Afspraak vastleggen' },
    { toetsen: ['E'], wat: 'E-mail sturen' },
  ] },
  { titel: 'Pipeline', paden: ['/admin/opdrachten'], toetsen: [
    { toetsen: ['Enter'], wat: 'De kaart openen waar je op staat' },
    { toetsen: ['mod', 'S'], wat: 'Kaart bewaren' },
    { toetsen: ['mod', 'Enter'], wat: 'Notitie plaatsen' },
  ] },
  { titel: 'Boekhouding & Fiscaal', paden: ['/admin/fiscaal'], toetsen: [{ toetsen: ['mod', 'S'], wat: 'Taak bewaren' }] },
  { titel: 'Shoot planner', paden: ['/admin/shoots'], toetsen: [{ toetsen: ['mod', 'S'], wat: 'Shoot bewaren' }] },
  { titel: 'Aankoopfacturen', paden: ['/admin/aankoopfacturen'], toetsen: [
    { toetsen: ['←'], wat: 'Vorige factuur' },
    { toetsen: ['→'], wat: 'Volgende factuur' },
  ] },
]

/** Eerst wat je op deze pagina kan, dan wat overal werkt. */
export function groepenVoor(pad: string): ToetsGroep[] {
  const hier = TOETS_GROEPEN.filter((g) => g.paden?.some((p) => pad === p || pad.startsWith(`${p}/`)))
  return [...hier, ...TOETS_GROEPEN.filter((g) => !g.paden)]
}

/** `?` telt enkel buiten een veld en zonder andere toets erbij (Shift hoort bij het vraagteken zelf). */
export const isVraagteken = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }): boolean => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey
