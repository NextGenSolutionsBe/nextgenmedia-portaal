import type { Actie } from '@/lib/instellingen/model'

/**
 * De Pipeline, Projecten, de deals en Levering sturen alles met POST; de middleware vraagt daarvoor enkel het
 * recht "toevoegen". Hier staat welk recht een knop echt nodig heeft (Instellingen → rechten).
 */
const TOEVOEGEN = new Set([
  'nieuw', 'notitie', 'toevoegen', 'belpoging', 'voorstel', 'voorstel.overnemen',
  'bijlage.upload', 'bijlage.bewaar', 'bijlage.link', 'taak.nieuw',
  // Eigen uren: de server kijkt zelf na dat ze van jou zijn.
  'tijd.start', 'tijd.stop', 'tijd.hand', 'tijd.wijzig', 'tijd.weg',
  'project.start', 'project.voorstel', 'deal.workflows_overnemen', 'story.nieuw', 'review.acties',
  'care.uren', 'care.support', 'wf.nieuw', 'wf.overnemen', 'proces.nieuw', 'workflow.andere',
])

export function rechtVoorActie(actie: unknown): Extract<Actie, 'toevoegen' | 'aanpassen' | 'verwijderen'> {
  const a = String(actie ?? '')
  if (TOEVOEGEN.has(a)) return 'toevoegen'
  return /(^|[._])(verwijder|archiveer|weg)$/.test(a) ? 'verwijderen' : 'aanpassen'
}
