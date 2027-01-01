'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useEffect, useState } from 'react'
import { Check, ChevronDown, ExternalLink, Loader2, Mail, Pencil, Plus, ShieldCheck, X } from 'lucide-react'
import { NaarBody } from '@/components/admin/naar-body'
import { ENTITEITEN, RITMES, type ClearfactsInstellingen, type Entiteit, type Portaal, type Ritme } from '@/lib/aankoopfacturen/model'
import { BTW_REGIMES, type BtwRegime, type Regimes } from '@/lib/aankoopfacturen/beroepskosten'
import { API, Bol, MetLinks, TOON, datum, kloktijd, post, type Data, type Melding, type Overgeslagen } from './gedeeld'

export type InstellingenDeel = 'clearfacts' | 'bronnen' | 'websites' | 'btw'

/** Alles wat je zelden aanpast, in een paneel rechts: Clearfacts, mailboxen, websites en btw-regime. */
export function InstellingenPaneel({ data, deel, onSluit, onRegimes, onClearfacts, onKlaar, meld }: {
  data: Data; deel: InstellingenDeel; onSluit: () => void
  onRegimes: (r: Regimes) => void; onClearfacts: (c: ClearfactsInstellingen) => void; onKlaar: () => void; meld: (m: Melding) => void
}) {
  // Enkel bij het openen naar het gevraagde deel: anders sprong het paneel bij elke wijziging terug.
  useEffect(() => {
    const t = setTimeout(() => document.getElementById(`instelling-${deel}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60)
    return () => clearTimeout(t)
  }, [deel])
  useEffect(() => {
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') onSluit() }
    window.addEventListener('keydown', toets)
    return () => window.removeEventListener('keydown', toets)
  }, [onSluit])

  return (
    <NaarBody>
      <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onSluit}>
        <aside role="dialog" aria-modal="true" aria-label="Instellingen aankoopfacturen" onClick={(e) => e.stopPropagation()}
          className="bg-white w-full max-w-xl h-full flex flex-col shadow-2xl sm:rounded-l-2xl">
          <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-200">
            <h2 className="text-lg font-bold flex-1">Instellingen</h2>
            <button type="button" onClick={onSluit} className="p-1.5 rounded-full hover:bg-black/[0.05]" aria-label="Sluiten"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-8">
            <Deel id="clearfacts" titel="Naar Clearfacts" uitleg="Het aankoopadres van Clearfacts per bedrijf. De knop Naar Clearfacts mailt de pdf naar dit adres.">
              <ClearfactsInstelling clearfacts={data.clearfacts} onClearfacts={onClearfacts} meld={meld} />
            </Deel>
            <Deel id="bronnen" titel="Waar de facturen vandaan komen" uitleg="De app leest om de 10 minuten. Enkel lezen: mails blijven ongelezen, niets wordt verplaatst of verwijderd, en in de app open je nooit een mail, enkel de pdf van een factuur.">
              <Bronnen data={data} onKlaar={onKlaar} meld={meld} />
            </Deel>
            <Deel id="websites" titel="Facturen op een website" uitleg="Sommige leveranciers zetten hun factuur enkel op hun website. De app kan daar niet inloggen, maar zegt wel wanneer de volgende factuur ontbreekt.">
              <Portalen data={data} onKlaar={onKlaar} meld={meld} />
            </Deel>
            <Deel id="btw" titel="Btw-regime" uitleg="Bepaalt het voorstel voor btw terug per factuur. De boekhouder beslist.">
              <BtwRegimes regimes={data.regimes} onRegimes={onRegimes} meld={meld} />
            </Deel>
          </div>
        </aside>
      </div>
    </NaarBody>
  )
}

function Deel({ id, titel, uitleg, children }: { id: InstellingenDeel; titel: string; uitleg: string; children: React.ReactNode }) {
  return (
    <section id={`instelling-${id}`} className="space-y-3 scroll-mt-4">
      <div>
        <h3 className="text-base font-semibold text-gray-900">{titel}</h3>
        <p className="text-sm text-gray-500 mt-0.5">{uitleg}</p>
      </div>
      {children}
    </section>
  )
}

function ClearfactsInstelling({ clearfacts, onClearfacts, meld }: { clearfacts: ClearfactsInstellingen; onClearfacts: (c: ClearfactsInstellingen) => void; meld: (m: Melding) => void }) {
  const [adressen, setAdressen] = useState<Record<Entiteit, string>>({ bv: clearfacts.bv.adres ?? '', eenmanszaak: clearfacts.eenmanszaak.adres ?? '' })
  const [bezig, setBezig] = useState<Entiteit | null>(null)
  const [meer, setMeer] = useState(clearfacts.bv.aan || clearfacts.eenmanszaak.aan)
  const zet = async (e: Entiteit, patch: { adres?: string; aan?: boolean; belgisch?: boolean }) => {
    setBezig(e)
    try {
      const j = await post<{ clearfacts: ClearfactsInstellingen }>({ actie: 'clearfacts-instelling', entiteit: e, ...patch })
      onClearfacts(j.clearfacts)
      setAdressen((a) => ({ ...a, [e]: j.clearfacts[e].adres ?? '' }))
      if (patch.adres !== undefined) meld({ tekst: j.clearfacts[e].adres ? 'Clearfacts-adres bewaard.' : 'Clearfacts-adres weggehaald.' })
    } catch (err) { meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) } finally { setBezig(null) }
  }
  return (
    <div className="space-y-3">
      {ENTITEITEN.map((e) => {
        const c = clearfacts[e.key]
        const gewijzigd = adressen[e.key].trim().toLowerCase() !== (c.adres ?? '')
        return (
          <div key={e.key} className="rounded-xl border border-gray-200 px-4 py-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="font-medium text-sm flex-1">{e.label}</span>
              {c.adres ? <span className="text-xs text-emerald-700 inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" />Gekoppeld</span> : <span className="text-xs text-gray-500">Nog geen adres</span>}
            </div>
            <div className="flex gap-2">
              <input value={adressen[e.key]} onChange={(ev) => setAdressen((a) => ({ ...a, [e.key]: ev.target.value }))} placeholder={`aankoop-${e.cijfers}@kantoor.clearfacts.be`}
                className="input-base text-sm font-mono" inputMode="email" autoComplete="off" aria-label={`Clearfacts-adres voor aankopen van ${e.label}`} />
              {gewijzigd && (
                <button type="button" disabled={bezig === e.key} onClick={() => { void zet(e.key, { adres: adressen[e.key] }) }} className="btn-primary text-sm shrink-0">
                  {bezig === e.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Bewaren
                </button>
              )}
            </div>
            {!c.adres && <p className="text-xs text-gray-500">Je vindt het in Clearfacts bij de instellingen van de administratie, onder het mailadres voor aankopen.</p>}
          </div>
        )
      })}
      <button type="button" onClick={() => setMeer((m) => !m)} className="text-sm text-gray-600 hover:text-gray-900 inline-flex items-center gap-1" aria-expanded={meer}>
        <ChevronDown className={`h-4 w-4 transition-transform ${meer ? '' : '-rotate-90'}`} />Vanzelf doormailen
      </button>
      {meer && (
        <div className="rounded-xl border border-gray-200 px-4 py-3 space-y-3 text-sm">
          <p className="text-gray-600">Standaard gaat een factuur pas naar Clearfacts als iemand op de knop drukt. Zet je dit aan, dan mailt de app nieuwe facturen ook zelf door, maar enkel als het bedrijf zeker is en de app niet twijfelt.</p>
          {ENTITEITEN.filter((e) => clearfacts[e.key].adres).map((e) => {
            const c = clearfacts[e.key]
            return (
              <div key={e.key} className="space-y-1.5">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={c.aan} disabled={bezig === e.key} onChange={(ev) => { void zet(e.key, { aan: ev.target.checked }) }} />
                  <span>{e.label}: nieuwe facturen vanzelf doormailen{c.aan && c.vanaf ? ` (sinds ${datum(c.vanaf)})` : ''}</span>
                </label>
                {c.aan && (
                  <label className="flex items-center gap-2 pl-6 text-gray-600">
                    <input type="checkbox" checked={c.belgisch} disabled={bezig === e.key} onChange={(ev) => { void zet(e.key, { belgisch: ev.target.checked }) }} />
                    Ook Belgische leveranciers (die komen normaal al via Peppol)
                  </label>
                )}
              </div>
            )
          })}
          {!clearfacts.bv.adres && !clearfacts.eenmanszaak.adres && <p className="text-gray-500">Vul eerst een adres in.</p>}
        </div>
      )}
    </div>
  )
}

function Bronnen({ data, onKlaar, meld }: { data: Data; onKlaar: () => void; meld: (m: Melding) => void }) {
  const [open, setOpen] = useState<string | null>(null)
  const ontkoppel = async (adres: string) => {
    if (!(await zekerWeten(`${adres} niet meer lezen? De facturen die er al uit kwamen blijven staan.`))) return
    try { await post({ actie: 'gmail-ontkoppel', adres }); onKlaar(); meld({ tekst: `${adres} wordt niet meer gelezen.` }) } catch (err) { meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) }
  }
  return (
    <div className="space-y-3">
      <ul className="rounded-xl border border-gray-200 divide-y divide-gray-100">
        {data.mailboxen.map((m) => {
          const toon = !m.gekoppeld ? 'grijs' : m.fout ? 'rood' : 'groen'
          const mappen = m.mappen ?? []
          return (
            <li key={m.adres} className="px-4 py-3 space-y-1">
              <div className="flex items-center gap-2.5">
                <Bol toon={toon} />
                <span className="text-sm font-medium flex-1 min-w-0 truncate">{m.adres}</span>
                {m.gevoelig && <span className="text-[11px] text-gray-500 inline-flex items-center gap-1" title="Enkel mails die op een factuur lijken worden geopend."><ShieldCheck className="h-3.5 w-3.5" />Gevoelig</span>}
              </div>
              <p className={`text-xs pl-[18px] ${m.fout ? 'text-red-700' : 'text-gray-500'}`}>
                {!m.gekoppeld ? <>Nog niet gekoppeld{m.koppelen ? <>: zet {m.koppelen} in Vercel</> : null}</>
                  : m.fout ? m.fout
                  : m.laatst_gelezen_op ? <>Gelezen {kloktijd(m.laatst_gelezen_op)}{mappen.length ? <> · Inbox en {mappen.length === 1 ? '1 map' : `${mappen.length} mappen`}</> : null}</>
                  : 'Wordt binnen 10 minuten voor het eerst gelezen'}
              </p>
              {m.gekoppeld && mappen.length > 0 && (
                <div className="pl-[18px]">
                  <button type="button" onClick={() => setOpen(open === m.adres ? null : m.adres)} className="text-xs text-gray-500 hover:text-gray-800 inline-flex items-center gap-1" aria-expanded={open === m.adres}>
                    <ChevronDown className={`h-3 w-3 transition-transform ${open === m.adres ? '' : '-rotate-90'}`} />Welke mappen
                  </button>
                  {open === m.adres && (
                    <p className="text-xs text-gray-500 mt-1">Inbox, {mappen.map((x) => (x.fout ? `${x.naam} (lukt niet)` : x.naam)).join(', ')}. Nooit Verzonden, Concepten of Prullenbak.</p>
                  )}
                </div>
              )}
            </li>
          )
        })}
        {data.gmails.map((g) => (
          <li key={g.adres} className="px-4 py-3 space-y-1">
            <div className="flex items-center gap-2.5">
              <Bol toon={g.fout ? 'rood' : 'groen'} />
              <span className="text-sm font-medium flex-1 min-w-0 truncate">{g.adres}</span>
              <span className="text-[11px] text-gray-500">Gmail</span>
              <button type="button" onClick={() => { void ontkoppel(g.adres) }} className="text-xs text-gray-500 hover:text-gray-800 underline underline-offset-2">Ontkoppelen</button>
            </div>
            <p className={`text-xs pl-[18px] ${g.fout ? 'text-red-700' : 'text-gray-500'}`}>
              {g.fout ? <MetLinks tekst={g.fout} /> : g.laatst_gelezen_op ? `Gelezen ${kloktijd(g.laatst_gelezen_op)}` : 'Wordt binnen 10 minuten voor het eerst gelezen'}
            </p>
          </li>
        ))}
      </ul>
      <a href={`${API}/gmail`} className="btn-secondary text-sm"><Mail className="h-4 w-4" />{data.gmails.length ? 'Nog een Gmail koppelen' : 'Gmail koppelen'}</a>
      <OvergeslagenLijst aantal={data.overgeslagen} />
    </div>
  )
}

/** De pdf's die de app las maar niet bewaarde: om na te kijken dat er geen factuur tussen zat. */
function OvergeslagenLijst({ aantal }: { aantal: number }) {
  const [open, setOpen] = useState(false)
  const [lijst, setLijst] = useState<Overgeslagen[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const openen = async () => {
    const nieuw = !open
    setOpen(nieuw)
    if (!nieuw || lijst) return
    setFout(null)
    try {
      const r = await fetch(`${API}?overgeslagen=1`, { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j) throw new Error(j?.error ?? 'Niet gelukt.')
      setLijst(j.overgeslagen as Overgeslagen[])
    } catch (e) { setFout(e instanceof Error ? e.message : 'Niet gelukt.') }
  }
  return (
    <div className="space-y-2 pt-1">
      <button type="button" onClick={() => { void openen() }} className="text-sm text-gray-700 hover:text-gray-900 inline-flex items-center gap-1.5" aria-expanded={open}>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'}`} />
        Overgeslagen pdf&apos;s <span className="tabular-nums text-gray-500">({aantal} de voorbije 30 dagen)</span>
      </button>
      {open && (
        <div className="space-y-2 text-xs text-gray-500">
          <p>Pdf&apos;s uit de mail die volgens de app geen factuur aan ons zijn. Zit er toch een factuur tussen, sleep de pdf dan op de pagina.</p>
          {fout && <p className="text-red-700">{fout}</p>}
          {!lijst && !fout && <p className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Laden…</p>}
          {lijst && lijst.length === 0 && <p>Niets overgeslagen.</p>}
          {lijst && lijst.length > 0 && (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
              {lijst.map((o) => (
                <li key={o.id} className="px-3 py-2">
                  <p className="text-gray-800 text-sm"><span className="font-medium">{o.van_naam ?? o.van_email ?? 'Onbekende afzender'}</span>{o.onderwerp ? ` · ${o.onderwerp}` : ''}</p>
                  <p>{[o.bestandsnaam || null, o.ontvangen_op ? datum(o.ontvangen_op) : null, `${o.mailbox}${o.map ? ` (${o.map})` : ''}`].filter(Boolean).join(' · ')}</p>
                  <p className="text-gray-700">{o.reden}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function Portalen({ data, onKlaar, meld }: { data: Data; onKlaar: () => void; meld: (m: Melding) => void }) {
  const [bewerk, setBewerk] = useState<Partial<Portaal> | null>(null)
  const [bezig, setBezig] = useState(false)
  const bewaar = async () => {
    if (!bewerk) return
    setBezig(true)
    try {
      await post({ actie: 'portaal', id: bewerk.id ?? null, naam: bewerk.naam ?? '', link: bewerk.link ?? '', ritme: bewerk.ritme ?? 'maand', entiteit: bewerk.entiteit ?? null })
      setBewerk(null)
      onKlaar()
    } catch (e) { meld({ tekst: e instanceof Error ? e.message : 'Niet gelukt.', fout: true }) } finally { setBezig(false) }
  }
  const verberg = async (p: Portaal) => {
    if (!(await zekerWeten(`${p.naam} niet meer opvolgen?`))) return
    try { await post({ actie: 'portaal-weg', id: p.id }); onKlaar(); meld({ tekst: `${p.naam} wordt niet meer opgevolgd.` }) } catch (e) { meld({ tekst: e instanceof Error ? e.message : 'Niet gelukt.', fout: true }) }
  }
  return (
    <div className="space-y-3">
      {data.portalen.length > 0 && (
        <ul className="rounded-xl border border-gray-200 divide-y divide-gray-100">
          {data.portalen.map((p) => (
            <li key={p.id} className="px-4 py-2.5 flex items-center gap-2 flex-wrap">
              <span className="font-medium text-sm min-w-[100px]">{p.naam}</span>
              <span className={`text-[11px] rounded-full border px-2 py-0.5 ${TOON[p.stand.toon]}`}>{p.stand.tekst}</span>
              <span className="flex-1" />
              {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="p-1.5 text-gray-500 hover:text-gray-900" aria-label={`Facturenpagina van ${p.naam}`} title="Facturenpagina"><ExternalLink className="h-4 w-4" /></a>}
              <button type="button" onClick={() => setBewerk(p)} className="p-1.5 text-gray-500 hover:text-gray-900" aria-label={`${p.naam} aanpassen`}><Pencil className="h-4 w-4" /></button>
              <button type="button" onClick={() => { void verberg(p) }} className="p-1.5 text-gray-500 hover:text-gray-900" aria-label={`${p.naam} niet meer opvolgen`}><X className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
      {bewerk ? (
        <div className="rounded-xl border border-gray-200 px-4 py-3 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-gray-600">Leverancier
            <input value={bewerk.naam ?? ''} onChange={(e) => setBewerk({ ...bewerk, naam: e.target.value })} placeholder="bv. Artlist" className="input-base mt-1" autoFocus />
          </label>
          <label className="text-xs text-gray-600">Link naar hun facturen (mag leeg)
            <input value={bewerk.link ?? ''} onChange={(e) => setBewerk({ ...bewerk, link: e.target.value })} placeholder="https://…" className="input-base mt-1" inputMode="url" />
          </label>
          <label className="text-xs text-gray-600">Hoe vaak
            <select value={bewerk.ritme ?? 'maand'} onChange={(e) => setBewerk({ ...bewerk, ritme: e.target.value as Ritme })} className="input-base mt-1">
              {RITMES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-600">Bedrijf
            <select value={bewerk.entiteit ?? ''} onChange={(e) => setBewerk({ ...bewerk, entiteit: (e.target.value || null) as Entiteit | null })} className="input-base mt-1">
              <option value="">Niet gekozen</option>
              {ENTITEITEN.map((e) => <option key={e.key} value={e.key}>{e.kort}</option>)}
            </select>
          </label>
          <div className="sm:col-span-2 flex gap-2">
            <button type="button" onClick={() => { void bewaar() }} disabled={bezig} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Bewaren</button>
            <button type="button" onClick={() => setBewerk(null)} className="btn-secondary text-sm">Annuleren</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setBewerk({ ritme: 'maand' })} className="btn-secondary text-sm"><Plus className="h-4 w-4" />Leverancier toevoegen</button>
      )}
    </div>
  )
}

function BtwRegimes({ regimes, onRegimes, meld }: { regimes: Regimes; onRegimes: (r: Regimes) => void; meld: (m: Melding) => void }) {
  const zet = async (e: Entiteit, regime: BtwRegime) => {
    try {
      const j = await post<{ regimes: Regimes }>({ actie: 'regime', entiteit: e, regime })
      onRegimes(j.regimes)
    } catch (err) { meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) }
  }
  return (
    <div className="rounded-xl border border-gray-200 divide-y divide-gray-100">
      {ENTITEITEN.map((e) => (
        <label key={e.key} className="px-4 py-3 flex items-center gap-3 flex-wrap">
          <span className="text-sm font-medium flex-1 min-w-[150px]">{e.label}</span>
          <select value={regimes[e.key]} onChange={(ev) => { void zet(e.key, ev.target.value as BtwRegime) }} className="input-base w-auto text-sm">
            {BTW_REGIMES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
      ))}
    </div>
  )
}
