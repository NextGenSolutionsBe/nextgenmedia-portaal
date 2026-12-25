// Een mail die vertrok moet ook op het rapport, de workflow of de kaart komen. Lukt dat laatste niet, dan zegt het
// venster dat, en nog eens versturen doet enkel die stap opnieuw: de server kent de sleutel en stuurt geen tweede mail.
// Draaien: npx tsx --test tests/mail-noteren.test.ts
import { open, server, vragen, nep } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

nep['@/lib/supabase/client'] = { createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }

const RAPPORT = '11111111-1111-4111-8111-111111111111', WORKFLOW = '22222222-2222-4222-8222-222222222222', KAART = '33333333-3333-4333-8333-333333333333'
const adres = ['klant', 'proef.test'].join('@')

const soorten = [
  { naam: 'sparrapport', context: { type: 'sparrapport' as const, rapportId: RAPPORT }, stap: '/api/admin/meetings/sparrapport', actie: 'verstuurd' },
  { naam: 'video van een workflow', context: { type: 'ngs_workflow' as const, workflowId: WORKFLOW }, stap: '/api/admin/nextgensolutions/levering', actie: 'wf.video_gestuurd' },
  { naam: 'opvolgmail van een kaart', context: { type: 'project' as const, opdrachtId: KAART }, stap: `/api/admin/opdrachten/${KAART}/mail`, actie: 'verstuurd' },
]

for (const s of soorten) {
  test(`${s.naam}: de stap na de mail mislukt, het venster zegt het en opnieuw versturen doet enkel die stap over`, async () => {
    let stuk = true
    vragen.length = 0
    server.antwoord = (v) => {
      if (v.url === '/api/admin/email/send') return { ok: true, id: '44444444-4444-4444-8444-444444444444' }
      if (v.url === s.stap && v.body?.actie === s.actie) return stuk ? new Error('De databank reageert even niet.') : { ok: true }
      return {
        aan: adres, onderwerp: 'Je verslag', tekst: 'Dag Karel,\n\nHier is het.', knop: 'Bekijken', link: 'https://proef.test/x', client_id: null, templates: [], merk: 'nextgenmedia',
        adressen: { contract: null, offerte: null, klant: adres }, contract_id: null, standaard: 'eigen',
        voorstellen: [{ kind: 'eigen', naam: 'Eigen mail', onderwerp: 'Je project', tekst: 'Dag Karel,\n\nHoe staat het?', knop: '', link: '' }],
      }
    }
    const { MailDialog } = await import('@/components/admin/mail-composer')
    let gemeld = 0
    const scherm = await open(React.createElement(MailDialog, { context: s.context, onClose: () => {}, onSent: () => { gemeld++ } } as never))
    const verstuur = async () => { await scherm.klik('Mail versturen'); await scherm.rust() }
    await verstuur()
    assert.match(scherm.tekst(), /De mail is vertrokken, maar de app kon dat nog niet noteren/)
    assert.equal(gemeld, 0, 'het venster zegt nog niet dat alles gelukt is')
    stuk = false
    await verstuur()
    assert.match(scherm.tekst(), /Mail verstuurd naar/)
    assert.equal(gemeld, 1)
    const mails = vragen.filter((v) => v.url === '/api/admin/email/send')
    assert.equal(mails.length, 2)
    assert.ok(mails[0].body.verzend_sleutel && mails[0].body.verzend_sleutel === mails[1].body.verzend_sleutel, 'dezelfde sleutel, dus de server stuurt niet opnieuw')
  })
}
