// Aankoopfacturen: alle mappen lezen, twijfelgevallen en doormailen naar Clearfacts.
import assert from 'node:assert/strict'
import {
  CLEARFACTS_MAX_POGINGEN, beslisPdf, clearfactsAdres, clearfactsMail, clearfactsStand, isBelgischeLeverancier, leesClearfacts, leesLezing,
  leesMappen, mapNaam, scanSleutel, viaInvoices, type AankoopFactuur, type ClearfactsInstellingen,
  isFactuurMailbox, isGevoeligeMailbox, magGevoeligOpenen, pdfNamen,
  WEIGERING_WACHT_MS, wachtNaWeigering,
} from '../lib/aankoopfacturen/model'
import Module from 'module'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oudLaden = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) { if (req === 'server-only') return {}; return oudLaden.call(this, req, parent, isMain) }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { factuurMailboxen, koppelVariabelen } = require('../lib/mail-opvolging/mailboxen') as typeof import('../lib/mail-opvolging/mailboxen')

// ── Mappen ──
const mappen = leesMappen([
  { path: 'INBOX', specialUse: '\\Inbox' },
  { path: 'INBOX.Sent', specialUse: '\\Sent' },
  { path: 'INBOX.Drafts', specialUse: '\\Drafts' },
  { path: 'INBOX.Trash', specialUse: '\\Trash' },
  { path: 'INBOX.Junk', specialUse: '\\Junk' },
  { path: 'INBOX.Facturen' },
  { path: 'Verzonden items' },
  { path: 'INBOX.Prullenbak' },
  { path: 'Archief' },
  { path: '[Gmail]', flags: new Set(['\\Noselect']) },
])
assert.deepEqual(mappen.map((m) => m.pad), ['INBOX', 'INBOX.Junk', 'INBOX.Facturen', 'Archief'], 'Inbox, Spam, factuurmappen, Archief; geen Verzonden, Concepten, Prullenbak of niet te openen mappen')
assert.equal(mappen[0].inbox, true)
assert.equal(leesMappen([]).length, 1, 'zonder lijst toch de Inbox')
assert.equal(leesMappen(Array.from({ length: 200 }, (_, i) => ({ path: `Map${i}` }))).length, 150, 'hoogstens 150 mappen')
{
  // Veel klantmappen die alfabetisch vóór Spam komen: Spam en Archive vallen nooit weg.
  const veel = [{ path: 'INBOX' }, ...Array.from({ length: 180 }, (_, i) => ({ path: `Belangrijke klanten.Klant ${i}` })), { path: 'Spam' }, { path: 'Archive', specialUse: '\\Archive' }, { path: 'Abonnementen' }]
  const pad = leesMappen(veel).map((m) => m.pad)
  assert.deepEqual(pad.slice(0, 4), ['INBOX', 'Spam', 'Abonnementen', 'Archive'])
  assert.equal(pad.length, 150)
}
assert.equal(scanSleutel('info@nextgenmedia.be', 'INBOX', true), 'info@nextgenmedia.be', 'de Inbox houdt haar oude bladwijzer')
assert.equal(scanSleutel('info@nextgenmedia.be', 'INBOX.Junk', false), 'info@nextgenmedia.be#INBOX.Junk')
assert.equal(mapNaam('INBOX.Junk'), 'Spam')
assert.equal(mapNaam('INBOX.Facturen'), 'Facturen')
assert.equal(mapNaam(null), null)

// ── invoices@ en facturen@ op elk eigen domein ──
assert.equal(viaInvoices('info@nextgensolutions.be', ['facturen@nextgensolutions.be'], ''), true)
assert.equal(viaInvoices('info@nextgenmedia.be', [], 'X-Original-To: invoice@nextgenagency.be\r\n'), true)
assert.equal(viaInvoices('info@nextgenmedia.be', ['bram@nextgenmedia.be'], ''), false)

