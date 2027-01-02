// Een klein geheugen dat zich gedraagt als de PostgREST-client: genoeg filters voor de tests van
// Facturen, hoogstens 1000 rijen per vraag zoals de echte, en het telt welke vragen er kwamen.
type Rij = Record<string, unknown>
type Fout = { message: string; code?: string } | null
export type NepBank = { from: (t: string) => any; rijen: Record<string, Rij[]>; vragen: string[]; fouten: Record<string, Fout> } // eslint-disable-line @typescript-eslint/no-explicit-any

export function nepBank(rijen: Record<string, Rij[]>, fouten: Record<string, Fout> = {}): NepBank {
  const vragen: string[] = []
  const from = (tabel: string) => {
    const eisen: ((r: Rij) => boolean)[] = []
    const volgorde: { k: string; op: boolean }[] = []
    let van = 0, tot = 999, wijzig: Rij | null = null, een = false
    const voer = () => {
      vragen.push(tabel)
      if (fouten[tabel]) return { data: null, error: fouten[tabel] }
      let uit = (rijen[tabel] ??= []).filter((r) => eisen.every((e) => e(r)))
      if (wijzig) for (const r of uit) Object.assign(r, wijzig)
      for (const { k, op } of [...volgorde].reverse()) uit = [...uit].sort((a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? '')) * (op ? 1 : -1))
      uit = uit.slice(van, Math.min(tot, van + 999) + 1).map((r) => ({ ...r }))
      return { data: een ? uit[0] ?? null : uit, error: null }
    }
    const lijkt = (p: string) => new RegExp(`^${p.replace(/\\([\\%_])/g, (_, t) => `\u0000${t.charCodeAt(0)}\u0000`).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.').replace(/\u0000(\d+)\u0000/g, (_, c) => `\\x${Number(c).toString(16)}`)}$`, 'i')
    const q = {
      select: () => q,
      update: (w: Rij) => { wijzig = w; return q },
      eq: (k: string, v: unknown) => { eisen.push((r) => r[k] === v); return q },
      neq: (k: string, v: unknown) => { eisen.push((r) => (r[k] ?? null) !== null && r[k] !== v); return q },
      is: (k: string, v: unknown) => { eisen.push((r) => (r[k] ?? null) === v); return q },
      not: (k: string, op: string, v: unknown) => { eisen.push((r) => (op === 'is' ? (r[k] ?? null) !== v : !String(v).slice(1, -1).split(',').includes(String(r[k])))); return q },
      in: (k: string, v: unknown[]) => { eisen.push((r) => v.includes(r[k])); return q },
      gte: (k: string, v: string) => { eisen.push((r) => String(r[k]) >= v); return q },
      lte: (k: string, v: string) => { eisen.push((r) => String(r[k]) <= v); return q },
      like: (k: string, p: string) => { eisen.push((r) => lijkt(p).test(String(r[k] ?? ''))); return q },
      ilike: (k: string, p: string) => { eisen.push((r) => lijkt(p).test(String(r[k] ?? ''))); return q },
      or: () => q,
      order: (k: string, o?: { ascending?: boolean }) => { volgorde.push({ k, op: o?.ascending !== false }); return q },
      range: (a: number, b: number) => { van = a; tot = b; return q },
      limit: (n: number) => { tot = van + n - 1; return q },
      maybeSingle: () => { een = true; return q },
      then: (ok: (v: unknown) => unknown, nee?: (e: unknown) => unknown) => Promise.resolve().then(voer).then(ok, nee),
    }
    return q
  }
  return { from, rijen, vragen, fouten }
}
