import 'server-only'

// Audit-log voor contracten (best-effort; breekt nooit de hoofdflow).
// Schrijft naar contract_events (bestaande tabel, uitgebreid met actor/ip/ua/meta).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export type ContractEvent =
  | 'uploaded' | 'ai_analyzed' | 'fields_edited' | 'sent' | 'opened'
  | 'filled' | 'signed' | 'pdf_generated' | 'downloaded'
  | 'downloaded_original' | 'downloaded_signed'
  | 'template_created' | 'created_from_template' | 'token_regenerated' | 'expired'
  // Facturatieopdrachten na ondertekening (lib/facturatie/opdrachten.ts).
  | 'facturatie_opdrachten_aangemaakt' | 'facturatie_sync_ok' | 'facturatie_sync_mislukt' | 'facturatie_controle_vereist'
  // Contractarchief en interne melding (lib/contract-archief.ts).
  | 'gearchiveerd' | 'melding_verstuurd' | 'melding_mislukt'
  // Factuurplanning bevestigd (voorstellen → facturen) en contract vroegtijdig gestopt.
  | 'facturatie_bevestigd' | 'facturatie_gestopt'
  // Looptijdstatus (lopend/afgerond/stopgezet/verlopen) handmatig aangepast.
  | 'looptijd_gewijzigd'
  // Aflettering: contractwaarde ingevuld of gewijzigd (meta oud/nieuw).
  | 'contractwaarde_gewijzigd'
  | 'contractwaarde_vermindering' | 'contractwaarde_vermindering_gewijzigd' | 'contractwaarde_vermindering_verwijderd'
  // Buiten de app ondertekend: "op getekend zetten" teruggedraaid, bijlagen (bv. mailverkeer).
  | 'manueel_getekend_ongedaan' | 'bijlage_toegevoegd' | 'bijlage_verwijderd'
  // Handmatige herinnering om te ondertekenen (MailComposer, nooit automatisch).
  | 'herinnering_verstuurd'
  // Geannuleerd, niet geaccepteerd door de klant, of terug opengezet.
  | 'cancelled' | 'niet_geaccepteerd' | 'heropend'
  // NextGenMedia tekende na de klant (lib/contracten/tegenhandtekening-server.ts).
  | 'tegengetekend'
  // Facturen automatisch gepland na ondertekening (lib/facturatie/contract-plan-server.ts).
  | 'facturen_gepland' | 'facturen_plannen_onvolledig' | 'onderhoud_ingesteld' | 'onderhoud_verschoven'
  // Een nieuwe versie van de pdf in hetzelfde contract (lib/contracten/pdf-vervangen.ts).
  | 'pdf_vervangen'
  // IP-adres van de ondertekenaar uit de getekende pdf gehaald (lib/contracten/ip-weghalen-server.ts).
  | 'ip_van_pdf'
  // Soort van een contract van NextGenSolutions (30 nov 2026): audit, implementatie of anders.
  | 'soort_gewijzigd'
  // Bestelbonnummer uit een bijgevoegde bestelbon gelezen (lib/contracten/bestelbon-server.ts).
  | 'bestelbon_gelezen'

export async function logContractEvent(
  admin: Admin,
  contractId: string | null,
  eventType: ContractEvent,
  opts?: { actor?: string | null; ip?: string | null; ua?: string | null; meta?: Record<string, unknown> | null },
): Promise<void> {
  const row: Record<string, unknown> = {
    contract_id: contractId,
    event_type: eventType,
    actor: opts?.actor ?? null,
    ip_address: opts?.ip ?? null,
    user_agent: opts?.ua ?? null,
    meta: opts?.meta ?? null,
  }
  // Veerkrachtig: laat ontbrekende (niet-gemigreerde) kolommen vallen en probeer opnieuw.
  for (let i = 0; i < 6; i++) {
    const { error } = await admin.from('contract_events').insert(row)
    if (!error) return
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in row) { delete row[col]; continue }
    return // andere fout → stil negeren (audit mag nooit breken)
  }
}
