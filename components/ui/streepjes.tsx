/**
 * Streepjesgrafiek (2 jan 2027): één dun streepje per week (of dag). De laatste `nu` streepjes zijn de periode van
 * het cijfer erboven en staan in kleur, wat ervoor kwam in grijs. Zweven of inhouden toont de waarde.
 * Gewone HTML, ook op de server te tekenen.
 */
export function Streepjes({ waarden, nu = 4, label, kleur = 'bg-green-600', hoogte = 52 }: {
  waarden: { label: string; waarde: number; tekst: string }[]; nu?: number; label: string; kleur?: string; hoogte?: number
}) {
  const top = Math.max(1, ...waarden.map((w) => w.waarde)), grens = waarden.length - nu
  return (
    <div role="img" aria-label={`${label}: ${waarden.slice(grens).map((w) => `${w.label} ${w.tekst}`).join(', ')}`} className="streepjes" style={{ height: hoogte }}>
      {waarden.map((w, i) => (
        <span key={i} title={`${w.label}: ${w.tekst}`}>
          <i className={i >= grens ? kleur : 'bg-gray-300'} style={{ height: `${Math.max(7, Math.round((Math.max(0, w.waarde) / top) * 100))}%`, animationDelay: `${i * 14}ms` }} />
        </span>
      ))}
    </div>
  )
}

/** Eén balk in drie stukken: blokjes (binnen), vol (komt nog) en streepjes (ontbreekt nog). Delen in euro, percenten erboven. */
export function DoelBalk({ gefactureerd, open, doel, label }: { gefactureerd: number; open: number; doel: number; label: string }) {
  const g = Math.max(0, gefactureerd), o = Math.max(0, open), rest = Math.max(0, doel - g - o), som = g + o + rest || 1
  const pct = (n: number) => `${Math.round((n / (doel || som)) * 100)}%`
  const delen = ([['binnen', g], ['komt', o], ['rest', rest]] as const).filter(([, n]) => n > 0)
  return (
    <div role="img" aria-label={label} className="doelbalk">
      {delen.map(([k, n]) => (
        <div key={k} className={`doelbalk-${k}`} style={{ flexGrow: n / som }}>
          <span className="doelbalk-pct tabular-nums">{pct(n)}</span>
          <div className="doelbalk-vul" />
        </div>
      ))}
    </div>
  )
}
