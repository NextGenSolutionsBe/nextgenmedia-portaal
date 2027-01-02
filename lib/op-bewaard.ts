/**
 * Een instellingenobject dat in één keer bewaard wordt, terwijl een collega het intussen ook aanpaste. Het scherm stuurt
 * wat er nu in staat (`nu`) en wat het toonde (`gezien`): enkel wat je zelf veranderde, komt op wat er bewaard staat. In
 * een object per veld, in een lijst per item. Zonder `gezien` (een tab van vroeger) geldt `nu` in zijn geheel.
 * Normaliseer de drie op dezelfde manier, anders lijkt een veld gewijzigd dat dat niet is.
 */
export function opBewaard<T>(bewaard: T, gezien: unknown, nu: T): T {
  if (gelijk(nu, gezien)) return bewaard
  if (isObject(bewaard) && isObject(gezien) && isObject(nu)) {
    const velden = [...new Set([...Object.keys(bewaard), ...Object.keys(nu)])]
    return Object.fromEntries(velden.map((k) => [k, opBewaard(bewaard[k], gezien[k], nu[k])])) as T
  }
  if (Array.isArray(bewaard) && Array.isArray(gezien) && Array.isArray(nu)) {
    return [...nu.filter((x) => !heeft(gezien, x) || heeft(bewaard, x)), ...bewaard.filter((x) => !heeft(gezien, x) && !heeft(nu, x))] as T
  }
  return nu
}

const gelijk = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const heeft = (lijst: unknown[], x: unknown) => lijst.some((y) => gelijk(x, y))
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
