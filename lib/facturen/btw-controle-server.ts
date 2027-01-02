import 'server-only'
import { TijdelijkeFout, zoekInBtwRegister, type BtwGegevens } from '@/lib/btw-register'
import { heeftEuVorm, normalizeBtw } from '@/lib/btw'
import { dagBrussel } from '@/lib/personeel/tijd'
import { FACTUUR_AFZENDER, datumBe } from '@/lib/facturen/factuur-document'

// Btw verleggen mag enkel als het btw-nummer van de klant op dat moment geldig is, en wij dat kunnen bewijzen
// (Uitvoeringsverordening 282/2011, art. 18). De app vraagt het aan het Europese register (VIES) en bewaart elk
// antwoord met het officiële raadplegingsnummer in `btw_controles` (enkel toevoegen, nooit wijzigen).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/** Binnen een dag vragen we het register niet opnieuw. */
const VERS_MS = 24 * 3600_000
/** Antwoordt het register niet, dan volstaat een geldige controle van de voorbije dertig dagen. */
const RESERVE_MS = 30 * 24 * 3600_000

export type BtwControle = { fout: string | null; waarschuwing: string | null; /** Voor op het scherm: wanneer nagekeken, met welk bewijs. */ bewijs: string | null; /** Het register antwoordde niet: dat zegt niets over het nummer. */ tijdelijk?: boolean }
type Rij = { geldig: boolean; gecontroleerd_op: string; raadpleging: string | null }

const bewijsVan = (r: Rij) => `Btw-nummer geldig in het Europese register (${datumBe(dagBrussel(r.gecontroleerd_op) ?? '')}${r.raadpleging ? `, raadpleging ${r.raadpleging}` : ''}).`

/** Is het btw-nummer van deze klant nu geldig? Zonder zekerheid is er een fout: dan vertrekt er geen verlegde factuur. */
export async function controleerBtwNummer(admin: Admin, k: { naam: string; btw: string | null | undefined; clientId?: string | null }, f: typeof fetch = fetch): Promise<BtwControle> {
  const nummer = normalizeBtw(k.btw)
  if (!heeftEuVorm(nummer)) return { fout: `Het btw-nummer van ${k.naam} klopt niet. Kijk het na bij de klant.`, waarschuwing: null, bewijs: null }
  const { data } = await admin.from('btw_controles').select('geldig, gecontroleerd_op, raadpleging').eq('nummer', nummer).order('gecontroleerd_op', { ascending: false }).limit(1)
  const laatste = ((data ?? []) as Rij[])[0] ?? null
  const oud = laatste ? Date.now() - Date.parse(laatste.gecontroleerd_op) : Infinity
  if (laatste?.geldig && oud < VERS_MS) return { fout: null, waarschuwing: null, bewijs: bewijsVan(laatste) }

  let g: BtwGegevens
  try { g = await zoekInBtwRegister(nummer, f, FACTUUR_AFZENDER.btwRuw) } catch (e) {
    if (!(e instanceof TijdelijkeFout)) throw e
    if (laatste?.geldig && oud < RESERVE_MS) return { fout: null, waarschuwing: 'Het Europese btw-register antwoordt even niet. De vorige controle van dit btw-nummer was in orde.', bewijs: bewijsVan(laatste) }
    return { fout: `We konden het btw-nummer van ${k.naam} niet nakijken, want het Europese btw-register antwoordt even niet. Probeer het straks opnieuw.`, waarschuwing: null, bewijs: null, tijdelijk: true }
  }
  const rij: Rij = { geldig: g.geldig, gecontroleerd_op: new Date().toISOString(), raadpleging: g.raadpleging ?? null }
  const { error } = await admin.from('btw_controles').insert({ nummer, client_id: k.clientId ?? null, ...rij, naam: g.naam, adres: [g.straat, [g.postcode, g.gemeente].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null })
  if (!g.geldig) return { fout: `Het btw-nummer van ${k.naam} (${nummer}) is volgens het Europese register niet geldig. De btw kan dan niet verlegd worden. Vraag het juiste nummer aan de klant. Heeft de klant geen geldig Europees btw-nummer, haal het dan weg bij de klant en zet de btw op 21%.`, waarschuwing: null, bewijs: null }
  if (error) { console.error('[btw-controle] bewaren', error.message); return { fout: 'Het bewijs van de controle van het btw-nummer kon niet bewaard worden. Probeer het opnieuw.', waarschuwing: null, bewijs: null } }
  return { fout: null, waarschuwing: null, bewijs: bewijsVan(rij) }
}
