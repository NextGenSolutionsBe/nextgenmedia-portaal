'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Download, Eye, FileText, Loader2, Mail, Send, CheckCircle2, XCircle } from 'lucide-react'
import { datumBe, MERK_INFO, type FactuurMerk } from '@/lib/facturen/factuur-document'
import { LEVER_LABEL, PEPPOL_WACHT_MS, isLeverStatus, nogBezig } from '@/lib/facturen/peppol'
import { alsCredit } from '@/lib/facturen/creditnota'
import { KlantAanvullenVenster } from './klant-gegevens'
import { regelsVerlegd } from '@/lib/facturen/btw-klant'
import { MailDialog } from '@/components/admin/mail-composer'
import { LaadFout } from '@/components/ui/laad-fout'
import { vliegWeg } from '@/lib/beweging'

/**
 * "Factuur maken": de verkoopfactuur als pdf in de huisstijl van NextGenMedia of
 * NextGenSolutions (altijd met de gegevens van NextGen Agency BV), en versturen
 * via Peppol (Recommand). Eerst lopen de controles; een fout blokkeert. Niets
 * hier past een factuur aan: na Peppol volgt de gewone stap Markeren als gefactureerd.
 */

type Controle = { fouten: string[]; waarschuwingen: string[]; merk: FactuurMerk | null; nummer: string; datum: string; gefactureerd: boolean; verleggen?: boolean; btw_controle?: string | null }
type Verzending = { status: 'bezig' | 'verstuurd' | 'mislukt'; levering: string | null; fout: string | null; ontvanger: string; nummer: string; verstuurd_door: string | null; verstuurd_op: string | null; created_at: string; updated_at?: string | null }
type Kopie = { status: 'bezig' | 'verstuurd' | 'mislukt'; kanaal: 'peppol' | 'pdf'; adres: string; nummer: string; fout: string | null; pogingen: number; verstuurd_door: string | null; verstuurd_op: string | null; created_at: string }
type PeppolStand = {
  gekoppeld: boolean; koppeling: { fout?: string; naam?: string; geverifieerd?: boolean } | null
  reden: string | null; ontvanger: string | null; bereikbaar: boolean | null; verzending: Verzending | null
  clearfacts?: { adres: boolean; kopie: Kopie | null }
  /** Naar dit adres gaat de bevestigingsmail na Peppol (leeg = geen mail). */
  bevestigingAan?: string | null
  bijlagen?: { mee: string[]; niet: { naam: string; reden: string }[] }
  /** Factuurmails die al vertrokken (factuur_links). */
  mails?: { nummer: string; aan: string; verstuurd_door: string | null; created_at: string }[]
}

