// De factuur per mail (21 dec 2026) — pure regels, getest in tests/factuur-mail.test.ts.
//
// Een kant-en-klare mail in de huisstijl van NextGenMedia of NextGenSolutions:
// een korte tekst, een blok met nummer, bedrag en vervaldatum, de knop
// "Bekijk factuur" (persoonlijke link /factuur/<token>), de QR-code om meteen
// te betalen met de betaalgegevens en een klein linkje naar de algemene
// voorwaarden. De pdf (en de xml als de factuur via Peppol ging) zit erbij.
// Per mail sturen is een klik in de MailComposer; na een Peppol-verzending
// vertrekt dezelfde mail vanzelf als bevestiging (op vraag, 21 dec 2026).
// Altijd met invoices@ in bcc; enkel zonder Peppol gaat de pdf ook naar Clearfacts.

import { FACTUUR_AFZENDER, MERK_INFO, datumBe, euroBe, type FactuurDocument, type FactuurMerk } from './factuur-document'
import type { CreditInfo } from './creditnota'
import { NGM } from '@/lib/ngm-merk'
import { NGS } from '@/lib/ngs-merk'

/** Hoe lang de link "Bekijk factuur" werkt. */
export const LINK_DAGEN = 365

/** Elke factuurmail gaat in bcc naar invoices@, zodat de verstuurde factuur daar ook staat. */
export const FACTUUR_BCC = 'invoices@nextgenmedia.be'
/** Kop op elke verkoopfactuur die de app mailt: de aankoopfacturen laten die mails links liggen. */
export const VERKOOPFACTUUR_KOP = 'X-NGM-Verkoopfactuur'

/**
 * Gaat een factuurmail ook naar Clearfacts (verkoopadres)? Enkel als de factuur
 * niet via Peppol vertrok (via Peppol staat ze er al, een tweede kopie = dubbel)
 * en het item nog niet op Gefactureerd stond (dan is de mail het versturen zelf;
 * een al gefactureerde factuur nog eens mailen is een herinnering, die factuur
 * staat al in de boekhouding). De bevestigingsmail na Peppol gaat er nooit heen.
 */
export const clearfactsNaMail = (o: { viaPeppol: boolean; gefactureerd: boolean }): boolean => !o.viaPeppol && !o.gefactureerd

/** Wat de mail en de pagina van een verstuurde factuur tonen: vastgelegd bij het versturen. */
export type FactuurMailInfo = {
  nummer: string; datum: string; vervaldatum: string; bedrag: number; merk: FactuurMerk
  klant: string; titel: string | null; mededeling: string | null; qr: string | null
  iban: string; bic: string; viaPeppol: boolean
  /** Enkel bij een creditnota: de factuur waar ze bij hoort. */
  credit?: CreditInfo | null
}

export function mailInfo(doc: FactuurDocument, viaPeppol: boolean): FactuurMailInfo {
  return {
    nummer: doc.nummer, datum: doc.datum, vervaldatum: doc.vervaldatum, bedrag: doc.totalen.incl, merk: doc.merk,
    klant: doc.klant.naam, titel: doc.titel, mededeling: doc.mededeling, qr: doc.qr,
    iban: FACTUUR_AFZENDER.iban, bic: FACTUUR_AFZENDER.bic, viaPeppol, ...(doc.credit ? { credit: doc.credit } : {}),
  }
}

/** Voornaam uit een contactpersoon ("Philippe Mellemans" → "Philippe"); leeg = geen naam. */
export function voornaamVan(contact: string | null | undefined): string {
  const t = String(contact ?? '').replace(/^(t\.?\s*a\.?\s*v\.?|ter attentie van)\s*/i, '').trim()
  const eerste = t.split(/\s+/)[0] ?? ''
  return /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]{1,30}$/.test(eerste) ? eerste : ''
}

/** Het voorstel: onderwerp, tekst en knop. Alles blijft aan te passen in de MailComposer. */
export function factuurMailVoorstel(i: FactuurMailInfo, o: { contact?: string | null; afzender?: string | null; xml?: boolean }): { onderwerp: string; tekst: string; knop: string } {
  const merk = MERK_INFO[i.merk].naam
  const naam = voornaamVan(o.contact)
  if (i.credit) {
    return {
      onderwerp: `Creditnota ${i.nummer} van ${merk}`, knop: 'Bekijk creditnota',
      tekst: [
        naam ? `Beste ${naam},` : 'Beste,', '',
        `Hierbij creditnota ${i.nummer} op factuur ${i.credit.nummer} van ${datumBe(i.credit.datum)}. Het bedrag is ${euroBe(i.bedrag)}, dat gaat af van die factuur.`, '',
        ...(i.credit.reden ? [`Reden: ${i.credit.reden}`, ''] : []),
        i.viaPeppol
          ? `De creditnota ging ook via Peppol, dus ze staat normaal al in je boekhouding. ${o.xml === false ? 'De pdf zit' : 'De pdf en de xml zitten'} voor de volledigheid in de bijlage.`
          : 'De creditnota zit als pdf in de bijlage.', '',
        'Vragen? Antwoord gewoon op deze mail.', '', 'Groetjes,', ...(o.afzender ? [o.afzender] : []), merk,
      ].join('\n'),
    }
  }
  const over = i.titel ? ` voor ${i.titel.replace(/\s+/g, ' ').trim()}` : ''
  const regels = [
    naam ? `Beste ${naam},` : 'Beste,',
    '',
    `Hierbij factuur ${i.nummer}${over}. Het bedrag is ${euroBe(i.bedrag)}, te betalen tegen ${datumBe(i.vervaldatum)}.`,
    '',
    i.viaPeppol
      ? `De factuur ging ook via Peppol, dus ze staat normaal al in je boekhouding. ${o.xml === false ? 'De pdf zit' : 'De pdf en de xml zitten'} voor de volledigheid in de bijlage.`
      : 'De factuur zit als pdf in de bijlage.',
    '',
    `${i.qr ? 'Betalen kan meteen met de QR-code hieronder.' : 'De betaalgegevens staan hieronder.'} Vragen over de factuur? Antwoord gewoon op deze mail.`,
    '',
    'Groetjes,',
    ...(o.afzender ? [o.afzender] : []),
    merk,
  ]
  return { onderwerp: `Factuur ${i.nummer} van ${merk}`, tekst: regels.join('\n'), knop: 'Bekijk factuur' }
}

