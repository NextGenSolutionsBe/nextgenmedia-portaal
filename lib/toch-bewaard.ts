/**
 * De databank gaf een fout bij iets dat maar één keer mag (tekenen, aanvaarden). Viel enkel het antwoord weg, dan staat het er
 * toch, en moet alles wat erop volgt gewoon doorgaan: opnieuw proberen zegt dan dat het al gebeurd is. `zoek` kijkt het na aan
 * iets dat enkel deze poging heeft (haar eigen pdf of tijdstip). Staat het er nog niet: even wachten en nog één keer kijken.
 * Geeft de rijen terug, of een lege lijst als het er echt niet staat.
 */
export async function tochBewaard<T>(zoek: () => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  for (let keer = 0; keer < 2; keer++) {
    if (keer) await new Promise((r) => setTimeout(r, 1500))
    const { data } = await zoek()
    if (data?.length) return data
  }
  return []
}
