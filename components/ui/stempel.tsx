/**
 * De stempel bij een factuur die echt vertrok of als gefactureerd gemarkeerd is (het ene grote moment van de app).
 * Puur beeld: wat er gebeurde staat er ook als gewone tekst en melding.
 */
export function Stempel({ tekst }: { tekst: string }) {
  return <span aria-hidden className="m-stempel">{tekst}</span>
}
