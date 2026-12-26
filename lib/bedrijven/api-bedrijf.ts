import { MEDIA, SOLUTIONS } from './model'

/**
 * API-paden die enkel bij één bedrijf horen, net als hun pagina (bedrijfBlok, vastBlok). Wie aan het
 * andere bedrijf vastzit, komt er niet in; de middleware kijkt dat op één plek na. Wat van beide
 * bedrijven kan zijn (klanten, contracten, Pipeline, meetings, agenda, uploads), staat hier niet:
 * daar kijkt elke route zelf per record. Edge-veilig.
 */
const PADEN: Record<string, string[]> = {
  [MEDIA]: [
    'opleveringen', 'shoots', 'shoot-feedback', 'shoot-ideas', 'social-content', 'metricool', 'formulieren', 'contentplanning',
    'month-planning', 'month-planning-clients', 'blogs', 'blog-accounts', 'blog-seo', 'blog-settings', 'webdesign', 'materiaal',
  ],
  [SOLUTIONS]: ['nextgensolutions'],
}

/** Hoort dit API-pad bij het andere bedrijf dan dat waaraan iemand vastzit? Zonder vast bedrijf nooit. */
export function padVanAnderBedrijf(pad: string, vast: string | null): boolean {
  if (!vast) return false
  const deel = pad.startsWith('/api/admin/') ? pad.slice('/api/admin/'.length).split('/')[0] : ''
  return Object.entries(PADEN).some(([bedrijf, delen]) => bedrijf !== vast && delen.includes(deel))
}