// ── Twijfel: liever één te veel dan een factuur te weinig ──
const zeker = leesLezing('{"is_factuur": true, "zekerheid": 0.9, "leverancier": "Framer"}')
const half = leesLezing('{"is_factuur": true, "zekerheid": 0.45}')
const nee = leesLezing('{"is_factuur": false, "zekerheid": 0.9}')
const neeTwijfel = leesLezing('{"is_factuur": false, "zekerheid": 0.4}')
assert.equal(beslisPdf(zeker, 'Your invoice', 'inv.pdf').soort, 'factuur')
assert.equal(beslisPdf(half, 'Document', 'scan.pdf').soort, 'twijfel')
assert.equal(beslisPdf(nee, 'Factuur 12', 'factuur.pdf').soort, 'overslaan', 'de AI is zeker dat het geen factuur is')
assert.equal(beslisPdf(neeTwijfel, 'Factuur 12', 'factuur.pdf').soort, 'twijfel', 'onzeker en de naam lijkt een factuur')
assert.equal(beslisPdf(neeTwijfel, 'Offerte', 'offerte.pdf').soort, 'overslaan')
assert.equal(beslisPdf(null, 'Invoice #4', 'a.pdf').soort, 'twijfel')
assert.equal(beslisPdf(null, 'Brochure', 'brochure.pdf').soort, 'overslaan')
assert.match(beslisPdf(nee, null, null).reden, /90%/)

// ── Clearfacts-adres: enkel clearfacts.be ──
assert.equal(clearfactsAdres('Aankoop-1044961303@carmansaccountants.clearfacts.be'), 'aankoop-1044961303@carmansaccountants.clearfacts.be')
assert.equal(clearfactsAdres('aankoop@clearfacts.be'), 'aankoop@clearfacts.be')
assert.equal(clearfactsAdres('iemand@gmail.com'), null)
assert.equal(clearfactsAdres('aankoop@clearfacts.be.evil.com'), null)
assert.equal(clearfactsAdres('aankoop@nepclearfacts.be'), null)
assert.equal(clearfactsAdres(''), null)

// ── Instellingen lezen ──
const leeg = leesClearfacts(null)
assert.equal(leeg.bv.adres, null)
assert.equal(leeg.bv.aan, false)
const VANAF = '2026-12-10T15:00:00.000Z'
const inst: ClearfactsInstellingen = leesClearfacts({ bv: { adres: 'aankoop-1044961303@carmansaccountants.clearfacts.be', aan: true, vanaf: VANAF } })
assert.equal(inst.bv.aan, true)
assert.equal(inst.bv.belgisch, false)
assert.equal(inst.eenmanszaak.adres, null)
assert.equal(leesClearfacts({ bv: { adres: 'x@gmail.com', aan: true, vanaf: VANAF } }).bv.aan, false, 'geen geldig adres = nooit aan')
assert.equal(leesClearfacts({ bv: { adres: 'a@x.clearfacts.be', aan: true } }).bv.aan, false, 'zonder vanaf = niet aan')

// ── Belgische leverancier ──
assert.equal(isBelgischeLeverancier('BE 0123.456.789'), true)
assert.equal(isBelgischeLeverancier('BE1044961303'), true)
assert.equal(isBelgischeLeverancier('IE3668997OH'), false)
assert.equal(isBelgischeLeverancier(null), false)

