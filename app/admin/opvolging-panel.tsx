import { buildOpvolging } from '@/lib/notifications'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { OpvolgingKaarten } from './opvolging-kaarten'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { opvolgMedewerkers } from '@/lib/team/medewerkers-server'

// "Op te volgen" — bovenaan het Command Center. De gegevens komen uit
// buildOpvolging (lib/notifications.ts); elke kaart hangt aan een module en
// wie die niet heeft, ziet de kaart niet. Het scherm staat in opvolging-kaarten.tsx.
// De weergave Alles / Media / Solutions (zijbalk) geldt ook hier.
export async function OpvolgingPanel({ modules = null, userId = null }: { modules?: string[] | null; userId?: string | null }) {
  const [weergave, ik, vast] = await Promise.all([leesBedrijfFilter(userId), leesAdminIdentiteit().catch(() => null), vastVoor(userId)])
  // Wie bekijkt het (de naam gaat mee voor blokken die enkel bij één persoon horen).
  const [groepen, team] = await Promise.all([
    buildOpvolging(modules, weergave, { ikNaam: ik?.naam ?? null, vast: !!vast }),
    // Medewerkers (versie 3, fase 4), enkel voor zaakvoerders: 1-op-1's, verlof, controles en gebroken afspraken.
    opvolgMedewerkers(userId),
  ])
  if (team?.length) groepen.push({ key: 'medewerkers', titel: 'Team', totaal: team.length, items: team.slice(0, 5), alles: '/admin/personeel?tab=beslissen', leeg: 'Niets voor het team.' })
  if (!groepen.length) return null
  return <OpvolgingKaarten groepen={groepen} />
}
