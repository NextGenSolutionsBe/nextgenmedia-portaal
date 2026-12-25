/** Een wachtwoord dat in een mail staat, bewaren we nooit leesbaar in het E-mail Center. */
export function zonderWachtwoord(tekst: string): string {
  return tekst.replace(/^([ \t]*(?:tijdelijk |nieuw )?wachtwoord:[ \t]*)\S.*$/gim, '$1(niet bewaard)')
}