const tijd = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })} om ${d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })}`
}

export function FactuurMaken({ itemId, klantId, nummer, kmOk = true, onVerstuurd, onGemaild, onKlantGewijzigd, klein, credit = false }: {
  itemId: string
  /** Om ontbrekende klantgegevens meteen aan te vullen. */
  klantId?: string | null
  /** Het nummer uit het veld (Te factureren) of het bewaarde nummer (Gefactureerd). */
  nummer: string
  /** Kilometervergoeding nagekeken (zelfde voorwaarde als Markeren als gefactureerd). */
  kmOk?: boolean
  /** Na een geslaagde Peppol-verzending: het item markeren als gefactureerd met dit nummer. */
  onVerstuurd?: (nummer: string) => void
  /** Na Per mail sturen: met dit nummer heeft de klant de factuur. */
  onGemaild?: (nummer: string) => void
  /** Na het aanvullen van de klant (het item toont dan de nieuwe gegevens). */
  onKlantGewijzigd?: () => void
  klein?: boolean
  /** Een creditnota: zelfde stappen, andere woorden en geen betaling. */
  credit?: boolean
}) {
  const Woord = credit ? 'Creditnota' : 'Factuur', woord = Woord.toLowerCase()
  const t = (x: string) => (credit ? alsCredit(x) : x)
  const [open, setOpen] = useState(false)
  const [controle, setControle] = useState<Controle | null>(null)
  const [peppol, setPeppol] = useState<PeppolStand | null>(null)
  const [standMislukt, setStandMislukt] = useState(false)
  const [merk, setMerk] = useState<FactuurMerk | null>(null)
  const [laden, setLaden] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [peppolFouten, setPeppolFouten] = useState<string[]>([])
  const [klantOpen, setKlantOpen] = useState(false)
  const [cfBezig, setCfBezig] = useState(false)
  const [mailOpen, setMailOpen] = useState(false)
  const [verlegBezig, setVerlegBezig] = useState(false)
  // Na het aanvullen van de klant opnieuw nakijken.
  const [ronde, setRonde] = useState(0)

  // Controles (opnieuw als het nummer verandert, even na het typen).
  useEffect(() => {
    if (!open) return
    let weg = false
    setLaden(true)
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/admin/invoices/pdf?id=${encodeURIComponent(itemId)}&nummer=${encodeURIComponent(nummer)}&controle=1`, { cache: 'no-store' })
        const j = await r.json()
        if (weg) return
        if (!r.ok) throw new Error(j.error || 'Controleren mislukt')
        setControle(j)
        setMerk((m) => m ?? j.merk ?? null)
      } catch (e) { if (!weg) toast.error(e instanceof Error ? e.message : 'Controleren mislukt') } finally { if (!weg) setLaden(false) }
    }, 350)
    return () => { weg = true; clearTimeout(t) }
  }, [open, itemId, nummer, ronde])

  const laadPeppol = async () => {
    try {
      const r = await fetch(`/api/admin/invoices/peppol?id=${encodeURIComponent(itemId)}`, { cache: 'no-store' })
      const j = await r.json()
      if (r.ok) setPeppol(j)
      setStandMislukt(!r.ok)
    } catch { setStandMislukt(true) /* zonder Peppol-stand blijft de pdf gewoon werken */ }
  }
  useEffect(() => { if (open) void laadPeppol() }, [open, itemId]) // eslint-disable-line react-hooks/exhaustive-deps

  const fouten = controle?.fouten ?? []
  const kanPdf = !!controle && fouten.length === 0 && !!merk && !laden
  const pdfUrl = (download: boolean) => `/api/admin/invoices/pdf?id=${encodeURIComponent(itemId)}&nummer=${encodeURIComponent(nummer)}&merk=${merk ?? ''}${download ? '&download=1' : ''}`
  const verzending = peppol?.verzending ?? null
  const alVerstuurd = verzending?.status === 'verstuurd'
  // Zonder duidelijk antwoord mag dezelfde factuur na drie minuten opnieuw: de knop gaat dan vanzelf weer open.
  const wachtSinds = nogBezig(verzending) ? verzending!.updated_at ?? verzending!.created_at : null
  const geenAntwoord = verzending?.status !== 'bezig' ? null
    : verzending.fout ?? (wachtSinds ? null : 'Geen antwoord van Recommand. Opnieuw proberen is veilig: dezelfde factuur vertrekt nooit twee keer.')
  const [, setKlok] = useState(0)
  useEffect(() => {
    if (!open || !wachtSinds) return
    const t = setTimeout(() => { setKlok((n) => n + 1); void laadPeppol() }, PEPPOL_WACHT_MS - (Date.now() - new Date(wachtSinds).getTime()) + 500)
    return () => clearTimeout(t)
  }, [open, wachtSinds]) // eslint-disable-line react-hooks/exhaustive-deps
  const gefactureerd = controle?.gefactureerd ?? false
  const cf = peppol?.clearfacts ?? null
  const kopie = cf?.kopie ?? null

  const verstuur = async () => {
    if (!controle || !merk) return
    const aan = peppol?.bevestigingAan
    const mailRegel = aan ? `\n\nDe klant krijgt daarna vanzelf een bevestigingsmail met de factuur op ${aan} (invoices@ in bcc).` : '\n\nEr staat geen e-mailadres bij de klant, dus er vertrekt geen bevestigingsmail.'
    const cfRegel = kopie?.status === 'verstuurd' && kopie.kanaal === 'pdf' ? `\n\nLet op: deze factuur ging al per mail naar Clearfacts. Via Peppol komt ze er nog eens in.` : ''
    if (!(await zekerWeten(t(`Factuur ${controle.nummer} via Peppol versturen naar de klant? Een verstuurde factuur haal je niet terug.${mailRegel}${cfRegel}`)))) return
    setBezig(true); setPeppolFouten([])
    try {
      const r = await fetch('/api/admin/invoices/peppol', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: itemId, nummer, merk }) })
      const j = await r.json()
      if (!r.ok) { setPeppolFouten(j.fouten ?? []); throw new Error(j.error || 'Versturen mislukt') }
      vliegWeg(document.activeElement)
      toast.success(`${Woord} ${j.nummer} via Peppol verstuurd.${j.bevestiging?.ok && j.bevestiging.aan ? ` Bevestigingsmail naar ${j.bevestiging.aan}.` : ''}`)
      if (j.bevestiging && !j.bevestiging.ok) toast.error(`De bevestigingsmail vertrok niet: ${j.bevestiging.reden} Stuur ze met Per mail sturen.`)
      await laadPeppol()
      onVerstuurd?.(j.nummer)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Versturen mislukt'); await laadPeppol() } finally { setBezig(false) }
  }

  /** Onderneming in het buitenland: alle artikelen op 0%. Bij een maand van een reeks gaat de hele reeks mee; gefactureerde maanden blijven zoals ze waren. */
  const verleg = async () => {
    setVerlegBezig(true)
    try {
      const vraag = async (url: string, body?: unknown) => {
        const r = await fetch(url, body ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || 'Btw verleggen mislukt')
        return j
      }
      const [soort, id] = itemId.split(':')
      if (soort === 'rec') await vraag(`/api/admin/invoices/recurring/${id}`, { vat_pct: 0 })
      else {
        const { regels } = await vraag(`/api/admin/invoices/${id}`)
        await vraag(`/api/admin/invoices/${id}`, { vat_pct: 0, regels: regelsVerlegd(regels), geladen_regels: regels })
      }
      toast.success('De factuur staat op 0% btw.')
      setRonde((n) => n + 1); onKlantGewijzigd?.()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Btw verleggen mislukt') } finally { setVerlegBezig(false) }
  }

  const naarClearfacts = async () => {
    if (!merk) { toast.error('Kies eerst de huisstijl.'); return }
    if (!(await zekerWeten(t('Een kopie van deze factuur (pdf) naar Clearfacts sturen? Dat gebeurt maar één keer per factuurnummer.')))) return
    setCfBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/clearfacts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: itemId, merk }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Naar Clearfacts sturen mislukt')
      toast.success(j.overgeslagen ?? 'Naar Clearfacts gestuurd.')
      await laadPeppol()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Naar Clearfacts sturen mislukt'); await laadPeppol() } finally { setCfBezig(false) }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`btn-secondary ${klein ? 'text-xs' : 'text-sm'}`}><FileText className="h-4 w-4" />{credit ? 'Versturen' : 'Factuur maken'} (pdf{onVerstuurd ? ' en Peppol' : ''})</button>
    )
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-gray-900 inline-flex items-center gap-1.5"><FileText className="h-4 w-4" />{Woord} {credit ? 'versturen' : 'maken'}</span>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-gray-500 underline">Sluiten</button>
      </div>

      <div>
        <div className="text-[11px] text-gray-500 mb-1">Huisstijl (de gegevens van NextGen Agency BV staan er altijd op)</div>
        <div className="flex flex-wrap gap-2">
          {(['nextgenmedia', 'nextgensolutions'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMerk(m)} aria-pressed={merk === m}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${merk === m ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:border-gray-500'}`}>
              {MERK_INFO[m].naam}
            </button>
          ))}
        </div>
        {!merk && controle && <p className="text-[11px] text-amber-800 mt-1">Dit item hoort bij geen bedrijf. Kies de huisstijl.</p>}
      </div>

      {laden && !controle && <div className="text-gray-400 inline-flex items-center gap-1.5"><Loader2 className="h-4 w-4 animate-spin" />Nakijken…</div>}
      {controle && (
        <div className="text-xs text-gray-600">{Woord} {controle.nummer || '(nog geen nummer)'} · {credit ? 'datum' : 'factuurdatum'} {datumBe(controle.datum)}{laden ? ' · nakijken…' : ''}</div>
      )}
      {fouten.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-900 space-y-1">
          <div className="font-medium text-xs">Zo kan de {woord} nog niet gemaakt worden:</div>
          <ul className="list-disc pl-4 text-xs space-y-0.5">{fouten.map((f) => <li key={f}>{f}</li>)}</ul>
          {controle?.verleggen && (
            <button type="button" onClick={verleg} disabled={verlegBezig} className="btn-primary text-xs mt-1">{verlegBezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Btw op 0% zetten</button>
          )}
          {klantId && fouten.some((f) => /klant|adres|btw-nummer|land van/i.test(f)) && (
            <button type="button" onClick={() => setKlantOpen(true)} className="btn-secondary text-xs mt-1">Klantgegevens aanvullen</button>
          )}
        </div>
      )}
      {(controle?.waarschuwingen.length ?? 0) > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
          <ul className="space-y-0.5 text-xs">{controle!.waarschuwingen.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />{w}</li>)}</ul>
        </div>
      )}

      {controle?.btw_controle && <p className="text-xs text-green-800 inline-flex items-start gap-1"><CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />{controle.btw_controle}</p>}

      {klantOpen && klantId && (
        <KlantAanvullenVenster klantId={klantId} onSluit={() => setKlantOpen(false)}
          onKlaar={() => { setKlantOpen(false); setRonde((n) => n + 1); void laadPeppol(); onKlantGewijzigd?.() }} />
      )}

      <div className="flex flex-wrap gap-2">
        <a href={kanPdf ? pdfUrl(false) : undefined} target="_blank" rel="noreferrer" aria-disabled={!kanPdf}
          className={`btn-secondary text-sm ${kanPdf ? '' : 'pointer-events-none opacity-50'}`}><Eye className="h-4 w-4" />Bekijken</a>
        <a href={kanPdf ? pdfUrl(true) : undefined} aria-disabled={!kanPdf}
          className={`btn-secondary text-sm ${kanPdf ? '' : 'pointer-events-none opacity-50'}`}><Download className="h-4 w-4" />Downloaden</a>
      </div>

      {/* Peppol */}
      <div className="border-t border-gray-100 pt-3 space-y-1.5">
        <div className="text-[11px] text-gray-500">Peppol (Recommand)</div>
        {standMislukt ? <LaadFout klein opnieuw={laadPeppol} tekst={t("Of deze factuur al via Peppol, per mail of naar Clearfacts vertrok, kon even niet nagekeken worden.")} />
          : !peppol && <div className="text-xs text-gray-400 inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Nakijken…</div>}
        {verzending && (
          <div className={`text-xs rounded-lg p-2 ${verzending.status === 'verstuurd' ? 'bg-green-50 text-green-900' : verzending.status === 'mislukt' ? 'bg-red-50 text-red-900' : geenAntwoord ? 'bg-amber-50 text-amber-900' : 'bg-gray-50 text-gray-700'}`}>
            {verzending.status === 'verstuurd' && <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />{Woord} {verzending.nummer} verstuurd via Peppol op {tijd(verzending.verstuurd_op)}{verzending.verstuurd_door ? ` door ${verzending.verstuurd_door.split('@')[0]}` : ''} · {isLeverStatus(verzending.levering) ? LEVER_LABEL[verzending.levering] : 'onderweg'}</span>}
            {verzending.status === 'bezig' && <span className="whitespace-pre-line">{geenAntwoord ? `${Woord} ${verzending.nummer} (${tijd(verzending.updated_at ?? verzending.created_at)}): ${t(geenAntwoord)}` : 'Wordt verstuurd…'}</span>}
            {verzending.status === 'mislukt' && <span className="inline-flex items-start gap-1 whitespace-pre-line"><XCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />Vorige poging mislukt ({tijd(verzending.created_at)}): {verzending.fout}</span>}
          </div>
        )}
        {peppol && !peppol.gekoppeld && <p className="text-xs text-gray-600">Nog niet gekoppeld: de API-sleutel van Recommand staat nog niet in Vercel.</p>}
        {peppol?.koppeling?.fout && <p className="text-xs text-red-700">{peppol.koppeling.fout}</p>}
        {peppol?.gekoppeld && peppol.koppeling && !peppol.koppeling.fout && peppol.koppeling.geverifieerd === false && <p className="text-xs text-amber-800">NextGen Agency is in Recommand nog niet geverifieerd.</p>}
        {peppol?.reden && <p className="text-xs text-gray-600">{t(peppol.reden)}</p>}
        {peppol?.gekoppeld && !peppol.reden && peppol.ontvanger && (
          <p className="text-xs text-gray-600">Klant op Peppol: {peppol.ontvanger} · {peppol.bereikbaar === true ? 'gevonden' : peppol.bereikbaar === false ? 'niet gevonden op Peppol, stuur de pdf' : 'niet kunnen nakijken'}</p>
        )}
        {peppol?.gekoppeld && !peppol.reden && !alVerstuurd && (peppol.bijlagen?.mee.length ?? 0) > 0 && <p className="text-xs text-gray-600">Gaat mee als bijlage: {peppol.bijlagen!.mee.join(', ')}</p>}
        {peppol?.gekoppeld && !peppol.reden && !alVerstuurd && (peppol.bijlagen?.niet.length ?? 0) > 0 && (
          <ul className="text-xs text-amber-800 space-y-0.5">{peppol.bijlagen!.niet.map((b) => <li key={b.naam} className="flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />{b.naam} gaat niet mee: {b.reden}</li>)}</ul>
        )}
        {peppolFouten.length > 0 && <ul className="list-disc pl-4 text-xs text-red-800 space-y-0.5">{peppolFouten.map((f) => <li key={f}>{f}</li>)}</ul>}
        {onVerstuurd && !gefactureerd && !alVerstuurd && peppol?.gekoppeld && !peppol.reden && (
          <>
            {!kmOk && <p className="text-[11px] text-amber-800">Vink eerst de kilometervergoeding aan en vul de interne kost in.</p>}
            <button type="button" onClick={verstuur}
              disabled={bezig || !kanPdf || !kmOk || peppol.bereikbaar === false || !!peppol.koppeling?.fout || peppol.koppeling?.geverifieerd === false || !!wachtSinds}
              className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Versturen via Peppol</button>
          </>
        )}
        {onVerstuurd && alVerstuurd && !gefactureerd && controle && (
          <button type="button" onClick={() => onVerstuurd(verzending!.nummer)} className="btn-secondary text-xs">Markeren als gefactureerd met nummer {verzending!.nummer}</button>
        )}
        {(!peppol?.gekoppeld || peppol?.reden) && onVerstuurd && !gefactureerd && <button type="button" disabled className="btn-secondary text-sm opacity-50"><Send className="h-4 w-4" />Versturen via Peppol</button>}
      </div>

      {/* Per mail: kant-en-klare mail in de huisstijl, met pdf (en xml na Peppol), QR-code en de voorwaarden, invoices@ in bcc.
          Met de hand via de knop; na Peppol vertrekt ze vanzelf als bevestiging. Zonder Peppol gaat de pdf ook naar Clearfacts. */}
      <div className="border-t border-gray-100 pt-3 space-y-1.5">
        <div className="text-[11px] text-gray-500">Per mail</div>
        {(peppol?.mails ?? []).map((m) => (
          <p key={m.created_at} className="text-xs text-green-800 inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />{Woord} {m.nummer} gemaild naar {m.aan} op {tijd(m.created_at)}{m.verstuurd_door ? ` door ${m.verstuurd_door.split('@')[0]}` : ''}</p>
        ))}
        {!kmOk && !gefactureerd && <p className="text-[11px] text-amber-800">Vink eerst de kilometervergoeding aan en vul de interne kost in.</p>}
        {!!peppol && !peppol.reden && !alVerstuurd && !gefactureerd && peppol.bereikbaar !== false && <p className="text-[11px] text-amber-800">Dit is een Belgische onderneming: een {woord} via Peppol is verplicht. Enkel een mail volstaat niet.</p>}
        <button type="button" onClick={() => setMailOpen(true)} disabled={!kanPdf || !controle?.nummer || (!kmOk && !gefactureerd)} className="btn-secondary text-sm">
          <Mail className="h-4 w-4" />{(peppol?.mails?.length ?? 0) > 0 ? 'Nog eens per mail sturen' : 'Per mail sturen'}
        </button>
        {onVerstuurd && !gefactureerd && !alVerstuurd && peppol?.mails?.[0] && (
          <button type="button" onClick={() => onVerstuurd(peppol.mails![0].nummer)} className="btn-secondary text-xs">Markeren als gefactureerd met nummer {peppol.mails[0].nummer}</button>
        )}
      </div>
      {mailOpen && merk && controle && (
        <MailDialog context={{ type: 'factuur', itemId, nummer: controle.nummer, merk }}
          uitleg={`Met de pdf (en de xml als de ${woord} via Peppol ging)${credit ? '' : ', de QR-code om te betalen'} en een linkje naar de algemene voorwaarden. invoices@ krijgt een kopie (bcc).${alVerstuurd || gefactureerd || !cf?.adres ? '' : ' Niet via Peppol, dus de pdf gaat ook naar Clearfacts.'}`}
          onClose={() => setMailOpen(false)}
          onSent={(r) => {
            setMailOpen(false); onGemaild?.(controle.nummer); void laadPeppol()
            if (r.clearfacts_mislukt) toast.error('De mail is verstuurd, maar de kopie naar Clearfacts niet. Gebruik Naar Clearfacts sturen zodra de factuur gefactureerd is.')
          }} />
      )}

      {/* Clearfacts: via Peppol komt de factuur er vanzelf; per mail (zonder Peppol) stuurt de app de pdf. */}
      {cf && (
        <div className="border-t border-gray-100 pt-3 space-y-1.5">
          <div className="text-[11px] text-gray-500">Clearfacts (boekhouding)</div>
          {!cf.adres && <p className="text-xs text-gray-600">Geen verkoopadres van Clearfacts ingesteld (Instellingen → Facturatie).</p>}
          {kopie?.status === 'verstuurd' && <p className="text-xs text-green-800 inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />{Woord} {kopie.nummer} naar Clearfacts gestuurd op {tijd(kopie.verstuurd_op)}{kopie.kanaal === 'peppol' ? ' (na Peppol)' : ''}</p>}
          {kopie?.status === 'bezig' && <p className="text-xs text-gray-600">Wordt naar Clearfacts gestuurd…</p>}
          {kopie?.status === 'mislukt' && <p className="text-xs text-red-800 inline-flex items-start gap-1"><XCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />Naar Clearfacts mislukt ({kopie.fout}).{kopie.pogingen < 5 ? ' De app probeert het elk uur opnieuw.' : ''}</p>}
          {!kopie && cf.adres && (alVerstuurd
            ? <p className="text-xs text-gray-600">Via Peppol verstuurd: de {woord} staat daardoor al in Clearfacts.</p>
            : !gefactureerd && <p className="text-xs text-gray-600">Via Peppol komt de {woord} vanzelf in Clearfacts. Per mail verstuurd (zonder Peppol), dan stuurt de app de pdf naar Clearfacts.</p>)}
          {cf.adres && gefactureerd && kopie?.status !== 'verstuurd' && kopie?.status !== 'bezig' && !alVerstuurd && (
            <button type="button" onClick={naarClearfacts} disabled={cfBezig || !kanPdf} className="btn-secondary text-xs">{cfBezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Naar Clearfacts sturen</button>
          )}
        </div>
      )}
    </div>
  )
}
