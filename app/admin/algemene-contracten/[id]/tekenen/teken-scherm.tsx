'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CheckCircle2, Loader2, MapPin, PenLine, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { HandtekeningVak } from '@/components/admin/handtekening-vak'
import { PdfVakken, type Vak, type VeldVak } from '@/components/esign/pdf-vakken'
import { datumRegel } from '@/lib/contracten/tegenhandtekening'
import { ONS_SNELLE_VELDEN, isOnsVeld, onsLabels, voorstelOnsWaarde } from '@/lib/contracten/ons-velden'
import { PARTIJ_SNELLE_VELDEN, type AcVeld, type VeldWaarden } from '@/lib/algemene-contracten/velden'
import { namenLijst, type Zone } from '@/lib/algemene-contracten/model'
import { bewaarVorigeHandtekening, leesVorigeHandtekening } from '@/lib/contracten/vorige-handtekening'

/** Zelfde sleutel als het tegentekenen: je handtekening van daarnet staat klaar (enkel in dit tabblad). */
const VENNOOTSCHAP = 'NextGen Agency BV'

/** Staat dit veld al op de PDF (een collega of de andere partij vulde het in)? */
const alIngevuld = (f: AcVeld, al: VeldWaarden) => (isOnsVeld(f) ? f.label in al.ons : f.label in al.partij)

/**
 * Links de PDF met het gele vak (jouw handtekening, met eronder naam en datum
 * en uur), grijs de plaats van collega's die nog tekenen en, als de andere
 * partij ook tekent, het blauwe vak voor hen. Daarbij de invulvelden zoals bij
 * de klantovereenkomsten: de AI zoekt ze in de PDF (geel = wij, blauw = de
 * andere partij), alles te verslepen, toe te voegen of weg te halen.
 * Rechts onze velden invullen en tekenen.
 */
