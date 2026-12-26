/**
 * Een lijst die je kan aanpassen terwijl ze op de achtergrond vernieuwt. Een antwoord dat vertrok vóór je wijziging (of
 * terwijl ze nog bewaard wordt) brengt de oude stand mee: een taak die je net versleepte sprong terug, een vinkje ging weer uit.
 * `tijdens(...)` rond elke schrijfactie, `vraag()` bij het vertrekken van een lezing, en het antwoord telt enkel als
 * `geldt()` ja zegt. Anders laadt de lijst vanzelf opnieuw, na het bewaren.
 */
export function wijzigingWacht(opnieuw: () => void) {
  let versie = 0
  let bezig = 0
  let gemist = false
  return {
    tijdens<T>(werk: Promise<T>): Promise<T> {
      versie++; bezig++
      return werk.finally(() => {
        versie++; bezig--
        if (!bezig && gemist) { gemist = false; opnieuw() }
      })
    },
    /** `geldt(false)` kijkt enkel: een antwoord dat toch niet meer getoond wordt, hoeft geen nieuwe lezing. */
    vraag(): (herlaad?: boolean) => boolean {
      const vertrok = versie
      return (herlaad = true) => {
        if (vertrok === versie && !bezig) return true
        if (herlaad) { if (bezig) gemist = true; else opnieuw() }
        return false
      }
    },
  }
}
