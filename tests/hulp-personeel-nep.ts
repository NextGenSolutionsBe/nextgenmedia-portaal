// Personeel, medewerkers en accounts in een test: de databank uit hulp-nepdatabank met wat die niet kent (ilike,
// tellen, opslag en logins) en een zaakvoerder die ingelogd is. Als EERSTE importeren; datumfilters filteren niet.
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { nepDatabank, type Rij } from './hulp-nepdatabank'

export type { Rij }
export const STORING = 'canceling statement due to statement timeout'
export const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const mail = (naam: string) => [naam, 'voorbeeld.test'].join('@')
export const BAAS = { userId: U(900), email: mail('baas'), naam: 'Bram Voorbeeld', isAdmin: true, rol: 'admin' }

export const staat = {
  bank: null as any,
  /** Wie ingelogd is (de routes van Mijn werk en Mijn account); standaard de zaakvoerder. */
  gebruiker: null as Rij | null,
  bestanden: [] as string[],
  logins: {} as Record<string, Rij>,
  /** Weigert een wijziging of verwijdering van een login: geef de fout terug. */
  loginFout: null as null | ((id: string, wijziging: Rij | null) => string | undefined),
  mails: [] as string[],
  audits: [] as string[],
}

const M = Module as any, vorige = M._load
const werking = () => (require('../lib/werking/instellingen') as typeof import('../lib/werking/instellingen')).STANDAARD_WERKING
const NEP: Record<string, unknown> = {
  react: { cache: (f: unknown) => f },
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => staat.bank, getSessionUser: async () => staat.gebruiker, requireStaff: async () => staat.gebruiker, requireAdmin: async () => staat.gebruiker, isActiveStaff: async () => true, getUserRole: async () => 'admin',
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: staat.gebruiker } }) }, from: (t: string) => staat.bank.from(t) }),
    insertResilient: async (admin: any, tabel: string, rij: Rij) => admin.from(tabel).insert(rij).select('id').single(),
  },
  '@/lib/instellingen/laden': { magIk: async () => BAAS, leesPersoon: async () => BAAS, leesInstellingen: async () => ({ werking: werking(), facturatie: { standaard_btw_pct: 21 } }) },
  '@/lib/instellingen/api': { eisBeheer: async () => ({ ok: true, persoon: BAAS }), eisHoofdbeheerder: async () => ({ ok: true, persoon: BAAS }) },
  '@/lib/twofa/server': { tweedeStapVoltooid: async () => true, trekAlleSessiesIn: async () => true, trekAndereSessiesIn: async () => true, uitloggenNaNieuwAdres: async () => undefined, huidigeSessie: async () => ({ user: staat.gebruiker, sessionId: 's', accessToken: 'x' }), wachtwoordMetLimiet: async () => 'ok' },
  '@/lib/remote/server': { stopSessiesVan: async () => true },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async (o: { subject: string }) => { staat.mails.push(o.subject); return { ok: true, id: 'x' } } },
  '@/lib/audit': { logAudit: async (a: { action: string }) => { staat.audits.push(a.action) }, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_soorten: unknown, route: unknown) => route },
}
M._load = function (req: string, parent: unknown, isMain: boolean) { return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain) }

/** Wat de kleine databank niet kent, op dezelfde vraag erbij. */
function aangevuld(q: any): any {
  const dan = q.then
  let tellen = false
  q.select = (_k?: string, o?: { count?: string }) => { if (o?.count) tellen = true; return q }
  q.ilike = (k: string, p: string) => q.eq(k, p.replace(/\\([\\%_])/g, '$1'))
  for (const m of ['gte', 'lte', 'gt', 'lt', 'or']) q[m] = () => q
  q.then = (ok: any, nee: any) => dan((r: any) => ok(tellen ? { data: null, error: r.error, count: r.error ? null : r.data.length } : r), nee)
  return q
}

export function zet(tabellen: Record<string, Rij[]>, over: Partial<Pick<typeof staat, 'gebruiker' | 'bestanden' | 'logins'>> = {}) {
  const db = nepDatabank(tabellen) as any, van = db.from
  let volg = 0
  db.from = (tabel: string) => aangevuld(van(tabel))
  db.storage = { from: () => ({
    list: async (map: string) => ({ data: staat.bestanden.filter((p) => p.startsWith(`${map}/`)).map((p) => ({ name: p.slice(map.length + 1), metadata: { size: 10, mimetype: 'image/png' } })), error: null }),
    remove: async (paden: string[]) => { staat.bestanden = staat.bestanden.filter((p) => !paden.includes(p)); return { data: [], error: null } },
    createSignedUrls: async (paden: string[]) => ({ data: paden.map((path) => ({ path, signedUrl: `https://opslag.test/${path}` })), error: null }),
  }) }
  db.auth = { admin: {
    getUserById: async (id: string) => ({ data: { user: staat.logins[id] ?? null }, error: null }),
    createUser: async (l: Rij) => { const id = `login-${++volg}`; staat.logins[id] = { id, ...l }; return { data: { user: { id } }, error: null } },
    updateUserById: async (id: string, w: Rij) => { const f = staat.loginFout?.(id, w); if (f) return { data: { user: null }, error: { message: f } }; staat.logins[id] = { ...staat.logins[id], id, ...w }; return { data: { user: staat.logins[id] }, error: null } },
    deleteUser: async (id: string) => { const f = staat.loginFout?.(id, null); if (f) return { data: null, error: { message: f } }; delete staat.logins[id]; return { data: {}, error: null } },
    listUsers: async () => ({ data: { users: Object.values(staat.logins) }, error: null }),
  } }
  Object.assign(staat, { bank: db, gebruiker: { id: BAAS.userId, email: BAAS.email, user_metadata: {} }, bestanden: [], logins: {}, loginFout: null, mails: [], audits: [], ...over })
  return db
}
/** Deze vraag mislukt vanaf nu (soort: select, insert, update, delete of upsert). `keer`: enkel de zoveelste. */
export function mislukt(tabel: string, soort = 'select', keer = 0) {
  let n = 0
  staat.bank.schrijf = []; staat.mails = []; staat.audits = []
  staat.bank.fout = (t: string, s: string) => (t === tabel && s === soort && (!keer || ++n === keer) ? STORING : undefined)
}
export const goed = () => { staat.bank.fout = null }
export const t = (naam: string): Rij[] => staat.bank.tabellen[naam] ?? []

const { NextRequest } = require('next/server') as typeof import('next/server')
/** Een verzoek aan een echte route, met het antwoord als { status, ...json }. */
export async function vraag(route: any, methode: string, body?: unknown, o: { id?: string; zoek?: string } = {}): Promise<Rij> {
  const r = await route[methode](new NextRequest(`http://app.test/api${o.zoek ?? ''}`, { method: methode, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }), { params: Promise.resolve({ id: o.id ?? '' }) })
  return { status: r.status, ...(await r.json()) }
}
