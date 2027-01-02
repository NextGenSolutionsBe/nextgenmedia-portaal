// Dag of nacht (9 dec 2026): de keuze staat per browser in localStorage. Het script loopt
// in <head>, nog voor de pagina getekend wordt, zodat er niets wit oplicht bij het openen.
// Enkel een attribuut op <html>; React beheert dat niet, dus het blijft staan bij navigeren.

export const THEMA_SLEUTEL = 'ngm-thema'
export type Thema = 'dag' | 'donker'

export const THEMA_SCRIPT = `try{if(localStorage.getItem('${THEMA_SLEUTEL}')==='donker'){document.documentElement.setAttribute('data-thema','donker')}}catch(e){}`

export function huidigThema(): Thema {
  if (typeof document === 'undefined') return 'dag'
  return document.documentElement.getAttribute('data-thema') === 'donker' ? 'donker' : 'dag'
}

/** Zet het thema meteen en onthoudt het; even zonder overgangen, zodat niets nagloeit. */
export function zetThema(t: Thema) {
  const html = document.documentElement
  html.setAttribute('data-thema-wissel', '')
  if (t === 'donker') html.setAttribute('data-thema', 'donker')
  else html.removeAttribute('data-thema')
  try { localStorage.setItem(THEMA_SLEUTEL, t) } catch { /* geen opslag: enkel voor dit tabblad */ }
  window.dispatchEvent(new CustomEvent('ngm-thema', { detail: t }))
  requestAnimationFrame(() => requestAnimationFrame(() => html.removeAttribute('data-thema-wissel')))
}
