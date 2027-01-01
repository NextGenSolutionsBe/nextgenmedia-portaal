/** Het blad licht bovenaan (2 jan 2027): puur sfeer, achter de inhoud. Twee beelden van 50 tot 60 kB, één per thema. */
export function Lichtblad({ opzij = false }: { opzij?: boolean }) {
  return <div aria-hidden className={`lichtblad ${opzij ? 'opzij' : ''}`} />
}
