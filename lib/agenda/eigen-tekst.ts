// Taken die de app zelf bijwerkt (akkoorden, facturen, Boekhouding & Fiscaal, voorstellen):
// wat iemand in de beschrijving typte, blijft altijd staan. Puur en testbaar.

/** Een regel zonder opmaak: de editor zet er soms een teken of een link bij. */
const kaal = (r: string) => r.replace(/\]\([^)]*\)/g, ']').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()

/**
 * De nieuwe tekst van de app, met eronder wat iemand zelf typte (bv. een notitie bij Dag afsluiten).
 * De tekst van de app eindigt altijd op dezelfde regel (`slot`): alles daaronder is van een mens.
 * Erboven is dat elke regel die niet in de vorige tekst van de app stond (`vorige`).
 * Haalde iemand de slotregel weg, dan blijft de oude tekst staan.
 */
export function metEigenTekst(nieuw: string, oud: string | null | undefined, slot: string, vorige?: string | null): string {
  const tekst = (oud ?? '').trim()
  const i = tekst.indexOf(slot)
  let boven = i < 0 ? tekst : ''
  if (vorige) {
    const vanDeApp = new Set(`${vorige}\n${nieuw}`.split('\n').map(kaal).filter(Boolean))
    boven = (i < 0 ? tekst : tekst.slice(0, i)).split('\n').filter((r) => !vanDeApp.has(kaal(r))).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  }
  const onder = i < 0 ? '' : tekst.slice(i + slot.length).trim()
  return [nieuw, boven, onder].filter(Boolean).join('\n\n')
}

/**
 * Voor in een update van de taak. Bleef de tekst van de app dezelfde, dan blijft de beschrijving
 * zoals ze is. Anders ook de opmaak leeg: het taakvenster toont die eerst.
 */
export function nieuweBeschrijving(nieuw: string, oud: string | null | undefined, slot: string, vorige?: string | null): { beschrijving?: string; beschrijving_json?: null } {
  return nieuw === vorige ? {} : { beschrijving: metEigenTekst(nieuw, oud, slot, vorige), beschrijving_json: null }
}
