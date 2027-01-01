// Voor de tests van taken die de app zelf in de agenda zet: de kleine databank uit
// hulp-nepdatabank met gte en lte erbij (or telt niet mee), en een team van drie mensen met hun lijst.
// Moet als EERSTE geïmporteerd worden: vervangt server-only modules.
/* eslint-disable @typescript-eslint/no-explicit-any */
import Module from 'module'
import { nepDatabank, type Rij } from './hulp-nepdatabank'

export type { Rij }
export type Db = ReturnType<typeof nepDatabank>
export const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const BRAM = U(1), MARCO = U(2), CHIARA = U(3), LIJST = U(9), KLANT = U(20), KLANT2 = U(21)

let huidig: Db | null = null
const M = Module as any
const vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (/lib\/supabase\/server(\.ts)?$/.test(req)) return { createAdminSupabaseClient: () => huidig, getUserRole: async () => 'admin', requireStaff: async () => ({ id: U(11), email: null }) }
  if (req === '@vercel/functions') return { waitUntil: () => undefined }
  // `cache` bestaat enkel in de serverversie van React.
  if (req === 'react') return { ...vorige.call(this, req, parent, isMain), cache: (f: unknown) => f }
  return vorige.call(this, req, parent, isMain)
}

/** Een databank met het team, de lijst van NextGenMedia en twee klanten, plus wat de test nodig heeft. */
export function wereld(extra: Record<string, Rij[]> = {}): Db {
  const db = nepDatabank({
    app_settings: [], user_roles: [], staff_members: [], ag_items: [], ag_toegewezen: [],
    ag_personen: [[BRAM, 'Bram Reinquin', U(11)], [MARCO, 'Marco Castermans', U(12)], [CHIARA, 'Chiara Walmagh', U(13)]].map(([id, naam, user_id]) => ({ id, naam, email: null, user_id, actief: true })),
    ag_lijsten: [{ id: LIJST, naam: 'NextGenMedia', verwijderd_op: null }],
    sales_pipelines: [{ key: 'nextgenmedia', ag_lijst_id: LIJST }, { key: 'nextgensolutions', ag_lijst_id: LIJST }],
    clients: [{ id: KLANT, company_name: 'Klant A' }, { id: KLANT2, company_name: 'Klant B' }],
    ...extra,
  })
  const van = db.from.bind(db)
  db.from = (tabel: string) => {
    const q = van(tabel)
    const enkel = (past: (r: Rij) => boolean) => q.not('id', 'in', `(${(db.tabellen[tabel] ?? []).filter((r) => !past(r)).map((r) => r.id).join(',')})`)
    // Een nieuwe rij krijgt pas in de echte databank een tijdstip: zonder telt ze als van nu.
    q.gte = (k: string, w: any) => enkel((r) => (k === 'created_at' ? r[k] ?? '9' : r[k]) >= w)
    q.lte = (k: string, w: any) => enkel((r) => r[k] <= w)
    q.or = () => q
    return q
  }
  huidig = db
  return db
}

/** De dag over zoveel dagen, in Belgische tijd. */
export const dag = (n: number) => new Date(Date.parse(`${new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
/** Opgemaakte tekst zoals het taakvenster ze bewaart, één alinea per regel. */
export const opmaak = (...regels: string[]) => ({ type: 'doc', content: regels.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) })
/** Wie er op een taak staat (voornamen). */
export const wieOp = (db: Db, itemId: string) => db.tabellen.ag_toegewezen.filter((r) => r.item_id === itemId)
  .map((r) => String(db.tabellen.ag_personen.find((p) => p.id === r.persoon_id)?.naam).split(' ')[0]).sort()
