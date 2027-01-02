/**
 * Een document openen bewaart niets. De editor zet bij het openen of je mag typen (setEditable); met een melding erbij
 * telde dat als een wijziging en werd het document bewaard onder de naam van wie het enkel opende.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'

test('setEditable zonder melding verandert niets aan het document, een echte wijziging meldt zich wel', () => {
  let meldingen = 0
  const e = new Editor({ element: null, editable: true, extensions: [StarterKit], content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Afspraken' }] }] }, onUpdate: () => { meldingen++ } })
  e.setEditable(true, false)
  assert.equal(meldingen, 0)
  e.commands.insertContent({ type: 'text', text: 'Nieuw' })
  assert.equal(meldingen, 1)
  e.destroy()
})

test('de editor van een document gebruikt setEditable enkel zonder melding', () => {
  const bron = readFileSync('app/admin/agenda/rijke-editor.tsx', 'utf8')
  const keren = [...bron.matchAll(/setEditable\(([^)]*)\)/g)].map((m) => m[1].replace(/\s/g, ''))
  assert.deepEqual(keren, ['mag,false'])
})
