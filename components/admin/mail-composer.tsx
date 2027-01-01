'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Mail, X, Loader2, Send, CheckCircle2, AlertTriangle } from 'lucide-react'
import { renderTemplate, type MailVars } from '@/lib/email-render'
import { DEFAULT_TEMPLATES } from '@/lib/email-templates-defaults'
import { MERK_STIJL, MAIL_MERKEN, merkStijl, zetMerkGegevens, wisselMerkInTekst, isMailMerk, type MailMerk, type MerkGegevens } from '@/lib/merk-mail'
import { NGM } from '@/lib/ngm-merk'
import { NGS } from '@/lib/ngs-merk'
import { zonderLosseLink } from '@/lib/email-html'
import { offerteMail } from '@/lib/offertes'
import { welkomstMail } from '@/lib/klant-account'
import { mailVoorstel } from '@/lib/algemene-contracten/model'
import { aanhefVoor, adresSleutel, alleGebruikers, extraAdressen, metAanhef, standaardKeuze, type Ontvanger } from '@/lib/opleveringen-ontvangers'
import { standaardShootKeuze } from '@/lib/shoots/model'
import { naControle } from '@/components/admin/ter-controle'
import { createClient } from '@/lib/supabase/client'
import { handtekeningVoor, handtekeningHtml, splitsAfsluiter, type Handtekening } from '@/lib/mail-handtekening'
import { vliegWeg } from '@/lib/beweging'

// Eén gedeelde mailcomponent voor ALLE handmatige mails (klant/contract/taak/
// toegang/algemeen). Altijd preview + handmatige bevestiging; nooit automatisch.
// Server-side logging blijft via de bestaande E-mail Center-routes.

type Template = { id: string; name: string; subject: string; body: string; kind: string | null; cta_text: string | null; cta_link: string | null }

export type MailContext =
  | { type: 'client'; clientId: string; kind?: string; contractId?: string; shootId?: string; taskId?: string; deadlineId?: string }
  // herinnering: opent met de herinneringsmail i.p.v. de eerste contractmail.
  | { type: 'contract'; contractId: string; contractTitle: string; signLink: string; defaultEmail?: string | null; signerName?: string | null; clientName?: string | null; expiresAt?: string | null; herinnering?: boolean; merk?: MailMerk | null }
  | { type: 'access'; clientId: string; clientName: string; toEmail: string; tempPassword?: string }
  | { type: 'klantaccount'; clientId: string; clientName: string }
  | { type: 'generic'; toEmail?: string }
  // Formulierlink (Formulieren → Delen): onderwerp/tekst/knop voorgevuld, ontvanger aanpasbaar.
  | { type: 'formulier'; link: string; formulierTitel: string; clientId?: string | null; clientName?: string | null; verlooptOp?: string | null }
  // Meeting Inplanner: mail aan de deelnemers, altijd vanuit info@nextgenmedia.be.
  | { type: 'meeting'; meetingId: string }
  // Oplevering (video, ontwerp, foto's, documenten): de klant laten weten dat er een versie klaarstaat (link naar de klantapp).
  | { type: 'oplevering'; titel: string; versieLabel: string; link: string; clientId: string; clientName?: string | null; verlooptOp?: string | null; soort?: string | null }
  // Offerte: de knop in de mail opent altijd de publieke offertepagina (accepteren met één knop).
  | { type: 'offerte'; offerteId: string; titel: string; link: string; klant?: string | null; contact?: string | null; email?: string | null; geldigTot?: string | null; merk?: MailMerk | null }
  // Algemeen contract (huur, verzekering, NDA …): de knop opent een persoonlijke link (bekijken, downloaden, eventueel tekenen); de PDF als bijlage.
  | { type: 'algemeen_contract'; contractId: string; titel: string; email?: string | null; tegenpartij?: string | null; partijNodig: boolean; partijGetekend: boolean; onsGetekend: boolean }
  // Shoot planner: het shootplan naar iedereen die erbij is. Eén mail per persoon, elk met een eigen link; de pdf als bijlage.
  | { type: 'shoot'; shootId: string }
  // Projectkaart: opvolgmail met voorstellen (herinnering contract, offerte, na de meeting, even polsen, samen zitten, eigen mail).
  | { type: 'project'; opdrachtId: string; voorkeur?: string | null }
  // NextGenSolutions, levering per workflow: de video van de oplevering naar de klant. Daarna staat "video bij de klant" op de workflow.
  | { type: 'ngs_workflow'; workflowId: string }
  // Sparrapport (Meeting Inplanner): de link naar het rapport in de klantapp. Pas na echt versturen ziet de klant het.
  | { type: 'sparrapport'; rapportId: string }
  // NextGenSolutions: het auditrapport naar de klant. De knop opent een persoonlijke link (kiezen en tekenen), aangemaakt bij het versturen.
  | { type: 'ngs_rapport'; dealId: string }
  // Bellijst (16 dec 2026): een kant-en-klare mail na een gesprek, vanaf het eigen adres. Knop 1 opent een
  // persoonlijke link om een afspraak aan te vragen (aangemaakt bij het versturen), knop 2 de website.
  | { type: 'bellijst'; leadId: string; merk?: 'nextgenmedia' | 'nextgensolutions' | null; soort?: 'terugbellen' | 'afspraak' | 'voorstellen' }
  // Factuur (21 dec 2026): kant-en-klare mail in de huisstijl van de factuur, met de pdf (en xml van Peppol),
  // de knop "Bekijk factuur" (persoonlijke link, aangemaakt bij het versturen), de QR-code en de voorwaarden.
  | { type: 'factuur'; itemId: string; nummer: string; merk: 'nextgenmedia' | 'nextgensolutions' }

/**
 * Resultaat van een gelukte verzending (of van een eerder gelukte, bij dezelfde verzendpoging).
 * `clearfacts_mislukt`: de factuur vertrok, maar haar kopie voor Clearfacts kon niet klaargezet worden.
 */
export type MailVerstuurd = { id: string | null; verstuurd_op: string | null; al_verstuurd?: boolean; clearfacts_mislukt?: boolean }

export function MailComposer({ context, label = 'Verstuur mail', className = 'btn-secondary text-sm', onSent, waarschuwBijSluiten, uitleg }: { context: MailContext; label?: string; className?: string; onSent?: (r: MailVerstuurd) => void; waarschuwBijSluiten?: string; uitleg?: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}><Mail className="h-4 w-4" />{label}</button>
      {open && <MailDialog context={context} onClose={() => setOpen(false)} onSent={onSent} waarschuwBijSluiten={waarschuwBijSluiten} uitleg={uitleg} />}
    </>
  )
}

/** Ingebouwde template van een soort, als er (nog) geen eigen versie in E-mail Center staat. */
const ingebouwd = (kind?: string): Template | null => {
  const d = kind ? DEFAULT_TEMPLATES.find((t) => t.kind === kind) : undefined
  return d ? { id: `standaard:${d.kind}`, name: `${d.name} (standaard)`, subject: d.subject, body: d.body, kind: d.kind, cta_text: d.cta_text, cta_link: d.cta_link } : null
}