export function AcTekenScherm({ contractId, pdfUrl, naam, email, tegenpartij, onsKan, reden, onsGetekend, anderen, partijPlaatsen, beginOns, beginPartij, partijGekozen, volgendeId, beginVelden, waardenAl, gezocht }: {
  contractId: string
  pdfUrl: string | null
  naam: string
  email: string | null
  tegenpartij: string | null
  onsKan: boolean
  /** Waarom je niet (meer) tekent, als dat zo is. */
  reden: string | null
  /** Jouw eigen handtekening, als je al tekende. */
  onsGetekend: { door: string | null; op: string } | null
  /** Collega's die nog tekenen, met hun plaats. */
  anderen: { persoon: string; zone: Zone }[]
  partijPlaatsen: boolean
  beginOns: Zone
  beginPartij: Zone
  /** Koos iemand al een plaats voor de andere partij, of is het de standaardplaats? */
  partijGekozen: boolean
  volgendeId: string | null
  /** De invulvelden van het contract (van ons en van de andere partij). */
  beginVelden: AcVeld[]
  /** Wat al op de PDF staat. */
  waardenAl: VeldWaarden
  /** Zocht de AI al eens naar velden? Zo niet, dan meteen. */
  gezocht: boolean
}) {
  const router = useRouter()
  const [ons, setOns] = useState<Zone>(beginOns)
  const [partij, setPartij] = useState<Zone>(beginPartij)
  const geraakt = useRef({ ons: false, partij: false })
  const partijBewaard = useRef(partijGekozen)
  /** De plaats voor de andere partij gaat mee als jij ze verzette of als er nog geen gekozen was: anders blijft wat een collega koos. */
  const partijMee = () => (partijPlaatsen && (geraakt.current.partij || !partijBewaard.current) ? { partij_zone: partij } : {})
  const [actief, setActief] = useState<'ons' | 'partij'>(onsKan ? 'ons' : 'partij')
  const [pagina, setPagina] = useState(onsKan ? beginOns.page : beginPartij.page)
  const [png, setPng] = useState<string | null>(null)
  const [vorige, setVorige] = useState<string | null | undefined>(undefined)
  const [bezig, setBezig] = useState(false)
  const [datum, setDatum] = useState(() => datumRegel(new Date()))
  useEffect(() => { const t = setInterval(() => setDatum(datumRegel(new Date())), 15_000); return () => clearInterval(t) }, [])
  useEffect(() => { setVorige(leesVorigeHandtekening(email)) }, [email])
  const kies = (v: string | null) => { setPng(v); bewaarVorigeHandtekening(email, v) }

  // ── Invulvelden ─────────────────────────────────────────────────────────────
  const bewerkbaar = onsKan || partijPlaatsen
  const [velden, setVelden] = useState<AcVeld[]>(beginVelden)
  const [aangepast, setAangepast] = useState(false)
  /** De velden zoals ze bewaard staan, voor zover dit scherm weet. */
  const bewaardeVelden = useRef(beginVelden)
  const voorstel = (l: { label: string; type: string }) => voorstelOnsWaarde(l, { naam, email, op: new Date(), vennootschap: VENNOOTSCHAP })
  const [waarden, setWaarden] = useState<Record<string, string>>(() => {
    const uit: Record<string, string> = {}
    for (const l of onsLabels(beginVelden.filter((f) => !alIngevuld(f, waardenAl)))) uit[l.label] = voorstel(l)
    return uit
  })
  const [zoeken, setZoeken] = useState<'bezig' | 'klaar' | 'fout' | null>(null)
  const [eigen, setEigen] = useState<{ wie: 'ons' | 'partij'; tekst: string } | null>(null)

  const zetVelden = (u: (v: AcVeld[]) => AcVeld[]) => { setVelden(u); setAangepast(true) }
  // Nieuwe velden van de AI: een voorstel voor onze waarden, wat je al typte blijft. Begon het zoeken vanzelf,
  // dan blijven ook de velden die je intussen zelf toevoegde, op hun plaats in de lijst: zo versleep je altijd hetzelfde veld.
  const naZoeken = (nieuw: AcVeld[], vanzelf: boolean) => {
    bewaardeVelden.current = nieuw
    const zelfde = (a: AcVeld, b: AcVeld) => a.label === b.label && isOnsVeld(a) === isOnsVeld(b)
    setVelden((v) => (vanzelf ? [...v, ...nieuw.filter((n) => !v.some((f) => zelfde(f, n)))] : nieuw))
    setWaarden((w) => {
      const uit = { ...w }
      for (const l of onsLabels(nieuw.filter((f) => !alIngevuld(f, waardenAl)))) if (!(l.label in uit)) uit[l.label] = voorstel(l)
      return uit
    })
  }

  const zoek = async (vanzelf = false) => {
    setZoeken('bezig')
    try {
      const r = await fetch(`/api/admin/algemene-contracten/${contractId}/velden`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ zoeken: true, ...(vanzelf ? { vanzelf } : {}) }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Velden zoeken mislukt')
      naZoeken(Array.isArray(j.velden) ? j.velden : [], vanzelf)
      if (!vanzelf) setAangepast(false)
      // De plaats van de handtekeningen enkel als je ze zelf nog niet verplaatste.
      if (j.ons && onsKan && !geraakt.current.ons && !onsGetekend) setOns(j.ons)
      if (j.partij && partijPlaatsen) { partijBewaard.current = true; if (!geraakt.current.partij) setPartij(j.partij) }
      setZoeken('klaar')
    } catch (e) {
      setZoeken('fout')
      toast.error(e instanceof Error ? e.message : 'Velden zoeken mislukt')
    }
  }
  // Nog nooit gezocht: meteen, zoals een opgeladen klantovereenkomst.
  useEffect(() => { if (!gezocht && bewerkbaar && !beginVelden.length) zoek(true) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const voegToe = (wie: 'ons' | 'partij', label: string, type: AcVeld['type']) => {
    const basis = label.trim().slice(0, 120)
    if (!basis) return
    const kantVan = (f: AcVeld) => (isOnsVeld(f) ? 'ons' : 'partij')
    const bezet = (l: string) => velden.some((f) => kantVan(f) === wie && f.label.toLowerCase() === l.toLowerCase())
    let l = basis, n = 2
    while (bezet(l)) l = `${basis} ${n++}`
    // Bij het eigen vak als dat op deze pagina staat, anders midden op de pagina.
    const z = wie === 'ons' ? ons : partij
    const opPagina = velden.filter((f) => f.page_number === pagina && kantVan(f) === wie).length
    const x = z.page === pagina ? Math.max(2, Math.min(80, z.x)) : 30
    const y = z.page === pagina ? Math.max(2, z.y - 4 * (opPagina + 1)) : Math.min(90, 40 + 4 * opPagina)
    zetVelden((v) => [...v, { label: l, type, page_number: pagina, x, y, width: 160, height: 16, required: wie === 'partij', ...(wie === 'ons' ? { wie: 'ons' as const } : {}) }])
    if (wie === 'ons') setWaarden((w) => ({ ...w, [l]: voorstel({ label: l, type }) }))
  }
  const haalWeg = (wie: 'ons' | 'partij', label: string) => {
    zetVelden((v) => v.filter((f) => !((isOnsVeld(f) ? 'ons' : 'partij') === wie && f.label === label)))
    if (wie === 'ons') setWaarden((w) => { const k = { ...w }; delete k[label]; return k })
  }
  const zetVerplicht = (label: string, aan: boolean) => zetVelden((v) => v.map((f) => (!isOnsVeld(f) && f.label === label ? { ...f, required: aan } : f)))

  const onsOpen = velden.filter((f) => isOnsVeld(f) && f.type !== 'signature' && !alIngevuld(f, waardenAl))
  const onsLijst = onsLabels(onsOpen)
  const partijOpen = velden.filter((f) => !isOnsVeld(f) && f.type !== 'signature' && !alIngevuld(f, waardenAl))
  const partijLijst = [...new Map(partijOpen.map((f) => [f.label, f])).values()]
  const alOpPdf = [...new Set(velden.filter((f) => alIngevuld(f, waardenAl)).map((f) => f.label))]
  const ontbreekt = onsKan ? onsLijst.filter((l) => l.verplicht && l.type !== 'checkbox' && !(waarden[l.label] ?? '').trim()).map((l) => l.label) : []

  const veldVakken: VeldVak[] = velden.map((f, i) => ({ f, i })).filter(({ f }) => f.type !== 'signature' && !alIngevuld(f, waardenAl) && (isOnsVeld(f) || partijPlaatsen)).map(({ f, i }) => {
    const vanOns = isOnsVeld(f)
    return {
      key: String(i), label: f.label, kleur: vanOns ? 'geel' as const : 'blauw' as const,
      page: f.page_number, x: f.x, y: f.y, w: f.width, h: f.height,
      waarde: vanOns && onsKan ? waarden[f.label] : undefined, bewerkbaar,
    }
  })
  const zetVeld = (key: string, pos: { x: number; y: number }) => zetVelden((v) => v.map((f, i) => (String(i) === key ? { ...f, ...pos } : f)))

  const naamPartij = tegenpartij || 'de andere partij'
  const vakken: Vak[] = [
    ...(onsKan ? [{ key: 'ons', label: 'Jouw handtekening', kleur: 'geel' as const, zone: ons, png, regels: [`${naam} · ${VENNOOTSCHAP}`, datum], bewerkbaar: true }] : []),
    ...anderen.map((a) => ({ key: `ander-${a.persoon}`, label: `Plaats ${a.persoon}`, kleur: 'grijs' as const, zone: a.zone, regels: [a.persoon, 'Tekent nog'], bewerkbaar: false })),
    ...(partijPlaatsen ? [{ key: 'partij', label: `Handtekening ${naamPartij}`, kleur: 'blauw' as const, zone: partij, regels: ['Naam', 'Datum en uur'], bewerkbaar: true }] : []),
  ]
  const zetZone = (key: string, z: Zone) => {
    if (key === 'ons') { geraakt.current.ons = true; setOns(z) } else { geraakt.current.partij = true; setPartij(z) }
  }

  const teken = async (doorgaan: boolean) => {
    if (!png) { toast.error('Teken eerst je handtekening.'); return }
    if (ontbreekt.length) { toast.error(`Vul nog in: ${ontbreekt.join(', ')}.`); return }
    setBezig(true)
    try {
      const ingevuld: Record<string, string> = {}
      for (const l of onsLijst) ingevuld[l.label] = waarden[l.label] ?? ''
      const r = await fetch(`/api/admin/algemene-contracten/${contractId}/tekenen`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handtekening: png, zone: ons, ...partijMee(), velden: ingevuld, ...(aangepast ? { veld_defs: velden, gezien: bewaardeVelden.current } : {}) }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Tekenen mislukt')
      const nog: string[] = Array.isArray(j.nog) ? j.nog : []
      toast.success(nog.length ? `Ondertekend. Nog te tekenen door ${namenLijst(nog)}: die zien het bij hun taken.` : partijPlaatsen ? `Ondertekend. Stuur het nu naar ${naamPartij} om ook te tekenen.` : 'Ondertekend.')
      router.push(doorgaan && volgendeId ? `/admin/algemene-contracten/${volgendeId}/tekenen` : `/admin/algemene-contracten/${contractId}${partijPlaatsen && !nog.length ? '?versturen=1' : ''}`)
      router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Tekenen mislukt'); setBezig(false) }
  }

  const plaatsBewaren = async () => {
    setBezig(true)
    try {
      if (aangepast) {
        const v = await fetch(`/api/admin/algemene-contracten/${contractId}/velden`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ velden, gezien: bewaardeVelden.current }) })
        const jv = await v.json().catch(() => ({}))
        if (!v.ok) throw new Error(jv.error || 'Velden bewaren mislukt')
        bewaardeVelden.current = Array.isArray(jv.velden) ? jv.velden : velden
      }
      const r = await fetch(`/api/admin/algemene-contracten/${contractId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(onsKan ? { mijn_zone: ons } : {}), ...partijMee() }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Bewaren mislukt')
      toast.success(aangepast ? 'Plaats en velden bewaard.' : 'Plaats bewaard.')
      router.push(`/admin/algemene-contracten/${contractId}${partijPlaatsen && !onsKan ? '?versturen=1' : ''}`)
      router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt'); setBezig(false) }
  }

  if (!bewerkbaar) {
    return (
      <div className="card-base text-sm text-gray-700 flex items-start gap-2">
        <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5 shrink-0" />
        <span>{onsGetekend ? `Je tekende dit op ${new Date(onsGetekend.op).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' })}.` : reden ?? 'Hier moet niemand meer tekenen.'} <Link href={`/admin/algemene-contracten/${contractId}`} className="underline">Terug naar het contract</Link></span>
      </div>
    )
  }

  const snelKnop = (wie: 'ons' | 'partij', v: { label: string; type: AcVeld['type'] }) => (
    <button key={`${wie}-${v.label}`} type="button" onClick={() => voegToe(wie, v.label, v.type)} className="text-[11px] px-2 py-1 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 inline-flex items-center gap-0.5"><Plus className="h-3 w-3" />{v.label}</button>
  )
  const eigenVeld = (wie: 'ons' | 'partij') => (
    <>
      <button type="button" onClick={() => setEigen({ wie, tekst: '' })} className="text-[11px] px-2 py-1 rounded-lg border border-dashed border-gray-300 text-gray-600 hover:bg-gray-50 inline-flex items-center gap-0.5"><Plus className="h-3 w-3" />Ander veld</button>
      {eigen?.wie === wie && (
        <form className="flex gap-1.5 w-full" onSubmit={(e) => { e.preventDefault(); voegToe(wie, eigen.tekst, 'text'); setEigen(null) }}>
          <input autoFocus className="input-base text-sm py-1.5 flex-1" placeholder="Naam van het veld" value={eigen.tekst} onChange={(e) => setEigen({ wie, tekst: e.target.value })} />
          <button type="submit" disabled={!eigen.tekst.trim()} className="btn-secondary text-xs px-2.5">Toevoegen</button>
        </form>
      )}
    </>
  )
  const paginaVan = (label: string, vanOns: boolean) => {
    const p = [...new Set(velden.filter((f) => f.label === label && isOnsVeld(f) === vanOns).map((f) => f.page_number))]
    return p.some((x) => x !== pagina) ? ` · pagina ${p.join(', ')}` : ''
  }

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-6 items-start">
      <PdfVakken pdfUrl={pdfUrl} vakken={vakken} velden={veldVakken} actief={actief} onZone={zetZone} onVeld={zetVeld} onPagina={setPagina} />
      <aside className="card-base space-y-4 lg:sticky lg:top-6">
        {/* Wat de AI deed: zoeken, gevonden, opnieuw. */}
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600 flex items-start gap-2">
          {zoeken === 'bezig' ? <Loader2 className="h-3.5 w-3.5 animate-spin mt-0.5 shrink-0" /> : <Sparkles className="h-3.5 w-3.5 mt-0.5 shrink-0" />}
          <span className="flex-1">
            {zoeken === 'bezig' ? 'De AI zoekt de invulvelden in de PDF…'
              : velden.length ? `${velden.length} ${velden.length === 1 ? 'veld' : 'velden'} op de PDF${zoeken === 'klaar' ? ', net gevonden' : ''}. Geel vullen wij in, blauw ${naamPartij}. Sleep een veld als het niet goed staat.`
              : zoeken === 'fout' ? 'De velden zoeken lukte niet. Voeg ze zelf toe of probeer opnieuw.'
              : 'Nog geen invulvelden. Laat de AI zoeken of voeg ze zelf toe.'}
          </span>
          {zoeken !== 'bezig' && (
            <button type="button" onClick={() => zoek()} className="shrink-0 inline-flex items-center gap-1 text-gray-700 hover:text-black underline underline-offset-2">
              <RefreshCw className="h-3 w-3" />{velden.length ? 'Opnieuw zoeken' : 'Velden zoeken'}
            </button>
          )}
        </div>

        {onsKan && partijPlaatsen && (
          <div>
            <span className="block text-xs font-medium text-gray-600 mb-1">Je verplaatst</span>
            <div className="inline-flex rounded-full border border-gray-200 p-0.5 text-xs">
              <button type="button" onClick={() => setActief('ons')} className={`px-3 py-1 rounded-full ${actief === 'ons' ? 'bg-amber-400 text-gray-900' : 'text-gray-600'}`}>Jouw handtekening</button>
              <button type="button" onClick={() => setActief('partij')} className={`px-3 py-1 rounded-full ${actief === 'partij' ? 'bg-blue-500 text-white' : 'text-gray-600'}`}>{tegenpartij || 'Andere partij'}</button>
            </div>
          </div>
        )}

        {onsKan ? (
          <div>
            <h2 className="font-semibold text-gray-900">Namens {VENNOOTSCHAP}</h2>
            <p className="text-xs text-gray-500 mt-1">Je tekent als {naam}. Je naam en datum en uur komen vanzelf onder je handtekening.{anderen.length ? ` Grijs = de plaats van ${namenLijst(anderen.map((a) => a.persoon))}.` : ''}{partijPlaatsen ? ` Het blauwe vak is de plek voor ${naamPartij}; die tekent daarna via een link in de mail.` : ''}</p>
          </div>
        ) : (
          <div>
            <h2 className="font-semibold text-gray-900">Plaats voor {naamPartij}</h2>
            <p className="text-xs text-gray-500 mt-1">{onsGetekend ? 'Je tekende al. ' : ''}Sleep het blauwe vak naar de plek waar {naamPartij} tekent. Daar komen hun handtekening, naam en datum en uur.</p>
          </div>
        )}

        {onsKan && (
          <div className="space-y-2">
            <span className="block text-xs font-medium text-gray-600">Onze velden</span>
            {onsLijst.length === 0 && <p className="text-[11px] text-gray-500">Moet er ook iets van ons op, zoals de datum, je naam of ons btw-nummer? Voeg het toe en sleep het op de PDF naar de juiste plek.</p>}
            {onsLijst.map((l) => (
              <div key={l.label}>
                <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500 mb-0.5">
                  <span className="truncate">{l.label}{l.verplicht && l.type !== 'checkbox' ? ' *' : ''}{paginaVan(l.label, true)}</span>
                  <button type="button" onClick={() => haalWeg('ons', l.label)} className="text-gray-400 hover:text-red-600" title="Veld weghalen"><X className="h-3.5 w-3.5" /></button>
                </div>
                {l.type === 'checkbox' ? (
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={waarden[l.label] === 'X'} onChange={(e) => setWaarden((w) => ({ ...w, [l.label]: e.target.checked ? 'X' : '' }))} />Aanvinken</label>
                ) : (
                  <input className="input-base text-sm py-1.5" value={waarden[l.label] ?? ''} placeholder={l.type === 'date' ? 'dd/mm/jjjj' : ''}
                    onChange={(e) => setWaarden((w) => ({ ...w, [l.label]: e.target.value }))} />
                )}
              </div>
            ))}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ONS_SNELLE_VELDEN.map((v) => snelKnop('ons', v))}
              {eigenVeld('ons')}
            </div>
          </div>
        )}

        {partijPlaatsen && (
          <div className="space-y-2">
            <span className="block text-xs font-medium text-gray-600">Velden voor {naamPartij}</span>
            {partijLijst.length === 0
              ? <p className="text-[11px] text-gray-500">Moet {naamPartij} iets invullen, zoals hun naam, functie of de datum? Voeg het toe; zij vullen het in via hun link.</p>
              : partijLijst.map((f) => (
                <div key={f.label} className="flex items-center gap-2 text-sm">
                  <span className="h-2 w-2 rounded-full bg-blue-500 shrink-0" />
                  <span className="flex-1 min-w-0 truncate">{f.label}<span className="text-[11px] text-gray-400">{paginaVan(f.label, false)}</span></span>
                  {f.type !== 'checkbox' && (
                    <label className="text-[11px] text-gray-500 inline-flex items-center gap-1 shrink-0"><input type="checkbox" checked={!!f.required} onChange={(e) => zetVerplicht(f.label, e.target.checked)} />verplicht</label>
                  )}
                  <button type="button" onClick={() => haalWeg('partij', f.label)} className="text-gray-400 hover:text-red-600 shrink-0" title="Veld weghalen"><X className="h-3.5 w-3.5" /></button>
                </div>
              ))}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {PARTIJ_SNELLE_VELDEN.map((v) => snelKnop('partij', v))}
              {eigenVeld('partij')}
            </div>
          </div>
        )}

        {alOpPdf.length > 0 && <p className="text-[11px] text-gray-500">Staat al op de PDF: {alOpPdf.join(', ')}.</p>}

        {onsKan ? (
          <>
            <div>
              <span className="block text-xs font-medium text-gray-600 mb-1">Handtekening</span>
              {vorige === undefined ? <div className="h-[150px] rounded-xl border border-dashed border-gray-300" /> : (
                <HandtekeningVak key={vorige ? 'vorige' : 'leeg'} onChange={kies} beginWaarde={vorige} hoogte={150} />
              )}
              {vorige && png === vorige && <p className="text-[11px] text-gray-500 mt-1">Je handtekening van daarnet staat klaar.</p>}
            </div>
            <div className="space-y-2">
              <button type="button" onClick={() => teken(false)} disabled={bezig || !png || zoeken === 'bezig'} className="btn-primary w-full">
                {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <PenLine className="h-4 w-4" />}Ondertekenen
              </button>
              {volgendeId && !partijPlaatsen && <button type="button" onClick={() => teken(true)} disabled={bezig || !png || zoeken === 'bezig'} className="btn-secondary w-full text-sm">Ondertekenen en volgende</button>}
              <button type="button" onClick={plaatsBewaren} disabled={bezig || zoeken === 'bezig'} className="w-full text-xs text-gray-500 hover:text-black underline underline-offset-2">Enkel de plaats en velden bewaren, later tekenen</button>
            </div>
          </>
        ) : (
          <button type="button" onClick={plaatsBewaren} disabled={bezig || zoeken === 'bezig'} className="btn-primary w-full">
            {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}Plaats en velden bewaren
          </button>
        )}
        <p className="text-[11px] text-gray-500">Staat een vak of veld niet goed? Sleep het op de PDF naar de juiste plek, of trek aan het hoekje van een vak om het groter te maken.</p>
      </aside>
    </div>
  )
}
