/**
 * Een lijst of object dat als één geheel bewaard wordt (de instellingen, een checklist, wie eraan werkt), uit een venster
 * dat al even openstond. Het venster stuurt mee wat het toonde (`gezien`); op wat er nu bewaard staat (`nu`, vers gelezen)
 * komt enkel wat jij aanpaste, toevoegde of weghaalde. Zo blijft wat een collega intussen veranderde.
 * Komt er geen `gezien` mee, dan telt `mijn` zoals het is.
 * Losse velden van één rij: enkelGewijzigd (lib/enkel-gewijzigd.ts). Een tekst die vanzelf bewaart: tekstGekend, onderaan.
 * Pure module (client-safe), getest in tests/oud-venster-mensen.test.ts.
 */
type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export function opNieuwste<T>(mijn: T, gezien: unknown, nu: unknown): T {
  if (gezien === undefined || zelfde(gezien, nu)) return mijn
  if (zelfde(mijn, gezien)) return nu as T
  if (isObj(mijn) && isObj(gezien) && isObj(nu)) return perVeld(mijn, gezien, nu) as T
  if (Array.isArray(mijn) && Array.isArray(gezien) && Array.isArray(nu)) return perRij(mijn, gezien, nu) as T
  return mijn
}

/** Zelfde inhoud, los van de volgorde van de velden (de databank bewaart die niet). Niet ingevuld is niet ingevuld. */
export function zelfde(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => zelfde(x, b[i]))
  if (isObj(a) && isObj(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => zelfde(a[k], b[k]))
  return (a ?? null) === (b ?? null)
}

function perVeld(mijn: Obj, gezien: Obj, nu: Obj): Obj {
  const uit = { ...nu }
  for (const k of new Set([...Object.keys(gezien), ...Object.keys(mijn)])) {
    if (k in mijn) uit[k] = opNieuwste(mijn[k], gezien[k], nu[k])
    else delete uit[k]
  }
  return uit
}

/** Waaraan je een rij herkent. Een losse waarde (een naam, een id) is haar eigen sleutel. */
const sleutel = (x: unknown) => String((isObj(x) ? x.id ?? x.key ?? x.slug ?? x.url ?? x.naam ?? x.titel ?? x.jaar ?? JSON.stringify(x) : x))

function perRij(mijn: unknown[], gezien: unknown[], nu: unknown[]): unknown[] {
  const [m, g, n] = [mijn, gezien, nu].map((lijst) => new Map(lijst.map((x) => [sleutel(x), x])))
  // Twee rijen met dezelfde sleutel zijn niet uit elkaar te houden: dan telt jouw lijst.
  if (m.size < mijn.length || g.size < gezien.length || n.size < nu.length) return mijn
  const uit = new Map<string, unknown>()
  for (const [k, rij] of n) {
    if (m.has(k)) uit.set(k, opNieuwste(m.get(k), g.get(k), rij))
    else if (!g.has(k)) uit.set(k, rij) // een collega voegde ze toe; anders haalde jij ze weg
  }
  // Wat jij toevoegde. Een rij die een collega intussen weghaalde, blijft weg, tenzij jij ze aanpaste.
  for (const [k, rij] of m) if (!n.has(k) && !(g.has(k) && zelfde(g.get(k), rij))) uit.set(k, rij)
  // De volgorde van nu, tenzij jij iets verplaatste; wat erbij komt, staat achter de rij waar het achter stond.
  const verplaatst = !zelfde([...g.keys()].filter((k) => m.has(k)), [...m.keys()].filter((k) => g.has(k)))
  const [eerst, dan] = (verplaatst ? [m, n] : [n, m]).map((lijst) => [...lijst.keys()].filter((k) => uit.has(k)))
  const volgorde = [...eerst]
  dan.forEach((k, i) => { if (!volgorde.includes(k)) volgorde.splice(i ? volgorde.indexOf(dan[i - 1]) + 1 : 0, 0, k) })
  return volgorde.map((k) => uit.get(k))
}

/**
 * Een lange tekst die vanzelf bewaart terwijl je typt (een briefing). `gezien` = de teksten die het venster toonde of zelf
 * verstuurde. Staat er nu iets anders (`nu`), dan schreef een collega er intussen in: false, en dan overschrijven we niets.
 */
export function tekstGekend(gezien: unknown, nieuw: unknown, nu: unknown): boolean {
  const kaal = (x: unknown) => String(x ?? '').slice(0, 40_000).trim()
  return !Array.isArray(gezien) || [...gezien.slice(0, 5), nieuw].some((x) => kaal(x) === kaal(nu))
}
export const TEKST_BOTSING = 'Iemand anders paste dit intussen ook aan. Kopieer je tekst en herlaad de pagina.'
