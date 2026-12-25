import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { encryptSecret, isOnleesbaar } from '@/lib/crypto'
import { eisPersoneel, magGevoelig, audit } from '@/lib/personeel/server'
import { tekst, dagOf, isUuid } from '@/lib/personeel/invoer'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/**
 * PUT — gevoelige persoonsgegevens (adres, geboortedatum, rijksregisternummer,
 * noodcontact, bankrekening). Enkel voor bevoegde admins. Rijksregisternummer
 * en IBAN worden versleuteld bewaard. In het logboek komt enkel wélk veld
 * wijzigde, nooit de waarde zelf.
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const g = await eisPersoneel('aanpassen'); if (!g.ok) return g.response
    if (!(await magGevoelig(g.persoon))) return NextResponse.json({ error: 'Gevoelige persoonsgegevens zijn enkel voor bevoegde admins.' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    // Enkel wat meekomt verandert: het dossier kan bij iemand al even openstaan.
    if (!['adres', 'geboortedatum', 'noodcontact', 'rijksregisternummer', 'iban'].some((k) => k in b)) return NextResponse.json({ ok: true })
    const { data: bestaat, error: bestaatFout } = await g.admin.from('personeel').select('id').eq('id', id).maybeSingle()
    nietTeLezen(bestaatFout)
    if (!bestaat) return NextResponse.json({ error: 'Medewerker niet gevonden' }, { status: 404 })
    const oud = rijOfFout(await g.admin.from('personeel_gevoelig').select('*').eq('personeel_id', id).maybeSingle())

    const rrn = tekst(b.rijksregisternummer, 30)
    if (rrn && rrn.replace(/\D/g, '').length !== 11) return NextResponse.json({ error: 'Een rijksregisternummer telt 11 cijfers.' }, { status: 400 })
    const iban = tekst(b.iban, 40)?.replace(/\s+/g, '').toUpperCase() ?? null
    if (iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return NextResponse.json({ error: 'Dat lijkt geen geldig rekeningnummer (IBAN).' }, { status: 400 })

    // Kon het scherm de bewaarde waarde niet tonen (sleutel niet beschikbaar), dan is leeg geen keuze om te wissen.
    const bewaar = (nieuw: string | null, vorig: unknown) => (nieuw ? encryptSecret(nieuw) : typeof vorig === 'string' && isOnleesbaar(vorig) ? vorig : null)
    const rij: Record<string, unknown> = {
      personeel_id: id,
      ...('adres' in b ? { adres: tekst(b.adres, 500) } : {}), ...('geboortedatum' in b ? { geboortedatum: dagOf(b.geboortedatum) } : {}), ...('noodcontact' in b ? { noodcontact: tekst(b.noodcontact, 500) } : {}),
      ...('rijksregisternummer' in b ? { rijksregisternummer_enc: bewaar(rrn, oud?.rijksregisternummer_enc) } : {}), ...('iban' in b ? { iban_enc: bewaar(iban, oud?.iban_enc) } : {}),
      updated_by: g.persoon.email, updated_at: new Date().toISOString(),
    }
    const { error } = await g.admin.from('personeel_gevoelig').upsert(rij, { onConflict: 'personeel_id' })
    if (error) throw new Error(error.message)
    const velden = ['adres', 'geboortedatum', 'noodcontact'].filter((k) => k in rij && (oud?.[k] ?? null) !== rij[k])
    if ('rijksregisternummer' in b && (!!oud?.rijksregisternummer_enc !== !!rrn || (rrn && oud?.rijksregisternummer_enc))) velden.push('rijksregisternummer')
    if ('iban' in b && (!!oud?.iban_enc !== !!iban || (iban && oud?.iban_enc))) velden.push('bankrekening')
    await audit(g.admin, { personeel_id: id, entiteit: 'gevoelig', entiteit_id: id, actie: 'gevoelige_gegevens_bijgewerkt', nieuw: { velden }, actor_email: g.persoon.email, actor_id: g.persoon.userId })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
