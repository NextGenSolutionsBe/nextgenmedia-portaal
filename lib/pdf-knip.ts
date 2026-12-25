/**
 * Hoeveel tekens van een te lang woord (een link) passen op één regel, minstens één. Zoekt door te
 * halveren: teken per teken inkorten en telkens alles meten duurde minuten bij een link van duizend tekens.
 */
export function passendeTekens(woord: string, past: (stuk: string) => boolean): number {
  let laag = 1, hoog = 2
  while (hoog < woord.length && past(woord.slice(0, hoog))) { laag = hoog; hoog *= 2 }
  hoog = Math.max(1, Math.min(hoog, woord.length))
  while (laag < hoog) {
    const midden = Math.ceil((laag + hoog) / 2)
    if (past(woord.slice(0, midden))) laag = midden
    else hoog = midden - 1
  }
  return laag
}