/** Dezelfde dialoog, rechtstreeks te openen vanuit een andere flow (bv. "Goedkeuring aanvragen"). */
export function MailDialog({ context, onClose, onSent, waarschuwBijSluiten, uitleg }: {
  context: MailContext; onClose: () => void; onSent?: (r: MailVerstuurd) => void
  /**
   * Sluiten zonder te versturen geeft eerst deze waarschuwing (9 dec 2026, op vraag:
   * "vergeet zeker geen mail te sturen"). Leeg = gewoon sluiten zoals altijd.
   */
  waarschuwBijSluiten?: string
  /** Een korte regel bovenaan, bv. dat de uitnodiging al vertrok. */
  uitleg?: ReactNode
}) {
  const [vraagSluiten, setVraagSluiten] = useState(false)
  const [loadingCtx, setLoadingCtx] = useState(true)
  const [toEmail, setToEmail] = useState('')
  const [templates, setTemplates] = useState<Template[]>([])
  const [templateId, setTemplateId] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [ctaText, setCtaText] = useState('')
  const [ctaLink, setCtaLink] = useState('')
  const [cc, setCc] = useState('')
  const [kopieNaarMij, setKopieNaarMij] = useState(false)
  const [sending, setSending] = useState(false)
  const verstuurKnop = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [vars, setVars] = useState<MailVars>({})
  const [eerder, setEerder] = useState<{ verstuurd_op: string; deadline: string | null } | null>(null)
  // Meeting: van welk adres de mail vertrekt, of waarom dat nu niet kan. Kopie in de info@-mailbox.
  const [afzender, setAfzender] = useState<{ ok: boolean; van: string; fout?: string } | null>(null)
  const [kopieInfo, setKopieInfo] = useState(true)
  // Algemeen contract: de huidige PDF (met de handtekeningen) als bijlage meesturen.
  const [bijlage, setBijlage] = useState(true)
  // Huisstijl van de mail: NextGenMedia (woud en zonnegeel) of NextGenSolutions (blauw). Bij elke mail te kiezen (9 dec 2026).
  const [merk, setMerk] = useState<MailMerk>('nextgenmedia')
  // Projectkaart: klant, contract (voor de herinnering via de contractroute) en het beste adres per soort voorstel.
  const [project, setProject] = useState<{ client_id: string | null; contract_id: string | null; adressen: { contract: string | null; offerte: string | null; klant: string | null } } | null>(null)
  const adresVoor = (kind: string | null | undefined, pr = project): string => {
    if (!pr) return ''
    const a = pr.adressen
    return (kind === 'contract' ? a.contract : kind === 'offerte' ? a.offerte : null) || a.klant || a.contract || a.offerte || ''
  }
  // Bellijst: adresvoorstellen (info@ → wim@), afzender, agenda voor de afspraken, eerdere mail en de tweede knop (website).
  type BelCtx = {
    adresVoorstellen: { email: string; uitleg: string }[]; websites: Record<MailMerk, string>; van: string
    agenda: Partial<Record<'nextgenmedia' | 'nextgensolutions', { naam: string; eigen: boolean } | null>>
    eerder: { op: string; door: string | null; onderwerp: string | null; aan: string } | null
    vandaag: number; max: number; knop: string; knop2: string; vast?: boolean
  }
  const [bel, setBel] = useState<BelCtx | null>(null)
  const [knop2, setKnop2] = useState('')
  const isBel = context.type === 'bellijst'
  // Factuur: het blok met bedrag en vervaldatum en het betaalblok (QR, IBAN, voorwaarden), opgemaakt door de server.
  const [factuurBlok, setFactuurBlok] = useState<{ blok: string; naKnop: string } | null>(null)
  // Zonder agenda voor afspraken (null) valt de knop Afspraak aanvragen weg, zoals op de server. Was de agenda even niet te
  // lezen, dan weten we het niet: de server leest ze opnieuw bij het versturen, dus het voorbeeld toont de knop.
  const belAgenda = !!bel && bel.agenda[merk] !== null
  // Contactadres, website en voettekst uit Instellingen → Bedrijven, zodat het voorbeeld de voet toont zoals ze vertrekt.
  const [, setGegevens] = useState(0)
  useEffect(() => {
    let weg = false
    fetch('/api/admin/bedrijven', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j: { catalogus?: { bedrijven?: ({ slug: string } & MerkGegevens & { email?: string | null })[] } } | null) => {
      if (weg || !j?.catalogus?.bedrijven) return
      const g: Partial<Record<MailMerk, MerkGegevens>> = {}
      for (const b of j.catalogus.bedrijven) if ((MAIL_MERKEN as string[]).includes(b.slug)) g[b.slug as MailMerk] = { adres: b.email, website: b.website, voettekst: b.voettekst }
      zetMerkGegevens(g); setGegevens((x) => x + 1)
    }).catch(() => null)
    return () => { weg = true }
  }, [])
  const stijl = merkStijl(merk)
  // Wie de mail verstuurt: met een eigen handtekening (nu Bram) toont het voorbeeld ze in de gekozen huisstijl, zoals de server ze toevoegt.
  const [ikEmail, setIkEmail] = useState<string | null>(null)
  useEffect(() => {
    let weg = false
    createClient().auth.getUser().then(({ data }) => { if (!weg) setIkEmail(data.user?.email ?? null) }).catch(() => null)
    return () => { weg = true }
  }, [])
  const handtekening = handtekeningVoor(ikEmail, merk)
  // Wisselen van merk past ook de merknaam, het algemene adres en de website in onderwerp, tekst en knop aan
  // ("Met vriendelijke groet, Bram, NextGenSolutions"); persoonlijke adressen blijven staan.
  const kiesMerk = (m: MailMerk) => {
    if (m === merk) return
    if (isBel) {
      const nu = templates.find((t) => t.id === templateId)
      const ander = nu ? templates.find((t) => t.kind === `${m}:${nu.kind?.split(':')[1]}`) : null
      if (nu && ander && body === nu.body && subject === nu.subject) { applyTemplate(ander, {}); setMerk(m); return }
    }
    const w = (x: string) => wisselMerkInTekst(x, merk, m)
    setSubject(w); setBody(w); setCtaText(w); setMerk(m)
  }
  // Oplevering: alle accounts van de klant om uit te kiezen ("Alle gebruikers"), plus vrije adressen. Eén mail per persoon.
  const [ontvangers, setOntvangers] = useState<Ontvanger[] | null>(null)
  const [gekozen, setGekozen] = useState<string[]>([])
  const [extra, setExtra] = useState('')
  const [verstuurdAan, setVerstuurdAan] = useState<string[]>([])
  const opl = context.type === 'oplevering'
  // Shoot: dezelfde keuze van ontvangers als bij een oplevering (iedereen bij "Wie is erbij").
  const isShoot = context.type === 'shoot'
  const meer = opl || isShoot
  const [shootKlant, setShootKlant] = useState<string | null>(null)
  const [shootNog, setShootNog] = useState<string[]>([])
  const [wfKlant, setWfKlant] = useState<string | null>(null)
  const [sparKlant, setSparKlant] = useState<string | null>(null)
  const extraLijst = extraAdressen(extra)
  const aanLijst: { email: string; naam: string | null; soort: Ontvanger['soort'] | 'extra' }[] = meer
    ? [
        ...(ontvangers ?? []).filter((o) => gekozen.includes(o.email)),
        ...extraLijst.geldig.filter((e) => !gekozen.some((g) => g.toLowerCase() === e.toLowerCase())).map((email) => ({ email, naam: null, soort: 'extra' as const })),
      ]
    : []
  const wissel = (email: string) => setGekozen((l) => (l.includes(email) ? l.filter((x) => x !== email) : [...l, email]))
  // Eén sleutel per verzendpoging: een dubbelklik of herhaald verzoek verstuurt nooit twee keer.
  const [sleutel] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`))

  // Ontvanger kan voor contract/access/generic vrij ingevuld worden; voor 'client'
  // komt die uit de context-API.
  const recipientEditable = context.type !== 'client'

  useEffect(() => {
    (async () => {
      try {
        // Een meetingmail vertrekt uit de meeting zelf, niet uit een template.
        const tpl = context.type === 'meeting' || context.type === 'offerte' || context.type === 'algemeen_contract' || context.type === 'shoot' || context.type === 'project' || context.type === 'ngs_workflow' || context.type === 'sparrapport' || context.type === 'ngs_rapport' || context.type === 'bellijst' || context.type === 'factuur' ? { templates: [] } : await (await fetch('/api/admin/email/templates')).json()
        const eigen = (tpl.templates ?? []) as Template[]
        // De ingebouwde template van deze soort tonen zolang er geen eigen versie van bestaat.
        const extra = context.type === 'client' && !eigen.some((t) => t.kind === context.kind) ? ingebouwd(context.kind) : null
        // Bij een contract staat de herinneringsmail altijd in de lijst.
        const herinnering = context.type === 'contract' && !eigen.some((t) => t.kind === 'contract_herinnering') ? ingebouwd('contract_herinnering') : null
        const list = [extra, ...eigen, herinnering].filter((t): t is Template => !!t)
        setTemplates(list)

        if (context.type === 'client') {
          const qs = new URLSearchParams({ client_id: context.clientId })
          if (context.kind) qs.set('kind', context.kind)
          if (context.contractId) qs.set('contract_id', context.contractId)
          if (context.shootId) qs.set('shoot_id', context.shootId)
          if (context.taskId) qs.set('task_id', context.taskId)
          if (context.deadlineId) qs.set('deadline_id', context.deadlineId)
          const ctxRes = await fetch(`/api/admin/email/context?${qs.toString()}`)
          const ctx = await ctxRes.json()
          if (!ctxRes.ok) throw new Error(ctx.error || 'Laden mislukt')
          const vars: MailVars = ctx.vars ?? {}
          setVars(vars)
          setToEmail(ctx.toEmail ?? '')
          if (ctx.deadline?.mail_verstuurd_op) setEerder({ verstuurd_op: ctx.deadline.mail_verstuurd_op, deadline: ctx.deadline.mail_deadline ?? null })
          // Een soort zonder template kiest niet langer zomaar de eerste template uit de lijst.
          const suggested = list.find((t) => t.kind === context.kind) ?? (context.kind ? null : list[0])
          if (suggested) applyTemplate(suggested, vars)
        } else if (context.type === 'contract') {
          setToEmail(context.defaultEmail ?? '')
          // Huisstijl volgt het bedrijf van het contract (verbeterplan C22); wisselen blijft kunnen.
          if (context.merk) setMerk(context.merk)
          const vervaldatum = context.expiresAt ? new Date(context.expiresAt + 'T00:00:00').toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
          const vars: MailVars = { klantnaam: context.signerName || context.clientName || 'klant', bedrijfsnaam: context.clientName || '', contractnaam: context.contractTitle, contract_link: context.signLink, datum: vervaldatum }
          setVars(vars)
          const suggested = list.find((t) => t.kind === (context.herinnering ? 'contract_herinnering' : 'contract'))
          if (suggested) applyTemplate(suggested, vars)
          else {
            setSubject(`Contract ter ondertekening — ${context.contractTitle}`)
            setBody(defaultContractBody(context, vervaldatum)); setCtaText(CONTRACT_KNOP); setCtaLink(context.signLink)
          }
        } else if (context.type === 'klantaccount') {
          // Welkomstmail: de knop wordt bij het versturen een persoonlijke link (7 dagen) om zelf een wachtwoord te kiezen.
          const r = await fetch(`/api/admin/clients/${context.clientId}/account`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          const m = welkomstMail({ klant: j.klant ?? context.clientName, contact: j.contact ?? null, email: j.email ?? '' })
          setToEmail(j.email ?? '')
          setSubject(m.onderwerp); setBody(m.tekst); setCtaText(m.knop); setCtaLink(`${window.location.origin}/welkom/(persoonlijke link, aangemaakt bij het versturen)`)
        } else if (context.type === 'access') {
          setToEmail(context.toEmail)
          setSubject('Toegang tot NextGenMedia portaal')
          setBody(`Beste,\n\nJe hebt toegang gekregen tot het NextGenMedia klantenportaal van ${context.clientName}.\n\nLogin: ${context.toEmail}${context.tempPassword ? `\nTijdelijk wachtwoord: ${context.tempPassword}` : ''}\n\nLog in via de knop hieronder en wijzig daarna je wachtwoord.\n\nMet vriendelijke groet,\nNextGenMedia`)
          setCtaText('Inloggen'); setCtaLink(`${window.location.origin}/login`)
        } else if (context.type === 'formulier') {
          // E-mailadres van de klant voorstellen (best effort); blijft aanpasbaar.
          if (context.clientId) {
            try {
              const ctxRes = await fetch(`/api/admin/email/context?${new URLSearchParams({ client_id: context.clientId }).toString()}`)
              const ctx = await ctxRes.json()
              if (ctxRes.ok) setToEmail(ctx.toEmail ?? '')
            } catch { /* ontvanger dan zelf invullen */ }
          }
          const tot = context.verlooptOp ? new Date(context.verlooptOp).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' }) : ''
          setSubject(context.formulierTitel)
          setBody(`Beste${context.clientName ? ` ${context.clientName}` : ''},\n\nMag ik je vragen om het formulier "${context.formulierTitel}" in te vullen? Zo hebben we alle informatie om voor jou aan de slag te gaan.\n\nKlik op de knop hieronder om het formulier te openen.${tot ? `\n\nDe link is geldig tot ${tot}.` : ''}\n\nMet vriendelijke groet,\nNextGenMedia`)
          setCtaText('Formulier invullen'); setCtaLink(context.link)
        } else if (context.type === 'oplevering') {
          // Alle accounts van de klant; lukt dat niet, dan het algemene adres van de klant als vrij adres (zoals vroeger).
          try {
            const r = await fetch(`/api/admin/opleveringen/ontvangers?${new URLSearchParams({ client_id: context.clientId }).toString()}`, { cache: 'no-store' })
            const j = await r.json()
            if (!r.ok) throw new Error(j.error)
            const lijst = (j.ontvangers ?? []) as Ontvanger[]
            setOntvangers(lijst); setGekozen(standaardKeuze(lijst))
          } catch {
            setOntvangers([])
            try {
              const ctxRes = await fetch(`/api/admin/email/context?${new URLSearchParams({ client_id: context.clientId }).toString()}`)
              const ctx = await ctxRes.json()
              if (ctxRes.ok) setExtra(ctx.toEmail ?? '')
            } catch { /* ontvanger dan zelf invullen */ }
          }
          const tot = context.verlooptOp ? new Date(context.verlooptOp).toLocaleString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }) : ''
          setSubject(`${context.versieLabel}: ${context.titel}`)
          setBody(`Beste [voornaam],\n\n${context.versieLabel === 'Finale versie' ? 'De finale versie' : `De ${context.versieLabel.toLowerCase()}`} van "${context.titel}" staat klaar in de klantapp. Je kan ${context.soort && context.soort !== 'video' ? 'de bestanden' : 'de video'} daar bekijken, in volle kwaliteit downloaden${context.versieLabel === 'Finale versie' ? '' : ' en je feedback geven'}.${tot ? `\n\nDe bestanden blijven beschikbaar tot ${tot}. Download ze dus tijdig.` : ''}\n\nMet vriendelijke groet,\nNextGenMedia`)
          setCtaText(context.soort && context.soort !== 'video' ? 'Bekijk de oplevering' : 'Bekijk de video'); setCtaLink(context.link)
        } else if (context.type === 'shoot') {
          const r = await fetch(`/api/admin/shoots/${context.shootId}/mail`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          const lijst = (j.ontvangers ?? []) as Ontvanger[]
          setOntvangers(lijst); setGekozen(standaardShootKeuze(lijst))
          setShootKlant(j.klant ?? null); setShootNog(j.nog ?? [])
          setSubject(j.voorstel.onderwerp); setBody(j.voorstel.tekst); setCtaText(j.voorstel.knop)
          setCtaLink(`${window.location.origin}/shoot/(persoonlijke link per ontvanger)`)
        } else if (context.type === 'algemeen_contract') {
          const m = mailVoorstel({ titel: context.titel, tegenpartij: context.tegenpartij ?? null, partij_nodig: context.partijNodig, partij_getekend_op: context.partijGetekend ? 'ja' : null, ons_getekend_op: context.onsGetekend ? 'ja' : null })
          setToEmail(context.email ?? '')
          setSubject(m.onderwerp); setBody(m.tekst); setCtaText(m.knop); setCtaLink(`${window.location.origin}/document/(persoonlijke link, aangemaakt bij het versturen)`)
        } else if (context.type === 'offerte') {
          const m = offerteMail({ contact: context.contact ?? null, klant: context.klant ?? null, titel: context.titel, geldigTot: context.geldigTot ?? null, merk: context.merk ?? 'nextgenmedia' })
          setToEmail(context.email ?? '')
          setSubject(m.onderwerp); setBody(m.tekst); setCtaText(m.knop); setCtaLink(context.link)
          if (context.merk) setMerk(context.merk)
        } else if (context.type === 'ngs_workflow') {
          const r = await fetch(`/api/admin/nextgensolutions/levering?videomail=${context.workflowId}`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          setToEmail(j.aan ?? ''); setSubject(j.onderwerp); setBody(j.tekst); setCtaText(j.knop); setCtaLink(j.link)
          setWfKlant(j.client_id ?? null); setMerk('nextgensolutions')
        } else if (context.type === 'sparrapport') {
          const r = await fetch(`/api/admin/meetings/sparrapport?mail=${context.rapportId}`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          setToEmail(j.aan ?? ''); setSubject(j.onderwerp); setBody(j.tekst); setCtaText(j.knop); setCtaLink(j.link)
          setSparKlant(j.client_id ?? null)
        } else if (context.type === 'ngs_rapport') {
          const r = await fetch(`/api/admin/nextgensolutions/deals/${context.dealId}/rapport`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          setToEmail(j.aan ?? ''); setSubject(j.onderwerp); setBody(j.tekst); setCtaText(j.knop)
          setCtaLink(`${window.location.origin}/rapport/(persoonlijke link, aangemaakt bij het versturen)`); setMerk('nextgensolutions')
        } else if (context.type === 'factuur') {
          const r = await fetch(`/api/admin/invoices/mail?id=${encodeURIComponent(context.itemId)}&nummer=${encodeURIComponent(context.nummer)}&merk=${context.merk}`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          setToEmail(j.aan ?? ''); setSubject(j.onderwerp); setBody(j.tekst); setCtaText(j.knop)
          setCtaLink(`${window.location.origin}/factuur/(persoonlijke link, aangemaakt bij het versturen)`); setMerk(context.merk)
          setFactuurBlok({ blok: j.blokHtml ?? '', naKnop: j.naKnopHtml ?? '' })
        } else if (context.type === 'bellijst') {
          const r = await fetch(`/api/admin/bellijsten?mail=${context.leadId}${context.merk ? `&merk=${context.merk}` : ''}`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          const link = `${window.location.origin}/afspraak/(persoonlijke link, aangemaakt bij het versturen)`
          const lijst: Template[] = ((j.voorstellen ?? []) as { id: string; naam: string; onderwerp: string; tekst: string }[])
            .map((v) => ({ id: `voorstel:${v.id}`, name: v.naam, subject: v.onderwerp, body: v.tekst, kind: v.id, cta_text: j.knop, cta_link: link }))
          setTemplates(lijst)
          setBel({ adresVoorstellen: j.adresVoorstellen ?? [], websites: j.websites, van: j.van, agenda: j.agenda, eerder: j.eerder ?? null, vandaag: j.vandaag ?? 0, max: j.max ?? 60, knop: j.knop, knop2: j.knop2, vast: !!j.vast })
          setKnop2(j.knop2 ?? '')
          const m: MailMerk = isMailMerk(j.merk) ? j.merk : 'nextgenmedia'
          setMerk(m)
          const kies = lijst.find((t) => t.kind === `${m}:${context.soort ?? 'terugbellen'}`) ?? lijst.find((t) => t.kind?.startsWith(`${m}:`))
          if (kies) applyTemplate(kies, {})
          setToEmail(j.aan ?? '')
        } else if (context.type === 'project') {
          const r = await fetch(`/api/admin/opdrachten/${context.opdrachtId}/mail`, { cache: 'no-store' })
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          const lijst: Template[] = ((j.voorstellen ?? []) as { id: string; naam: string; onderwerp: string; tekst: string; knop: string | null; link: string | null }[])
            .map((v) => ({ id: `voorstel:${v.id}`, name: v.naam, subject: v.onderwerp, body: v.tekst, kind: v.id, cta_text: v.knop, cta_link: v.link }))
          setTemplates(lijst)
          const pr = { client_id: j.client_id ?? null, contract_id: j.contract_id ?? null, adressen: j.adressen ?? { contract: null, offerte: null, klant: j.aan ?? null } }
          setProject(pr)
          if (j.merk === 'nextgensolutions' || j.merk === 'nextgenmedia') setMerk(j.merk)
          const kies = lijst.find((t) => t.kind === (context.voorkeur ?? j.standaard)) ?? lijst[0]
          if (kies) { applyTemplate(kies, {}); setToEmail(adresVoor(kies.kind, pr) || j.aan || '') }
        } else if (context.type === 'meeting') {
          const r = await fetch(`/api/admin/meetings/${context.meetingId}/mail`)
          const j = await r.json()
          if (!r.ok) throw new Error(j.error || 'Laden mislukt')
          setToEmail((j.voorstel.aan as string[]).join(', '))
          setSubject(j.voorstel.onderwerp); setBody(j.voorstel.tekst)
          setCtaText(j.voorstel.ctaTekst ?? ''); setCtaLink(j.voorstel.ctaLink ?? '')
          setAfzender(j.afzender)
          // Huisstijl volgt het bedrijf van de meeting; wisselen blijft kunnen.
          if (isMailMerk(j.merk)) setMerk(j.merk)
        } else {
          setToEmail(context.toEmail ?? '')
        }
      } catch (e) { setError(e instanceof Error && (context.type === 'meeting' || context.type === 'klantaccount' || context.type === 'shoot' || context.type === 'project' || context.type === 'ngs_workflow' || context.type === 'sparrapport' || context.type === 'ngs_rapport' || context.type === 'bellijst' || context.type === 'factuur') ? e.message : 'Laden mislukt') } finally { setLoadingCtx(false) }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const applyTemplate = (t: Template, vars: MailVars) => {
    setTemplateId(t.id)
    setSubject(renderTemplate(t.subject, vars))
    // Bij contracten is de knop altijd "Bekijken" met de tekenlink, wat de template ook zegt.
    // Een template met {{contract_link}} in de tekst maar zonder knop krijgt de knop "Bekijken".
    const linkInTekst = !t.cta_link?.trim() && t.body.includes('{{contract_link}}') && vars.contract_link ? String(vars.contract_link) : ''
    const knopLink = context.type === 'contract' ? context.signLink : linkInTekst || renderTemplate(t.cta_link ?? '', vars)
    // Staat dezelfde link nog eens los in de tekst (bv. {{contract_link}}), dan blijft enkel de knop.
    setBody(zonderLosseLink(renderTemplate(t.body, vars), knopLink))
    setCtaText(context.type === 'contract' || (linkInTekst && !t.cta_text?.trim()) ? CONTRACT_KNOP : renderTemplate(t.cta_text ?? '', vars))
    setCtaLink(knopLink)
  }
  const onPick = (id: string) => {
    const t = templates.find((x) => x.id === id)
    // De gegevens van de klant blijven gelden bij het wisselen van template.
    // Projectkaart: ook het adres volgt het voorstel (de ondertekenaar voor het contract), tenzij je het zelf aanpaste.
    if (t && context.type === 'project' && project) {
      const auto = [project.adressen.contract, project.adressen.offerte, project.adressen.klant, ''].filter((x) => x !== null)
      if (auto.includes(toEmail.trim())) setToEmail(adresVoor(t.kind))
    }
    if (t) applyTemplate(t, vars)
    else { setTemplateId(''); }
  }

  /** Oplevering: één mail per ontvanger, elk met de eigen aanhef en een eigen verzendsleutel (nooit dubbel). */
  const sendOplevering = async () => {
    if (context.type !== 'oplevering' && context.type !== 'shoot') return
    if (extraLijst.ongeldig.length) { setError(`Geen geldig e-mailadres: ${extraLijst.ongeldig.join(', ')}`); return }
    if (!aanLijst.length) { setError('Kies minstens één ontvanger.'); return }
    if (!subject.trim()) { setError('Onderwerp is verplicht'); return }
    setSending(true); setError(null)
    const tpl = templates.find((t) => t.id === templateId)
    const gelukt: string[] = [], mislukt: string[] = []
    let laatste: MailVerstuurd | null = null
    for (const o of aanLijst) {
      try {
        const res = context.type === 'shoot' ? await fetch(`/api/admin/shoots/${context.shootId}/mail`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to_email: o.email, naam: o.naam, subject, body: metAanhef(body, aanhefVoor(o, shootKlant)), cta_text: ctaText || null,
            verzend_sleutel: adresSleutel(sleutel, o.email), merk, bijlage,
          }),
        }) : await fetch('/api/admin/email/send', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to_email: o.email, to_client_id: context.clientId,
            subject, body: metAanhef(body, aanhefVoor(o, context.clientName)), cta_text: ctaText || null, cta_link: ctaLink || null,
            template_id: templateId && !templateId.startsWith('standaard:') ? templateId : null, template_name: tpl?.name ?? null,
            kind: 'generic', verzend_sleutel: adresSleutel(sleutel, o.email), merk,
          }),
        })
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(j.error || 'Verzenden mislukt')
        gelukt.push(o.email)
        laatste = { id: j.id ?? null, verstuurd_op: j.verstuurd_op ?? null, al_verstuurd: j.al_verstuurd === true }
      } catch (e) { mislukt.push(`${o.email} (${e instanceof Error ? e.message : 'fout'})`) }
    }
    setVerstuurdAan(gelukt)
    setSending(false)
    if (mislukt.length) {
      setError(`${gelukt.length ? `Verstuurd naar ${gelukt.length}. ` : ''}Niet gelukt voor ${mislukt.join(', ')}. Opnieuw versturen stuurt enkel naar wie nog niets kreeg.`)
      return
    }
    setToEmail(gelukt.join(', '))
    vliegWeg(verstuurKnop.current)
    setDone(true)
    if (laatste) onSent?.(laatste)
  }

  /**
   * De mail is weg, nu nog onthouden dat ze vertrok (op het rapport, de workflow of de kaart). Lukt dat niet, dan blijft
   * het venster open: nog eens versturen gaat met dezelfde sleutel, dus er vertrekt geen tweede mail en enkel deze stap
   * loopt opnieuw. Wie die plek niet mag aanpassen (403), is klaar.
   */
  const noteer = async (pad: string, method: 'POST' | 'PATCH', inhoud: Record<string, unknown>) => {
    const r = await fetch(pad, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(inhoud) }).catch(() => null)
    if (!r?.ok && r?.status !== 403) throw new Error('De mail is vertrokken, maar de app kon dat nog niet noteren. Klik nog eens op Mail versturen: er vertrekt geen tweede mail.')
  }

  const send = async () => {
    if (meer) return sendOplevering()
    if (!toEmail.trim()) { setError('Geen e-mailadres'); return }
    if (!subject.trim()) { setError('Onderwerp is verplicht'); return }
    setSending(true); setError(null)
    try {
      const tpl = templates.find((t) => t.id === templateId)
      let res: Response
      if (context.type === 'factuur') {
        res = await fetch('/api/admin/invoices/mail', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: context.itemId, nummer: context.nummer, merk: context.merk, to_email: toEmail, subject, body, cta_text: ctaText || null, verzend_sleutel: sleutel }),
        })
      } else if (context.type === 'bellijst') {
        res = await fetch('/api/admin/bellijsten', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actie: 'mail.verstuur', id: context.leadId, aan: toEmail, onderwerp: subject, tekst: body, knop: ctaText, knop2,
            merk, soort: tpl?.kind?.split(':')[1] ?? null, verzend_sleutel: sleutel,
          }),
        })
      } else if (context.type === 'meeting') {
        res = await fetch(`/api/admin/meetings/${context.meetingId}/mail`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aan: toEmail, onderwerp: subject, tekst: body, cta_tekst: ctaText || null, cta_link: ctaLink || null, verzend_sleutel: sleutel, kopie_info: kopieInfo, merk }),
        })
      } else if (context.type === 'algemeen_contract') {
        res = await fetch(`/api/admin/algemene-contracten/${context.contractId}/mail`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to_email: toEmail, subject, body, cta_text: ctaText || null, verzend_sleutel: sleutel, merk, bijlage }),
        })
      } else if (context.type === 'ngs_rapport') {
        res = await fetch(`/api/admin/nextgensolutions/deals/${context.dealId}/rapport`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to_email: toEmail, subject, body, cta_text: ctaText || null, verzend_sleutel: sleutel, merk }),
        })
      } else if (context.type === 'offerte') {
        res = await fetch(`/api/admin/offertes/${context.offerteId}/send-mail`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to_email: toEmail, subject, body, cta_text: ctaText || null, verzend_sleutel: sleutel, merk }),
        })
      } else if (context.type === 'klantaccount') {
        res = await fetch(`/api/admin/clients/${context.clientId}/welkomstmail`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to_email: toEmail, subject, body, cta_text: ctaText || null, verzend_sleutel: sleutel, merk }),
        })
      } else if (context.type === 'contract') {
        res = await fetch(`/api/admin/contracts/${context.contractId}/send-mail`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to_email: toEmail, cc: cc.trim() || null, kopie_naar_mij: kopieNaarMij, subject, body, cta_text: ctaText || null, cta_link: ctaLink || null,
            template_id: templateId && !templateId.startsWith('standaard:') ? templateId : null, template_name: tpl?.name ?? null,
            herinnering: tpl?.kind === 'contract_herinnering', verzend_sleutel: sleutel, merk,
          }),
        })
      } else if (context.type === 'ngs_workflow') {
        res = await fetch('/api/admin/email/send', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to_email: toEmail, to_client_id: wfKlant, subject, body, cta_text: ctaText || null, cta_link: ctaLink || null, kind: 'ngs_workflow', workflow_id: context.workflowId, verzend_sleutel: sleutel, merk }),
        })
        // De eerste keren nakijken: eerst ter controle, dan pas versturen.
        if (res.status === 409 && (await naControle(res.clone()))) return
        const j = await res.clone().json().catch(() => ({}))
        if (res.ok && j.id) {
          // Op de workflow: video bij de klant.
          await noteer('/api/admin/nextgensolutions/levering', 'POST', { actie: 'wf.video_gestuurd', workflow: context.workflowId, email_id: j.id })
        }
      } else if (context.type === 'sparrapport') {
        res = await fetch('/api/admin/email/send', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to_email: toEmail, to_client_id: sparKlant, subject, body, cta_text: ctaText || null, cta_link: ctaLink || null, kind: 'sparrapport', verzend_sleutel: sleutel, merk }),
        })
        const j = await res.clone().json().catch(() => ({}))
        if (res.ok && j.id) {
          // Op het rapport: verstuurd, dus zichtbaar in de klantapp.
          await noteer('/api/admin/meetings/sparrapport', 'PATCH', { actie: 'verstuurd', rapport: context.rapportId, email_id: j.id })
        }
      } else if (context.type === 'project') {
        // Herinnering voor het contract via de contractroute (komt bij het contract onder Verzonden mails), de rest als gewone mail.
        const viaContract = tpl?.kind === 'contract' && !!project?.contract_id
        res = viaContract
          ? await fetch(`/api/admin/contracts/${project!.contract_id}/send-mail`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to_email: toEmail, subject, body, cta_text: ctaText || null, cta_link: ctaLink || null, herinnering: true, verzend_sleutel: sleutel, merk }),
          })
          : await fetch('/api/admin/email/send', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              to_email: toEmail, to_client_id: project?.client_id ?? null, subject, body, cta_text: ctaText || null, cta_link: ctaLink || null,
              template_name: tpl?.name ?? null, kind: 'project_opvolging', verzend_sleutel: sleutel, merk,
            }),
          })
        const j = await res.clone().json().catch(() => ({}))
        const emailId = viaContract ? j.log_id : j.id
        if (res.ok && emailId) {
          // Op de kaart en in de opvolging.
          await noteer(`/api/admin/opdrachten/${context.opdrachtId}/mail`, 'POST', { actie: 'verstuurd', email_id: emailId, soort: tpl?.kind ?? 'eigen' })
        }
      } else {
        res = await fetch('/api/admin/email/send', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to_email: toEmail,
            to_client_id: (context.type === 'client' || context.type === 'access') ? context.clientId : context.type === 'formulier' ? (context.clientId ?? null) : null,
            subject, body, cta_text: ctaText || null, cta_link: ctaLink || null,
            template_id: templateId && !templateId.startsWith('standaard:') ? templateId : null, template_name: tpl?.name ?? null,
            kind: context.type === 'client' ? (context.kind ?? 'generic') : 'generic',
            deadline_id: context.type === 'client' ? (context.deadlineId ?? null) : null,
            verzend_sleutel: sleutel, merk,
          }),
        })
      }
      const j = await res.json(); if (!res.ok) throw new Error(j.error || 'Verzenden mislukt')
      if (j.al_verstuurd !== true) vliegWeg(verstuurKnop.current)
      setDone(true)
      onSent?.({ id: j.id ?? null, verstuurd_op: j.verstuurd_op ?? null, al_verstuurd: j.al_verstuurd === true, clearfacts_mislukt: j.clearfacts_mislukt === true })
      if (context.type === 'contract') setTimeout(() => window.location.reload(), 1000)
    } catch (e) { setError(e instanceof Error ? e.message : 'Fout') } finally { setSending(false) }
  }

  const inp = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg'
  // Sluiten zonder versturen: eerst de waarschuwing (als die gevraagd is).
  const sluit = () => { if (waarschuwBijSluiten && !done && !sending) setVraagSluiten(true); else onClose() }
  // Naar wie de mail gaat, voor de grote knop onderaan.
  const naar = meer ? aanLijst.map((o) => o.email) : toEmail.split(',').map((x) => x.trim()).filter(Boolean)
  const kanVersturen = !sending && (meer ? !!aanLijst.length : !!toEmail) && !(context.type === 'meeting' && !afzender?.ok)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
      <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-white shrink-0">
          <h3 className="font-semibold flex items-center gap-2"><Mail className="h-4 w-4" />Mail versturen</h3>
          <button onClick={sluit} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
        </div>

        {done ? (
          <div className="p-8 text-center space-y-3 overflow-y-auto">
            <CheckCircle2 className="h-10 w-10 text-green-500 mx-auto" />
            <p className="text-sm font-medium">{meer && verstuurdAan.length > 1 ? `Mail verstuurd naar ${verstuurdAan.length} personen` : `Mail verstuurd naar ${toEmail}`}</p>
            {meer && verstuurdAan.length > 1 && <p className="text-xs text-gray-600">{verstuurdAan.join(', ')}. Elk kreeg een eigen mail; ze staan in het E-mail Center.</p>}
            {context.type === 'meeting' && afzender && <p className="text-xs text-gray-600">Vanaf {merk === 'nextgenmedia' ? afzender.van : MERK_STIJL[merk].van}{kopieInfo ? ', met een kopie in de mailbox van info@nextgenmedia.be' : ''}. Staat in het E-mail Center.</p>}
            <button onClick={onClose} className="btn-primary">Sluiten</button>
          </div>
        ) : loadingCtx ? (
          <div className="p-8 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div>
        ) : (
          <>
          <div className="p-5 space-y-3 overflow-y-auto flex-1 min-h-0">
            {uitleg && <div className="text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">{uitleg}</div>}
            {context.type === 'meeting' && afzender && (
              afzender.ok
                ? <div className="text-xs text-gray-600"><span className="font-medium text-gray-700">Van:</span> {merk === 'nextgenmedia' ? afzender.van : MERK_STIJL[merk].van}</div>
                : <div className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-lg px-3 py-2" role="alert">Versturen kan nu niet: {afzender.fout}</div>
            )}
            {isBel && bel && (
              <div className="space-y-1.5">
                <div className="text-xs text-gray-600"><span className="font-medium text-gray-700">Van:</span> {bel.van} <span className="text-gray-400">· antwoorden komen in je eigen mailbox</span></div>
                {bel.eerder && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Deze lead kreeg op {new Date(bel.eerder.op).toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short' })} al een mail{bel.eerder.door ? ` van ${bel.eerder.door}` : ''}{bel.eerder.onderwerp ? ` ("${bel.eerder.onderwerp}")` : ''}. Stuur enkel opnieuw als dat de bedoeling is.
                  </div>
                )}
                {bel.vandaag >= bel.max - 10 && <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Je stuurde de voorbije 24 uur al {bel.vandaag} mails uit de bellijst. Na {bel.max} stopt het tot morgen, zodat de mails niet als spam aankomen.</div>}
                {bel.agenda[merk]
                  ? !bel.agenda[merk]!.eigen && <div className="text-xs text-gray-600">Aangevraagde afspraken komen in de agenda van {bel.agenda[merk]!.naam}: je hebt zelf geen gekoppelde Google-agenda.</div>
                  : bel.agenda[merk] === null && <div className="text-xs text-amber-800">Er is geen agenda voor afspraken: de knop {bel.knop} valt weg.</div>}
              </div>
            )}
            {isShoot && shootNog.length > 0 && (
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Nog aan te vullen in het plan: {shootNog.join(' · ')}. Versturen mag; wie de link heeft, ziet later altijd de laatste versie.</div>
            )}
            {meer ? (
              <OntvangersKiezer ontvangers={ontvangers ?? []} gekozen={gekozen} onWissel={wissel} onKies={setGekozen}
                extra={extra} onExtra={setExtra} ongeldig={extraLijst.ongeldig} aantal={aanLijst.length} verstuurdAan={verstuurdAan}
                alleLabel={isShoot ? 'Iedereen bij de shoot' : undefined}
                leeg={isShoot ? 'Nog niemand met een e-mailadres bij "Wie is erbij". Vul hieronder een adres in.' : undefined} />
            ) : (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Aan{context.type === 'meeting' && <span className="text-gray-400"> — meerdere adressen met een komma</span>}</label>
              {recipientEditable
                ? <input className={inp} value={toEmail} onChange={(e) => setToEmail(e.target.value)} placeholder="ontvanger@bedrijf.be" />
                : <div className="text-sm text-gray-800">{toEmail || '— geen e-mailadres —'}</div>}
              {isBel && bel && bel.adresVoorstellen.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-gray-500">{toEmail ? 'Liever een persoonlijk adres?' : 'Voorstel:'}</span>
                  {bel.adresVoorstellen.map((a) => (
                    <button key={a.email} type="button" onClick={() => setToEmail(a.email)} title={`${a.uitleg}: een gok op basis van de naam, niet nagekeken`}
                      className={`rounded-full border px-2.5 py-1 ${toEmail === a.email ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 hover:bg-gray-50'}`}>{a.email}</button>
                  ))}
                  <span className="text-[11px] text-gray-400">een gok, niet nagekeken</span>
                </div>
              )}
            </div>
            )}
            {eerder && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Voor deze goedkeuringstermijn ging al een mail op {new Date(eerder.verstuurd_op).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}{eerder.deadline ? ` (met deadline ${eerder.deadline.split('-').reverse().join('/')})` : ''}. Verstuur enkel opnieuw als dat de bedoeling is.
              </div>
            )}
            {context.type === 'contract' && (
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Cc <span className="text-gray-400">— optioneel, meerdere adressen met een komma</span></label>
                <input className={inp} value={cc} onChange={(e) => setCc(e.target.value)} placeholder="collega@bedrijf.be" />
                <label className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer"><input type="checkbox" checked={kopieNaarMij} onChange={(e) => setKopieNaarMij(e.target.checked)} />Stuur mij een verborgen kopie (bcc)</label>
                <p className="text-[11px] text-gray-400 mt-0.5">De volledige mail wordt bij het contract bewaard onder “Verzonden mails”.</p>
              </div>
            )}
            {isShoot && (
              <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer"><input type="checkbox" checked={bijlage} onChange={(e) => setBijlage(e.target.checked)} />Het shootplan als pdf meesturen</label>
            )}
            {context.type === 'algemeen_contract' && (
              <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer"><input type="checkbox" checked={bijlage} onChange={(e) => setBijlage(e.target.checked)} />{context.onsGetekend || context.partijGetekend ? 'De getekende PDF' : 'De PDF'} als bijlage meesturen (tot 10 MB)</label>
            )}
            {context.type === 'algemeen_contract' || isShoot ? null : context.type === 'meeting' ? (
              <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer"><input type="checkbox" checked={kopieInfo} onChange={(e) => setKopieInfo(e.target.checked)} />Kopie in de mailbox van info@nextgenmedia.be (bcc)</label>
            ) : (
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">{context.type === 'project' || isBel ? 'Voorstel' : 'Template'}</label>
                <select className={inp} value={templateId} onChange={(e) => onPick(e.target.value)}>
                  <option value="">— Eigen mail —</option>
                  {templates.filter((t) => !isBel || t.kind?.startsWith(`${merk}:`)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
            )}
            <div>
              <span className="block text-xs font-medium text-gray-600 mb-1">Huisstijl</span>
              <div className="inline-flex rounded-lg border border-gray-200 p-0.5">
                {MAIL_MERKEN.filter((m) => (!(isBel && bel?.vast) || m === merk) && (context.type !== 'factuur' || m === merk)).map((m) => (
                  <button key={m} type="button" onClick={() => kiesMerk(m)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition-colors ${merk === m ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-50'}`}>
                    <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ background: MERK_STIJL[m].kleur }} />{MERK_STIJL[m].naam}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Onderwerp</label>
              <input className={inp} value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Inhoud</label>
              <textarea rows={8} className={inp} value={body} onChange={(e) => setBody(e.target.value)} />
            </div>
            {isBel && bel ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Knop 1</label><input className={inp} value={ctaText} onChange={(e) => setCtaText(e.target.value)} placeholder={bel.knop} /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Link</label><input className={`${inp} bg-gray-50 text-gray-500`} readOnly value="Persoonlijke link: zelf een moment kiezen" title="Elke mail krijgt een eigen link (30 dagen geldig). De prospect kiest een vrij moment tussen 9 en 5; jij bevestigt in Bellijsten." /></div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Knop 2</label><input className={inp} value={knop2} onChange={(e) => setKnop2(e.target.value)} placeholder={bel.knop2} /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Link</label><input className={`${inp} bg-gray-50 text-gray-500`} readOnly value={bel.websites[merk] ?? ''} /></div>
              </div>
              <p className="text-[11px] text-gray-400">Een knop zonder tekst valt weg.</p>
            </div>
            ) : (
            <div className="grid grid-cols-2 gap-2">
              <div><label className="block text-xs font-medium text-gray-600 mb-1">Knop-tekst</label><input className={inp} value={ctaText} onChange={(e) => setCtaText(e.target.value)} placeholder="Bv. Bekijken" /></div>
              <div><label className="block text-xs font-medium text-gray-600 mb-1">Knop-link</label><input className={`${inp} ${context.type === 'offerte' || context.type === 'algemeen_contract' || context.type === 'factuur' || isShoot ? 'bg-gray-50 text-gray-500' : ''}`} value={ctaLink} onChange={(e) => setCtaLink(e.target.value)} readOnly={context.type === 'offerte' || context.type === 'algemeen_contract' || context.type === 'factuur' || isShoot} title={context.type === 'offerte' ? 'De knop opent altijd de offerte' : context.type === 'algemeen_contract' ? 'Elke ontvanger krijgt een eigen link (30 dagen geldig)' : isShoot ? 'Elke ontvanger krijgt een eigen link naar het shootplan (geldig tot twee weken na de shoot)' : undefined} placeholder="https://…" /></div>
            </div>
            )}
            {/* Preview */}
            <MailVoorbeeld ngm={stijl.naam === MERK_STIJL.nextgenmedia.naam} stijl={stijl} body={body} handtekening={handtekening}
              knop={isBel ? (belAgenda && ctaText ? ctaText : knop2 || null) : ctaText && ctaLink ? ctaText : null}
              knop2={isBel && belAgenda && ctaText && knop2 ? knop2 : null}
              blok={context.type === 'factuur' ? factuurBlok?.blok ?? null : null} naKnop={context.type === 'factuur' ? factuurBlok?.naKnop ?? null : null} />
            {error && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>}
          </div>
          {/* De verzendknop staat altijd onderaan in beeld, groot en duidelijk (9 dec 2026). */}
          <div className="shrink-0 border-t border-gray-100 bg-white px-5 pt-3 pb-4 space-y-2">
            <button ref={verstuurKnop} onClick={send} disabled={!kanVersturen} className="btn-primary w-full justify-center !py-3.5 !text-base !font-semibold">
              {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
              {sending ? 'Bezig met versturen…' : naar.length > 1 ? `Mail versturen naar ${naar.length} personen` : 'Mail versturen'}
            </button>
            <div className="flex items-center gap-3 text-xs text-gray-500">
              <span className="flex-1 min-w-0 truncate">{naar.length ? `Naar ${naar.join(', ')}` : 'Nog geen ontvanger'}</span>
              <button type="button" onClick={sluit} className="shrink-0 underline underline-offset-2 hover:text-gray-900">Annuleren</button>
            </div>
          </div>
          </>
        )}
        {vraagSluiten && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-5 bg-black/30" role="alertdialog" aria-modal="true" aria-labelledby="mail-vergeet">
            <div className="w-full max-w-sm rounded-2xl bg-white shadow-xl border border-amber-300 p-5 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden />
                <div>
                  <p id="mail-vergeet" className="font-semibold text-gray-900">Vergeet zeker geen mail te sturen</p>
                  <p className="text-sm text-gray-700 mt-1">{waarschuwBijSluiten}</p>
                </div>
              </div>
              <button type="button" autoFocus onClick={() => setVraagSluiten(false)} className="btn-primary w-full justify-center !py-3"><Send className="h-4 w-4" />Terug naar de mail</button>
              <button type="button" onClick={() => { setVraagSluiten(false); onClose() }} className="btn-secondary w-full justify-center">Toch sluiten zonder mail</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const CONTRACT_KNOP = 'Bekijken'

/**
 * Voorbeeld zoals de mail vertrekt (lib/email-html.ts). NextGenMedia: kop in woud met het
 * logo, tekst in woud, knop in zonnegeel en voet in woud met de baseline. NextGenSolutions: blauw.
 */
function MailVoorbeeld({ ngm, stijl, body: tekst, knop, knop2 = null, handtekening = null, blok = null, naKnop = null }: {
  ngm: boolean; stijl: (typeof MERK_STIJL)[MailMerk]; body: string; knop: string | null; knop2?: string | null; handtekening?: Handtekening | null
  /** Eigen HTML van de server (factuurmail: bedrag en vervaldatum boven de knop, betalen en voorwaarden eronder). */
  blok?: string | null; naKnop?: string | null
}) {
  // Vaste opmaak uit lib/facturen/factuur-mail.ts, alle waarden ge-escaped door de server.
  const blokEl = blok ? <div className="mt-2" style={{ zoom: 0.85 }} dangerouslySetInnerHTML={{ __html: blok }} /> : null
  const naKnopEl = naKnop ? <div className="mt-2" style={{ zoom: 0.85 }} dangerouslySetInnerHTML={{ __html: naKnop }} /> : null
  // Met een handtekening: de afsluiter uit de tekst, de groet opent de handtekening onder de knoppen (zoals lib/email-html.ts).
  const split = handtekening ? splitsAfsluiter(tekst) : null
  const body = split ? split.tekst : tekst
  const onder = handtekening && split ? (
    // Eigen HTML uit lib/mail-handtekening.ts: vaste gegevens, de groet is ge-escaped.
    <div className="mt-3 overflow-x-auto" style={{ zoom: 0.8 }} dangerouslySetInnerHTML={{ __html: handtekeningHtml(handtekening, split.groet) }} />
  ) : null
  if (ngm) return (
    <div className="altijd-licht rounded-lg overflow-hidden border" style={{ borderColor: NGM.lijn, background: NGM.kalk }}>
      <div className="px-4 py-3 flex items-center justify-between" style={{ background: NGM.woud }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/merk/ngm/logo-zonnegeel.png" alt="NextGenMedia" className="h-4 w-auto" />
        <span className="text-[10px] font-normal" style={{ color: NGM.mos }}>Voorbeeld</span>
      </div>
      <div className="p-3 bg-white">
        <div className="text-xs whitespace-pre-wrap" style={{ color: NGM.woud }}>{body || '—'}</div>
        {blokEl}
        {knop && <span className="inline-block mt-2 rounded-full px-4 py-1.5 text-xs font-bold" style={{ background: NGM.zonnegeel, color: NGM.woud }}>{knop}</span>}
        {knop2 && <><br /><span className="inline-block mt-1.5 rounded-full px-4 py-1 text-xs font-bold border-2" style={{ borderColor: NGM.woud, color: NGM.woud }}>{knop2}</span></>}
        {naKnopEl}
        {onder}
      </div>
      <div className="px-3 py-2 text-[10px] leading-relaxed" style={{ background: NGM.woud, color: NGM.mos }}>
        {stijl.naam} · {stijl.adres} · {stijl.website}<br />
        {stijl.voettekst && <>{stijl.voettekst}<br /></>}
        <span className="uppercase tracking-wider" style={{ color: NGM.zonnegeel }}>{NGM.baseline}</span>
      </div>
    </div>
  )
  // NextGenSolutions (brandkit 2026): logo in kleur op wit, kalk rond, blauwe knop met een pijl.
  if (stijl.naam === MERK_STIJL.nextgensolutions.naam) return (
    <div className="altijd-licht rounded-xl overflow-hidden border" style={{ borderColor: NGS.lijn, background: NGS.kalk }}>
      <div className="px-4 py-3 flex items-center justify-between bg-white border-b" style={{ borderColor: NGS.lijn }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/merk/ngs/logo-kleur.png" alt="NextGenSolutions" className="h-5 w-auto" />
        <span className="text-[10px]" style={{ color: NGS.tekst }}>Voorbeeld</span>
      </div>
      <div className="p-3 bg-white">
        <div className="text-xs whitespace-pre-wrap" style={{ color: NGS.inkt }}>{body || '—'}</div>
        {blokEl}
        {knop && <span className="inline-block mt-2 rounded-full px-4 py-1.5 text-xs font-semibold text-white" style={{ background: NGS.blauw }}>{knop} →</span>}
        {knop2 && <><br /><span className="inline-block mt-1.5 rounded-full px-4 py-1.5 text-xs font-semibold border bg-white" style={{ borderColor: NGS.lijn, color: NGS.inkt }}>{knop2}</span></>}
        {naKnopEl}
        {onder}
      </div>
      <div className="px-3 py-2 text-[10px] leading-relaxed border-t" style={{ color: NGS.tekst, borderColor: NGS.lijn }}>
        {stijl.naam} · {stijl.adres} · {stijl.website}<br />
        {stijl.voettekst && <>{stijl.voettekst}<br /></>}
        <span className="uppercase tracking-wider font-mono" style={{ color: NGS.tekstSterk }}>{NGS.tagline}</span>
      </div>
    </div>
  )
  return (
    <div className="altijd-licht rounded-lg border border-gray-100 bg-gray-50 overflow-hidden">
      <div className="px-3 py-2 bg-white text-sm font-extrabold tracking-tight text-gray-900" style={{ borderBottom: `3px solid ${stijl.accent}` }}>
        {stijl.deel1}<span style={{ borderBottom: `3px solid ${stijl.accent}` }}>{stijl.deel2}</span>
        <span className="float-right text-[11px] font-normal text-gray-400 pt-0.5">Voorbeeld</span>
      </div>
      <div className="p-3">
        <div className="text-xs text-gray-700 whitespace-pre-wrap">{body || '—'}</div>
        {knop && <span className="inline-block mt-2 rounded-lg bg-gray-900 px-4 py-1.5 text-xs font-semibold text-white" style={{ borderBottom: `3px solid ${stijl.accent}` }}>{knop}</span>}
        {onder}
        <div className="mt-3 text-[10px] text-gray-400">{stijl.naam} · {stijl.adres}</div>
      </div>
    </div>
  )
}

const SOORT_LABEL: Record<Ontvanger['soort'], string> = { eigenaar: 'Hoofdaccount', gebruiker: 'Gebruiker', klantadres: 'Algemeen adres van de klant' }

/** Oplevering: kies wie de mail krijgt. "Alle gebruikers" = iedereen met een account die de oplevering kan bekijken. */
function OntvangersKiezer({ ontvangers, gekozen, onWissel, onKies, extra, onExtra, ongeldig, aantal, verstuurdAan, alleLabel = 'Alle gebruikers', leeg }: {
  ontvangers: Ontvanger[]; gekozen: string[]; onWissel: (email: string) => void; onKies: (l: string[]) => void
  extra: string; onExtra: (v: string) => void; ongeldig: string[]; aantal: number; verstuurdAan: string[]
  alleLabel?: string; leeg?: string
}) {
  const alle = alleGebruikers(ontvangers)
  const allesAan = alle.length > 0 && alle.every((e) => gekozen.includes(e))
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs font-medium text-gray-600 flex-1">Aan</span>
        {alle.length > 0 && (
          <button type="button" onClick={() => onKies(allesAan ? gekozen.filter((e) => !alle.includes(e)) : Array.from(new Set([...gekozen, ...alle])))}
            className={`text-xs px-3 py-1 rounded-full border ${allesAan ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 hover:bg-gray-50'}`}>
            {alleLabel} ({alle.length})
          </button>
        )}
      </div>
      {ontvangers.length > 0 ? (
        <ul className="rounded-lg border border-gray-200 divide-y divide-gray-100 max-h-80 overflow-y-auto">
          {ontvangers.map((o) => (
            <li key={o.email}>
              <label className={`flex items-center gap-2.5 px-3 py-2 text-sm ${o.kan ? 'cursor-pointer hover:bg-gray-50' : 'opacity-60 cursor-not-allowed'}`} title={o.reden ?? undefined}>
                <input type="checkbox" disabled={!o.kan} checked={o.kan && gekozen.includes(o.email)} onChange={() => onWissel(o.email)} className="h-4 w-4 accent-gray-900 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.naam ? <><span className="font-medium">{o.naam}</span> <span className="text-gray-500">· {o.email}</span></> : o.email}</span>
                  <span className="block text-[11px] text-gray-500">{o.reden ?? o.label ?? SOORT_LABEL[o.soort]}{verstuurdAan.includes(o.email) ? ' · verstuurd' : ''}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-gray-500">{leeg ?? 'Deze klant heeft nog geen accounts in de klantapp. Vul hieronder een adres in.'}</p>
      )}
      <div>
        <label className="block text-[11px] text-gray-500 mb-1">Andere adressen <span className="text-gray-400">(optioneel, met een komma)</span></label>
        <input className={`w-full px-3 py-2 text-sm border rounded-lg ${ongeldig.length ? 'border-red-300' : 'border-gray-200'}`} value={extra} onChange={(e) => onExtra(e.target.value)} placeholder="collega@bedrijf.be" />
        {ongeldig.length > 0 && <p className="text-[11px] text-red-600 mt-0.5">Geen geldig adres: {ongeldig.join(', ')}</p>}
      </div>
      <p className="text-[11px] text-gray-500">{aantal > 1 ? `${aantal} personen krijgen elk een eigen mail` : aantal === 1 ? 'Eén persoon krijgt de mail' : 'Nog niemand gekozen'}; [voornaam] in de tekst wordt hun voornaam.</p>
    </div>
  )
}

function defaultContractBody(c: { contractTitle: string; signerName?: string | null; clientName?: string | null }, vervaldatum: string): string {
  return `Beste ${c.signerName || c.clientName || 'klant'},\n\n` +
    `Hierbij ontvang je het contract "${c.contractTitle}" ter ondertekening.\n\n` +
    `Klik op de knop hieronder om het contract te bekijken en digitaal te ondertekenen.` +
    (vervaldatum ? `\n\nLet op: deze tekenlink is geldig tot ${vervaldatum}.` : '') +
    `\n\nMet vriendelijke groet,\nNextGenMedia`
}