// ── Wanneer naar Clearfacts ──
const basis: Parameters<typeof clearfactsStand>[0] = {
  status: 'te_verwerken', entiteit: 'bv', entiteit_bron: 'btw', ontvangen_op: '2026-12-11T09:00:00.000Z', twijfel: false, lees_fout: null,
  leverancier_btw: 'IE3668997OH', clearfacts_status: null, clearfacts_pogingen: 0,
}
assert.deepEqual(clearfactsStand(basis, inst), { kan: true, auto: true, reden: null }, 'BV, buitenlandse leverancier, na het aanzetten: vanzelf')
assert.equal(clearfactsStand({ ...basis, entiteit_bron: 'naam' }, inst).auto, true, 'NextGen Agency in de naam is zeker genoeg')
assert.equal(clearfactsStand({ ...basis, entiteit_bron: 'hand' }, inst).auto, true)
assert.equal(clearfactsStand({ ...basis, entiteit_bron: null }, inst).auto, false)
const be = clearfactsStand({ ...basis, leverancier_btw: 'BE0477472701' }, inst)
assert.equal(be.auto, false, 'Belgische leverancier: komt via Peppol')
assert.equal(be.kan, true, 'met de hand kan het wel')
assert.match(be.reden ?? '', /Peppol/)
assert.equal(clearfactsStand({ ...basis, leverancier_btw: 'BE0477472701' }, leesClearfacts({ bv: { adres: 'a@x.clearfacts.be', aan: true, vanaf: VANAF, belgisch: true } })).auto, true, 'tenzij aangezet')
assert.equal(clearfactsStand({ ...basis, twijfel: true }, inst).auto, false, 'twijfel nooit vanzelf')
assert.equal(clearfactsStand({ ...basis, lees_fout: 'De pdf kon niet gelezen worden.' }, inst).auto, false)
const oud = clearfactsStand({ ...basis, ontvangen_op: '2026-12-01T09:00:00.000Z' }, inst)
assert.deepEqual(oud, { kan: true, auto: false, reden: null }, 'van voor het aanzetten: enkel met de hand, zonder uitleg')
assert.equal(clearfactsStand({ ...basis, clearfacts_status: 'fout', clearfacts_pogingen: 2 }, inst).auto, true, 'na een fout opnieuw')
assert.equal(clearfactsStand({ ...basis, clearfacts_status: 'fout', clearfacts_pogingen: CLEARFACTS_MAX_POGINGEN }, inst).auto, false, 'na 5 keer niet meer vanzelf')
assert.equal(clearfactsStand({ ...basis, clearfacts_status: 'verstuurd' }, inst).kan, false, 'nooit twee keer')
assert.equal(clearfactsStand({ ...basis, status: 'verwerkt' }, inst).kan, false)
assert.equal(clearfactsStand({ ...basis, status: 'geen_factuur' }, inst).kan, false)
assert.deepEqual(clearfactsStand({ ...basis, entiteit: null, entiteit_bron: null }, inst), { kan: false, auto: false, reden: 'Kies eerst het bedrijf' })
const ez = clearfactsStand({ ...basis, entiteit: 'eenmanszaak' }, inst)
assert.equal(ez.kan, false, 'eenmanszaak zonder adres: nooit naar het adres van de BV')
assert.match(ez.reden ?? '', /eenmanszaak/)
assert.equal(clearfactsStand(basis, leesClearfacts({ bv: { adres: 'a@x.clearfacts.be', aan: false } })).auto, false, 'automatisch uit')
assert.equal(clearfactsStand(basis, leesClearfacts({ bv: { adres: 'a@x.clearfacts.be', aan: false } })).kan, true)

// ── De mail ──
const mail = clearfactsMail({ leverancier: 'Framer', factuurnummer: 'INV-12', factuurdatum: '2026-12-01', bedrag_incl: 18, munt: 'EUR', creditnota: false, entiteit: 'bv', omschrijving: 'Framer Pro' } as Pick<AankoopFactuur, 'leverancier' | 'factuurnummer' | 'factuurdatum' | 'bedrag_incl' | 'munt' | 'creditnota' | 'entiteit' | 'omschrijving'>)
assert.equal(mail.onderwerp, 'Aankoopfactuur Framer INV-12')
assert.match(mail.tekst, /NextGen Agency BV/)
assert.match(mail.tekst, /Nummer: INV-12/)
assert.equal(clearfactsMail({ leverancier: 'X', factuurnummer: null, factuurdatum: null, bedrag_incl: null, munt: null, creditnota: true, entiteit: 'bv', omschrijving: null }).onderwerp, 'Creditnota X')

