/**
 * De twee kleine vensters: "Koppel deze laptop" en de uitleg over de rechten op macOS.
 * Enkel via window.ngm (preload); geen netwerk vanuit dit venster.
 */
import { codeLeesbaar, isGeldigeCode, normaliseerCode, CODE_TEKENS } from '../../../lib/remote/model'
import type { Rechten } from '../../../lib/remote/protocol'
import type { UiApi } from '../shared/ipc'

declare global {
  interface Window {
    ngm: UiApi
  }
}

const ngm = window.ngm

function $(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} ontbreekt`)
  return el
}

// ── Koppelen ─────────────────────────────────────────────────────────────────

/** Typen zoals mensen het doen: kleine letters, spaties, met of zonder streepje. */
function netjesCode(v: string): string {
  const c = normaliseerCode(v)
    .split('')
    .filter((t) => CODE_TEKENS.includes(t))
    .join('')
    .slice(0, 8)
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c
}

async function koppelPagina(): Promise<void> {
  const codeVeld = $('code') as HTMLInputElement
  const naamVeld = $('naam') as HTMLInputElement
  const knop = $('koppel') as HTMLButtonElement
  const melding = $('melding')
  const formulier = $('formulier') as HTMLFormElement
  let bezig = false
  let gekoppeld = false

  const toon = (tekst: string, soort: 'fout' | 'ok' | 'info') => {
    melding.textContent = tekst
    melding.dataset.soort = soort
  }

  const koppel = async () => {
    if (bezig || gekoppeld) return
    const code = normaliseerCode(codeVeld.value)
    if (!isGeldigeCode(code)) {
      toon('Die code klopt niet. Een code heeft 8 tekens, zoals K7QM-4TXP.', 'fout')
      codeVeld.focus()
      return
    }
    const naam = naamVeld.value.trim()
    if (!naam) {
      toon('Geef deze laptop een naam.', 'fout')
      naamVeld.focus()
      return
    }
    bezig = true
    knop.disabled = true
    knop.textContent = 'Koppelen…'
    toon('', 'info')
    try {
      const uit = await ngm.koppel(code, naam)
      if (uit.ok) {
        gekoppeld = true
        knop.textContent = 'Gekoppeld'
        toon(uit.eigenaar ? `Gekoppeld aan ${uit.eigenaar}.` : 'Gekoppeld.', 'ok')
        return
      }
      toon(uit.fout, 'fout')
    } catch {
      toon('Koppelen lukte niet. Probeer het zo meteen opnieuw.', 'fout')
    } finally {
      bezig = false
      if (!gekoppeld) {
        knop.disabled = false
        knop.textContent = 'Koppelen'
      }
    }
  }

  codeVeld.addEventListener('input', () => {
    const plek = codeVeld.selectionStart ?? codeVeld.value.length
    const voor = codeVeld.value.length
    codeVeld.value = netjesCode(codeVeld.value)
    const na = codeVeld.value.length
    const nieuw = Math.max(0, Math.min(na, plek + (na - voor)))
    codeVeld.setSelectionRange(nieuw, nieuw)
    if (melding.dataset.soort === 'fout') toon('', 'info')
  })
  formulier.addEventListener('submit', (e) => {
    e.preventDefault()
    void koppel()
  })
  $('open').addEventListener('click', () => ngm.openKoppelpagina())

  const zetCode = (code: string, meteen: boolean) => {
    codeVeld.value = codeLeesbaar(code)
    if (meteen && isGeldigeCode(normaliseerCode(code)) && naamVeld.value.trim()) void koppel()
  }
  ngm.opCode((code) => zetCode(code, true))

  const info = await ngm.info()
  if (info) {
    naamVeld.value = info.naam
    $('versie').textContent = `Versie ${info.versie}`
    if (info.code) zetCode(info.code, true)
    else codeVeld.focus()
  }
}

// ── Rechten (macOS) ──────────────────────────────────────────────────────────

function zetRij(id: string, stand: Rechten['scherm']): void {
  const rij = $(id)
  const ok = stand !== 'nodig'
  rij.dataset.ok = ok ? 'ja' : 'nee'
  const label = rij.querySelector('.stand')
  if (label) label.textContent = ok ? 'In orde' : 'Nog nodig'
  const knop = rij.querySelector('button')
  if (knop) (knop as HTMLButtonElement).hidden = ok
}

async function rechtenPagina(): Promise<void> {
  const werkBij = async () => {
    const r = await ngm.rechten()
    zetRij('rij-scherm', r.scherm)
    zetRij('rij-toegang', r.toegankelijkheid)
    const alles = r.scherm !== 'nodig' && r.toegankelijkheid !== 'nodig'
    $('klaar').hidden = !alles
    $('nog').hidden = alles
  }
  $('open-scherm').addEventListener('click', () => ngm.openInstelling('scherm'))
  $('open-toegang').addEventListener('click', () => ngm.openInstelling('toegankelijkheid'))
  $('herstart').addEventListener('click', () => ngm.herstarten())
  $('sluit').addEventListener('click', () => ngm.sluiten())
  await werkBij()
  setInterval(() => void werkBij(), 2_000)
  window.addEventListener('focus', () => void werkBij())
}

const pagina = document.body.dataset.pagina
if (pagina === 'koppel') void koppelPagina()
else if (pagina === 'rechten') void rechtenPagina()
