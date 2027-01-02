// Eén bevestigvenster voor de hele app (2 jan 2027), in plaats van het kale vraagvenster van de browser.
// - `await zekerWeten('Deze kost verwijderen?')`: waar of niet waar, net als confirm(). Sluiten, Esc of ernaast tikken = nee.
// - `await vraagTekst('Waarom niet?')`: de tekst, of null als je niet doorgaat, net als prompt().
// - `await meldVenster('De klant is aangemaakt, maar …')`: iets dat je gelezen moet hebben voor de pagina verandert. Een gewone fout = toast.error.
// - Wat je niet terughaalt (definitief verwijderen, Peppol) bevestig je door de knop ingedrukt te houden. Met het
//   toetsenbord kan dat met de spatiebalk of Enter; een schermlezer activeert de knop gewoon.
// Los van React, zodat het op elke pagina werkt en schermen eronder er niets van merken.

import { weinigBeweging } from './beweging'

const DEFINITIEF = /definitief|niet ongedaan|niet terug|uit de opslag|via peppol/i
/** Van het meest naar het minst specifieke: het eerste werkwoord dat in de vraag staat, staat ook op de knop. */
const KNOPPEN: [RegExp, string][] = [
  [/toch sluiten/i, 'Toch sluiten'], [/toch publiceren/i, 'Toch publiceren'], [/via peppol/i, 'Versturen'], [/prullenbak/i, 'Naar de prullenbak'],
  [/verwijder(en|d)/i, 'Verwijderen'], [/stopzetten/i, 'Stopzetten'], [/intrekken/i, 'Intrekken'], [/loskoppelen/i, 'Loskoppelen'], [/ontkoppelen/i, 'Ontkoppelen'],
  [/archiveren/i, 'Archiveren'], [/annuleren/i, 'Ja, annuleren'], [/weghalen|halen\?/i, 'Weghalen'], [/stoppen/i, 'Stoppen'], [/versturen|sturen\?/i, 'Versturen'],
  [/verplaatsen|zetten\?/i, 'Ja, doen'], [/vervangen/i, 'Vervangen'], [/overschrijven/i, 'Overschrijven'], [/ongedaan maken/i, 'Ongedaan maken'],
]
const RODE = /^(Verwijderen|Stopzetten|Intrekken|Loskoppelen|Ontkoppelen|Ja, annuleren|Weghalen|Stoppen|Naar de prullenbak)$/

/** De vraag zelf als titel, de uitleg eronder; en welke knop erbij hoort. */
export function leesVraag(tekst: string): { titel: string; uitleg: string; knop: string; rood: boolean; houden: boolean } {
  const t = tekst.trim(), eind = t.search(/\?(?=\s|$)/), lijn = t.indexOf('\n')
  const knip = eind >= 0 && (lijn < 0 || eind < lijn) ? eind + 1 : lijn > 0 ? lijn : t.length
  const titel = t.slice(0, knip).trim(), rest = t.slice(knip).trim()
  // Het werkwoord staat in de vraag; enkel als daar niets staat telt ook de uitleg.
  const knop = (KNOPPEN.find(([r]) => r.test(titel)) ?? KNOPPEN.find(([r]) => r.test(rest.split('\n').pop() ?? '')))?.[1] ?? 'Ja, doorgaan'
  return { titel, uitleg: rest, knop, rood: RODE.test(knop), houden: DEFINITIEF.test(t) && (RODE.test(knop) || knop === 'Versturen') }
}

const HOUD_MS = 900
let open = false