// ── invoices@ en legal@ ──
assert.equal(isFactuurMailbox('invoices@nextgenmedia.be'), true)
assert.equal(isFactuurMailbox('legal@nextgenmedia.be'), true)
assert.equal(isFactuurMailbox('Legal@NextGenMedia.be '), true)
assert.equal(isFactuurMailbox('bram@nextgenmedia.be'), false)
assert.equal(isGevoeligeMailbox('legal@nextgenmedia.be'), true)
assert.equal(isGevoeligeMailbox('invoices@nextgenmedia.be'), false)
assert.equal(isGevoeligeMailbox('info@nextgenmedia.be'), false)
// legal@: enkel openen als onderwerp of pdf-naam op een factuur lijkt
assert.equal(magGevoeligOpenen('Ereloonstaat december 2026', []), true)
assert.equal(magGevoeligOpenen('Uw dossier', ['Factuur 2026-118.pdf']), true)
assert.equal(magGevoeligOpenen('Kostenstaat', []), true)
assert.equal(magGevoeligOpenen('Provisienota dossier 12', []), true)
assert.equal(magGevoeligOpenen('Ontwerp aandeelhoudersovereenkomst', ['Overeenkomst v3.pdf']), false)
assert.equal(magGevoeligOpenen('Contract Falcomotive', ['contract.pdf']), false)
assert.equal(magGevoeligOpenen(null, []), false)
// pdf-namen uit de bodystructure, zonder de mail op te halen
const structuur = { type: 'multipart/mixed', childNodes: [
  { type: 'text/plain' },
  { type: 'application/pdf', dispositionParameters: { filename: 'Factuur 12.pdf' } },
  { type: 'application/octet-stream', parameters: { name: 'bijlage.PDF' } },
  { type: 'image/png', dispositionParameters: { filename: 'logo.png' } },
] }
assert.deepEqual(pdfNamen(structuur), ['Factuur 12.pdf', 'bijlage.PDF'])
assert.deepEqual(pdfNamen(null), [])
// Koppelen in Vercel: enkel namen van variabelen, nooit waarden
assert.equal(koppelVariabelen('invoices@nextgenmedia.be'), 'IMAP_FACTUREN_USER en IMAP_FACTUREN_PASSWORD')
assert.equal(koppelVariabelen('legal@nextgenmedia.be'), 'IMAP_LEGAL_USER en IMAP_LEGAL_PASSWORD')
assert.equal(koppelVariabelen('info@nextgenmedia.be'), null)
// Een tikfout in Vercel opent nooit een andere mailbox
{
  const oud = { ...process.env }
  process.env.IMAP_HOST = 'mail.voorbeeld.test'
  process.env.IMAP_USER = ''; process.env.IMAP_PASSWORD = ''
  process.env.IMAP_LEGAL_USER = 'legal@nextgenmedia.be'; process.env.IMAP_LEGAL_PASSWORD = 'x'
  process.env.IMAP_FACTUREN_USER = 'marco@nextgenmedia.be'; process.env.IMAP_FACTUREN_PASSWORD = 'x'
  const lijst = factuurMailboxen(isFactuurMailbox).map((m) => m.gebruiker)
  assert.deepEqual(lijst, ['legal@nextgenmedia.be'])
  process.env.IMAP_FACTUREN_USER = 'invoices@nextgenmedia.be'
  assert.deepEqual(factuurMailboxen(isFactuurMailbox).map((m) => m.gebruiker).sort(), ['invoices@nextgenmedia.be', 'legal@nextgenmedia.be'])
  for (const k of Object.keys(process.env)) if (!(k in oud)) delete process.env[k]
  Object.assign(process.env, oud)
}


// ── Geweigerde aanmelding: niet elke 10 minuten opnieuw ──
{
  const nu = Date.parse('2026-12-11T12:00:00Z')
  const geweigerd = { fout: 'Aanmelden geweigerd: kijk de gebruikersnaam en het wachtwoord na.', laatst_gelezen_op: '2026-12-11T11:50:00Z', geweigerd_versie: 'dpl_a' }
  assert.equal(wachtNaWeigering(geweigerd, 'dpl_a', nu), true, 'zelfde versie, tien minuten later: wachten')
  assert.equal(wachtNaWeigering(geweigerd, 'dpl_b', nu), false, 'nieuwe versie (nieuw wachtwoord): meteen opnieuw')
  assert.equal(wachtNaWeigering(geweigerd, 'dpl_a', Date.parse('2026-12-11T11:50:00Z') + WEIGERING_WACHT_MS + 1), false, 'na zes uur: opnieuw proberen')
  assert.equal(wachtNaWeigering({ ...geweigerd, fout: 'Verbinding verbroken' }, 'dpl_a', nu), false, 'een andere fout: gewoon opnieuw')
  assert.equal(wachtNaWeigering({ ...geweigerd, fout: null }, 'dpl_a', nu), false, 'geen fout: lezen')
  assert.equal(wachtNaWeigering({ ...geweigerd, geweigerd_versie: null }, 'dpl_a', nu), false, 'zonder kolom of versie: zoals vroeger')
  assert.equal(wachtNaWeigering(geweigerd, '', nu), false, 'versie onbekend: zoals vroeger')
  assert.equal(wachtNaWeigering(null, 'dpl_a', nu), false, 'nog nooit gelezen')
}

console.log('aankoopfacturen-clearfacts: alle tests geslaagd')
