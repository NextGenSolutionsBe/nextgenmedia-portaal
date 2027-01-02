/** Een getal, of de terugval als er niets bruikbaars staat. 0 is een geldige plek (helemaal links of onderaan). */
const getal = (v: unknown, terugval: number): number => {
  const n = v === null || v === undefined || v === '' ? NaN : Number(v)
  return Number.isFinite(n) ? n : terugval
}

/** De handtekeningzone van de klant, binnen de pagina gehouden. Zelfde regels voor een contract en een template. */
export function klantZone(b: { sig_page?: unknown; sig_x_pct?: unknown; sig_y_pct?: unknown; sig_width?: unknown; sig_height?: unknown }) {
  return {
    sig_page: Math.max(1, Number(b.sig_page) || 1),
    sig_x_pct: Math.max(0, Math.min(95, getal(b.sig_x_pct, 5))),
    sig_y_pct: Math.max(0, Math.min(95, getal(b.sig_y_pct, 75))),
    sig_width: Math.max(50, Number(b.sig_width) || 200),
    sig_height: Math.max(30, Number(b.sig_height) || 60),
  }
}