function maak(tekst: string, opties: { knop?: string; invoer?: { start: string }; enkel?: boolean }): Promise<string | true | null> {
  if (open) return Promise.resolve(null)
  open = true
  const v = leesVraag(tekst), vorige = document.activeElement as HTMLElement | null
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, klas: string, inhoud?: string) => { const e = document.createElement(tag); e.className = klas; if (inhoud) e.textContent = inhoud; return e }
  const rug = el('div', "fixed inset-0 z-[90] bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4")
  const vak = el('div', 'bg-white w-full sm:max-w-md rounded-2xl shadow-2xl p-5 sm:p-6 max-h-[90dvh] overflow-y-auto')
  vak.setAttribute('role', 'alertdialog'); vak.setAttribute('aria-modal', 'true'); vak.setAttribute('aria-labelledby', 'bevestig-titel')
  const titel = el('h2', 'text-lg font-medium leading-snug text-gray-900 [overflow-wrap:anywhere]', v.titel); titel.id = 'bevestig-titel'; vak.append(titel)
  if (v.uitleg) { const p = el('p', 'mt-2 text-sm text-gray-600 whitespace-pre-line [overflow-wrap:anywhere]', v.uitleg); p.id = 'bevestig-uitleg'; vak.setAttribute('aria-describedby', p.id); vak.append(p) }
  const veld = opties.invoer ? el('textarea', 'input-base mt-4 min-h-[72px]') : null
  if (veld) { veld.value = opties.invoer!.start; veld.rows = 2; veld.setAttribute('aria-labelledby', 'bevestig-titel'); vak.append(veld) }
  const houden = v.houden && !veld && !opties.enkel, rood = v.rood && !veld && !opties.enkel
  const rij = el('div', 'mt-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2')
  const terug = el('button', 'btn-secondary justify-center', 'Terug')
  const ja = el('button', `btn-primary justify-center ${rood ? 'knop-rood' : ''} ${houden ? 'knop-houd' : ''}`)
  const label = opties.knop ?? (opties.enkel ? 'Oké' : veld ? 'Doorgaan' : v.knop)
  terug.type = ja.type = 'button'
  if (houden) { const t = `Houd ingedrukt: ${label.toLowerCase()}`; ja.append(el('span', '', t)); const vul = el('span', 'knop-houd-vul', t); vul.setAttribute('aria-hidden', 'true'); ja.append(vul); ja.setAttribute('aria-label', label) } else ja.textContent = label
  rij.append(...(opties.enkel ? [ja] : [terug, ja])); vak.append(rij); rug.append(vak)

  return new Promise((klaar) => {
    let klok = 0, begin = 0, beslist = false
    const dicht = (uit: string | true | null) => {
      if (beslist) return
      beslist = true; open = false; window.clearTimeout(klok); window.removeEventListener('keydown', toets, true)
      rug.remove(); try { vorige?.focus({ preventScroll: true }) } catch { /* het element bestaat niet meer */ }
      klaar(uit)
    }
    const goed = () => dicht(veld ? veld.value : true)
    const los = () => { window.clearTimeout(klok); begin = 0; ja.removeAttribute('data-vult') }
    const druk = () => { if (begin) return; begin = Date.now(); ja.setAttribute('data-vult', ''); klok = window.setTimeout(() => { try { navigator.vibrate?.(10) } catch { /* geen trilmotor */ } goed() }, HOUD_MS) }
    const toets = (e: KeyboardEvent) => {
      // Alles wat je nu typt is voor dit venster: een venster eronder mag er niet van sluiten.
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); return dicht(null) }
      if (e.key === 'Tab') {
        const l = [veld, opties.enkel ? null : terug, ja].filter((x): x is NonNullable<typeof x> => !!x), i = l.indexOf(document.activeElement as never)
        e.preventDefault(); l[(i + (e.shiftKey ? -1 : 1) + l.length) % l.length].focus(); return
      }
      if (veld && document.activeElement === veld && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); return goed() }
      if (houden && document.activeElement === ja && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (!e.repeat) druk() }
    }
    // Klikken hierbinnen mag een menu of venster eronder niet sluiten ("klik ernaast").
    for (const soort of ['pointerdown', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'focusin', 'submit']) rug.addEventListener(soort, (e) => { if (!(soort === 'touchstart' || soort === 'touchend')) e.stopPropagation() })
    let opRug = false
    rug.addEventListener('pointerdown', (e) => { opRug = e.target === rug })
    rug.addEventListener('click', (e) => { if (e.target === rug && (opRug || e.detail === 0)) dicht(null) })
    terug.addEventListener('click', () => dicht(null))
    if (houden) {
      ja.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; try { ja.setPointerCapture(e.pointerId) } catch { /* oude browser */ } druk() })
      for (const s of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'keyup']) ja.addEventListener(s, los)
      ja.addEventListener('contextmenu', (e) => e.preventDefault())
      // Een schermlezer of schakelbediening "klikt" zonder aanwijzer: dat telt meteen.
      let metAanwijzer = false
      ja.addEventListener('pointerdown', () => { metAanwijzer = true })
      ja.addEventListener('click', (e) => { if (e.detail === 0 && !metAanwijzer) goed(); metAanwijzer = false })
    } else ja.addEventListener('click', goed)
    window.addEventListener('keydown', toets, true)
    document.body.append(rug)
    if (weinigBeweging()) rug.style.animation = 'none'
    ;(veld ?? (houden ? terug : ja)).focus({ preventScroll: true })
    if (veld) veld.select()
  })
}

/** Zoals het vraagvenster van de browser, maar in de stijl van de app. Zonder browser (server, tests) de gewone confirm. */
export async function zekerWeten(tekst: string, opties: { knop?: string } = {}): Promise<boolean> {
  if (typeof document === 'undefined' || !document.body?.append) return typeof globalThis.confirm === 'function' ? globalThis.confirm(tekst) : false
  return (await maak(tekst, opties)) === true
}

/** Zoals prompt(): de getypte tekst, of null bij Terug of Esc. Enter = doorgaan, Shift+Enter = nieuwe regel. */
export async function vraagTekst(tekst: string, start = '', opties: { knop?: string } = {}): Promise<string | null> {
  if (typeof document === 'undefined' || !document.body?.append) return typeof globalThis.prompt === 'function' ? globalThis.prompt(tekst, start) : null
  const uit = await maak(tekst, { ...opties, invoer: { start } })
  return typeof uit === 'string' ? uit : null
}

/** Zoals het meldvenster van de browser: wacht tot iemand op Oké drukt (of sluit). Voor wat met de pagina zou verdwijnen. */
export async function meldVenster(tekst: string): Promise<void> {
  if (typeof document === 'undefined' || !document.body?.append) { if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(tekst); return }
  await maak(tekst, { enkel: true })
}
