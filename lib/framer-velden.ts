// ── Framer CMS: veldwaarden lezen en schrijven ───────────────────────────────
// Puur, zonder server: de vertaling tussen wat Framer bewaart en de eenvoudige
// waarden (tekst) die de klant in de app bewerkt.

export type FramerEnumCase = { id: string; name: string }
export type FramerField = { id: string; name: string; type: string; editable: boolean; options?: FramerEnumCase[] }
/** Waarde per veld-id. `null` = de klant maakte dit veld uitdrukkelijk leeg. */
export type VeldWaarden = Record<string, string | null>

/** Veldtypes die Framer leeg aanvaardt. Een getal of keuzelijst kan niet leeg. */
const LEEG_TE_MAKEN = new Set(['image', 'file', 'date', 'link', 'collectionReference', 'multiCollectionReference'])

/**
 * De ingevulde waarden van een bestaand item, met `null` voor een veld dat de klant net
 * leegmaakte. Nodig omdat een lege tekst niets zegt: oudere rijen hebben die ook staan
 * voor velden die op de website wel gevuld zijn, en die mogen we nooit wissen.
 */
export function metLeeggemaakt(fields: FramerField[], vorige: Record<string, unknown>, nieuw: Record<string, unknown>): Record<string, unknown> {
  const uit = { ...nieuw }
  for (const f of fields) {
    if (!LEEG_TE_MAKEN.has(f.type) || !(f.id in nieuw) || displayValue(nieuw[f.id]).trim() !== '') continue
    uit[f.id] = vorige[f.id] === null || displayValue(vorige[f.id]).trim() !== '' ? null : ''
  }
  return uit
}

/** De namen van de velden die de klant leegmaakte. */
export const leeggemaakt = (fields: FramerField[], values: VeldWaarden): string[] =>
  fields.filter((f) => values[f.id] === null && LEEG_TE_MAKEN.has(f.type)).map((f) => f.name || f.id)

/** Ruwe Framer-fieldData-entry → leesbare weergavewaarde (string). */
export function displayValue(entry: unknown): string {
  if (entry == null) return ''
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = entry as any
  const v = e.value ?? e
  if (v == null) return ''
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v)
  // Meerdere verwijzingen: de item-id's met een komma ertussen. Een galerij (objecten) tonen we niet.
  if (Array.isArray(v)) return v.every((x) => typeof x === 'string') ? v.join(',') : ''
  if (typeof v === 'object') return String(v.url ?? v.value?.url ?? v.name ?? v.id ?? '')
  return ''
}

/** 'YYYY-MM-DD' of ISO → volledige ISO-datum (zoals Framer die bewaart), of null. */
function toIsoDate(v: string): string | null {
  const d = new Date(v.length <= 10 ? `${v}T00:00:00.000Z` : v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

// Bouwt de Framer-fieldData-input. LEGE niet-tekstvelden (datum/enum/image/file/
// referenties/getal) worden BEWUST overgeslagen: Framer valideert elke entry strikt
// (typia) en wijst een heel item af bij één ongeldige/lege waarde. Tekstvelden mogen
// wél leeg zijn (geldige lege string). Datum wordt naar volledige ISO genormaliseerd.
// Enkel wat de klant uitdrukkelijk leegmaakte (null, zie metLeegmaken) sturen we leeg door.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildFieldDataInput(fields: FramerField[], values: VeldWaarden, opts?: { metLeegmaken?: boolean }): Record<string, any> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: Record<string, any> = {}
  for (const f of fields) {
    if (!(f.id in values)) continue
    if (values[f.id] === null && LEEG_TE_MAKEN.has(f.type)) {
      if (opts?.metLeegmaken) out[f.id] = { type: f.type, value: f.type === 'multiCollectionReference' ? [] : null }
      continue
    }
    // Waarde kan een kale string zijn OF (bij oudere/ruwe data) een Framer-entry-
    // object zoals { type:'enum', value:'Overig' }. displayValue herleidt beide
    // naar de onderliggende scalar (case-naam / url / tekst), anders wordt een
    // object ".toString()"'d tot "[object Object]" → Framer wijst het item af.
    const v = displayValue(values[f.id])
    // Vangrail: een kapotte waarde die eerder als object werd opgeslagen kan als
    // de letterlijke tekst "[object Object]" in de DB staan → behandel als leeg
    // zodat Framer het item niet afwijst.
    const empty = v.trim() === '' || v === '[object Object]'
    switch (f.type) {
      case 'number': { if (empty) break; const n = Number(v); if (!Number.isNaN(n)) out[f.id] = { type: 'number', value: n }; break }
      case 'boolean': out[f.id] = { type: 'boolean', value: v === 'true' || v === '1' || v === 'on' }; break
      case 'formattedText': out[f.id] = { type: 'formattedText', value: v, contentType: 'html' }; break
      // LET OP — lees- en schrijfvorm verschillen bij image/file:
      // lezen geeft een object (ImageFieldDataEntry.value = { id, url, … }),
      // maar schrijven verwacht de kale URL (…EntryInput.value = string | null).
      case 'image': if (!empty) out[f.id] = { type: 'image', value: v }; break
      case 'file': if (!empty) out[f.id] = { type: 'file', value: v }; break
      case 'date': { if (empty) break; const iso = toIsoDate(v); if (iso) out[f.id] = { type: 'date', value: iso }; break }
      case 'enum': {
        if (empty) break
        const opts = f.options ?? []
        if (opts.length === 0) { out[f.id] = { type: 'enum', value: v }; break } // cases onbekend → best effort
        const match = opts.find((o) => o.id === v || o.name === v)
          ?? opts.find((o) => o.id.toLowerCase() === v.toLowerCase() || o.name.toLowerCase() === v.toLowerCase())
        // Geldige case → stuur de case-id. Ongeldige categorie → OVERSLAAN zodat
        // Framer het hele item niet afwijst (categorie blijft dan gewoon leeg).
        if (match) out[f.id] = { type: 'enum', value: match.id }
        break
      }
      case 'color': if (!empty) out[f.id] = { type: 'color', value: v }; break
      case 'link': if (!empty) out[f.id] = { type: 'link', value: v }; break
      case 'collectionReference': if (!empty) out[f.id] = { type: 'collectionReference', value: v }; break
      case 'multiCollectionReference': if (!empty) out[f.id] = { type: 'multiCollectionReference', value: v.split(',').map((s) => s.trim()).filter(Boolean) }; break
      case 'array': break // een galerij beheer je in Framer zelf
      default: out[f.id] = { type: 'string', value: v }
    }
  }
  return out
}