const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function kleuren(merk: FactuurMerk) {
  return merk === 'nextgensolutions'
    ? { tekst: NGS.inkt, zacht: NGS.tekst, rand: NGS.lijn, vlak: NGS.kalk, link: NGS.blauw, font: 'Inter,Arial,Helvetica,sans-serif' }
    : { tekst: NGM.woud, zacht: NGM.varen, rand: NGM.lijn, vlak: NGM.kalk, link: NGM.woud, font: "'DM Sans','Helvetica Neue',Arial,sans-serif" }
}

/** Blok boven de knop: nummer, datum, vervaldatum en het bedrag. Enkel onze eigen, ge-escapete waarden. */
export function factuurBlokHtml(i: FactuurMailInfo): string {
  const k = kleuren(i.merk)
  const rij = (l: string, w: string, sterk = false) => `<tr>
      <td style="padding:5px 0;font-size:13px;color:${k.zacht};font-family:${k.font}">${esc(l)}</td>
      <td align="right" style="padding:5px 0;font-size:${sterk ? 17 : 13}px;font-weight:${sterk ? 700 : 500};color:${k.tekst};font-family:${k.font}">${esc(w)}</td>
    </tr>`
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;background:${k.vlak};border:1px solid ${k.rand};border-radius:12px">
    <tr><td style="padding:14px 18px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${i.credit
    ? rij('Creditnota', i.nummer) + rij('Datum', datumBe(i.datum)) + rij('Op factuur', `${i.credit.nummer} van ${datumBe(i.credit.datum)}`) + rij('Bedrag', euroBe(i.bedrag), true)
    : rij('Factuur', i.nummer) + rij('Factuurdatum', datumBe(i.datum)) + rij('Vervaldatum', datumBe(i.vervaldatum)) + rij('Te betalen', euroBe(i.bedrag), true)}
      </table>
    </td></tr>
  </table>`
}

/**
 * Blok onder de knop: de QR-code "Scan & betaal" met de betaalgegevens, en het
 * kleine linkje naar de algemene voorwaarden. `qrUrl` = de afbeelding (onze eigen route).
 */
export function betaalBlokHtml(i: FactuurMailInfo, o: { qrUrl: string | null; voorwaarden: string }): string {
  const k = kleuren(i.merk)
  const av = `<p style="margin:0 0 18px;font-size:12px;line-height:1.6;color:${k.zacht};font-family:${k.font}">
    <a href="${esc(o.voorwaarden)}" target="_blank" style="color:${k.zacht};text-decoration:underline">Algemene voorwaarden</a>
  </p>`
  // Een creditnota vraagt geen betaling.
  if (i.credit) return av
  const gegevens = [
    ['IBAN', i.iban], ['BIC', i.bic], ...(i.mededeling ? [['Mededeling', i.mededeling]] : []), ['Bedrag', euroBe(i.bedrag)],
  ].map(([l, w]) => `<div style="font-size:13px;line-height:1.7;color:${k.tekst};font-family:${k.font}"><span style="color:${k.zacht}">${esc(l)}:</span> ${esc(w)}</div>`).join('')
  const qr = i.qr && o.qrUrl
    ? `<td width="132" valign="top" style="padding-right:18px">
        <img src="${esc(o.qrUrl)}" alt="QR-code om te betalen" width="120" height="120" style="display:block;width:120px;height:120px;border:0;background:#ffffff">
        <div style="font-size:11px;color:${k.zacht};font-family:${k.font};margin-top:4px">Scan &amp; betaal met je bankapp</div>
      </td>`
    : ''
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border:1px solid ${k.rand};border-radius:12px">
    <tr><td style="padding:16px 18px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        ${qr}
        <td valign="top">
          <div style="font-size:13px;font-weight:700;color:${k.tekst};font-family:${k.font};margin-bottom:4px">Betalen</div>
          ${gegevens}
        </td>
      </tr></table>
    </td></tr>
  </table>
  ${av}`
}

/** Hetzelfde voor de tekstversie van de mail. */
export function betaalTekst(i: FactuurMailInfo, voorwaarden: string): string {
  if (i.credit) return [`Creditnota ${i.nummer} · ${euroBe(i.bedrag)} · op factuur ${i.credit.nummer}`, `Algemene voorwaarden: ${voorwaarden}`].join('\n')
  return [
    `Factuur ${i.nummer} · ${euroBe(i.bedrag)} · te betalen tegen ${datumBe(i.vervaldatum)}`,
    `IBAN ${i.iban} · BIC ${i.bic}${i.mededeling ? ` · mededeling ${i.mededeling}` : ''}`,
    `Algemene voorwaarden: ${voorwaarden}`,
  ].join('\n')
}
