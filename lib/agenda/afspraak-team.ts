// Wie van ons team bij een afspraak hoort (3 dec 2026). Een afspraak uit de
// Meeting Inplanner, gepland vanuit de agenda: je duidt teamleden aan zoals bij
// een taak. Wie een e-mailadres heeft, komt bij de extra deelnemers (krijgt de
// uitnodiging, geen herinneringsmail). De organisator (de gekozen Google-agenda)
// staat er altijd op en komt dus niet nog eens bij de deelnemers.

export type TeamLid = { id: string; naam: string; email: string | null }
export type Deelnemer = { naam: string; email: string }

const adres = (e: string | null | undefined) => String(e ?? '').trim().toLowerCase()

/** Teamleden die al op de afspraak staan: als deelnemer, of als organisator. */
export function teamOpAfspraak(team: TeamLid[], deelnemers: { email: string }[], organisator?: string | null): string[] {
  const op = new Set([...deelnemers.map((d) => adres(d.email)), adres(organisator)].filter(Boolean))
  return team.filter((t) => t.email && op.has(adres(t.email))).map((t) => t.id)
}

/** De deelnemers die geen teamlid zijn: die blijven in het vrije veld staan. */
export function zonderTeam<T extends { email: string }>(deelnemers: T[], team: TeamLid[]): T[] {
  const teamAdressen = new Set(team.map((t) => adres(t.email)).filter(Boolean))
  return deelnemers.filter((d) => !teamAdressen.has(adres(d.email)))
}

/**
 * De deelnemers om te bewaren: wie vrij ingevuld is, plus de gekozen teamleden
 * met een e-mailadres. Zonder dubbels, zonder de organisator en zonder wie al
 * genodigde is (die krijgt de uitnodiging al).
 */
export function deelnemersMetTeam(vrij: Deelnemer[], team: TeamLid[], gekozen: string[], organisator: string | null | undefined, genodigden: { email: string }[] = []): Deelnemer[] {
  const gezien = new Set([adres(organisator), ...genodigden.map((g) => adres(g.email))].filter(Boolean))
  const uit: Deelnemer[] = []
  const voeg = (d: Deelnemer) => {
    const a = adres(d.email)
    if (!a || gezien.has(a)) return
    gezien.add(a)
    uit.push({ naam: d.naam.trim(), email: d.email.trim() })
  }
  for (const d of vrij) voeg(d)
  for (const id of gekozen) {
    const t = team.find((x) => x.id === id)
    if (t?.email) voeg({ naam: t.naam, email: t.email })
  }
  return uit
}
