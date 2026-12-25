/* eslint-disable @typescript-eslint/no-explicit-any */
/** De databank deed de wijziging, maar het antwoord kwam nooit aan (de verbinding viel weg). Geldt voor de eerste wijziging die past. */
export function antwoordWeg(db: any, tabel: string, past: (rij: Record<string, any>) => boolean = () => true) {
  const from = db.from.bind(db)
  let gebeurd = false
  db.from = (t: string) => {
    const q = from(t), { update, then } = q
    if (t !== tabel) return q
    let raak = false
    q.update = (rij: any) => { if (!gebeurd && past(rij)) raak = gebeurd = true; return update(rij) }
    q.then = (ok: any, nee: any) => (raak ? then(() => ({ data: null, error: { message: 'TypeError: fetch failed' } })).then(ok, nee) : then(ok, nee))
    return q
  }
}
