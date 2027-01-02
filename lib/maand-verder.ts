/**
 * Een aantal maanden verder of terug, op dezelfde dag of de laatste dag van die maand (31 januari + 1 = 28 februari).
 * JavaScript zelf rolt door naar de maand erna (31 januari + 1 = 3 maart), en dan slaat een kalender februari over.
 * Pure module (client-safe, getest in tests/maand-verder.test.ts).
 */
export function maandVerder(d: Date, maanden: number): Date {
  const uit = new Date(d)
  uit.setDate(1)
  uit.setMonth(uit.getMonth() + maanden)
  uit.setDate(Math.min(d.getDate(), new Date(uit.getFullYear(), uit.getMonth() + 1, 0).getDate()))
  return uit
}

/** De maand als JJJJ-MM, in de tijd van de gebruiker. */
export const maandSleutel = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
