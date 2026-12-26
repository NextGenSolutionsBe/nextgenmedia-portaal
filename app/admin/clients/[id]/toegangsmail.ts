/**
 * De toegangsmail voor een nieuw subaccount. Geeft null terug als ze vertrok, anders de reden waarom niet.
 * Opnieuw proberen met dezelfde sleutel verstuurt nooit een tweede mail.
 */
export async function stuurToegangsmail(o: { naam: string; email: string; wachtwoord: string; clientId: string; klant: string; loginLink: string; sleutel: string }): Promise<string | null> {
  const body = `Beste ${o.naam || o.email},\n\nJe hebt toegang gekregen tot het NextGenMedia klantenportaal van ${o.klant}.\n\nLogin: ${o.email}\nTijdelijk wachtwoord: ${o.wachtwoord}\n\nLog in via de knop hieronder en wijzig daarna je wachtwoord.\n\nMet vriendelijke groet,\nNextGenMedia`
  try {
    const res = await fetch('/api/admin/email/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to_email: o.email, to_client_id: o.clientId, subject: 'Toegang tot NextGenMedia portaal', body, cta_text: 'Inloggen', cta_link: o.loginLink, kind: 'generic', verzend_sleutel: o.sleutel }),
    })
    if (res.ok) return null
    // Een vorige poging loopt nog. De raad van de server (vernieuw de pagina) past hier niet: dan is het wachtwoord weg.
    if (res.status === 409) return 'De vorige poging loopt misschien nog. Wacht een minuut en klik dan nog eens op Mail opnieuw versturen.'
    const j = (await res.json().catch(() => null)) as { error?: string } | null
    return j?.error || 'Verzenden mislukt.'
  } catch { return 'Geen verbinding met de server.' }
}
