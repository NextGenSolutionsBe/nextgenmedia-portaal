// Een pdf om te tekenen moet je op een gsm kunnen vergroten en ermee kunnen scrollen. Enkel wat je kan verslepen, houdt de vinger vast.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SCHERMEN = ['components/esign/pdf-vakken.tsx', 'app/admin/contracts/[id]/tegentekenen/tegenteken-scherm.tsx', 'app/admin/contracts/[id]/setup/field-overlay-editor.tsx']

test('de laag over de pdf laat vegen en knijpen toe, een vak dat je versleept niet', () => {
  for (const s of SCHERMEN) {
    const bron = readFileSync(s, 'utf8')
    assert.doesNotMatch(bron, /touchAction: 'none'/, s)
    const vakken = [...bron.matchAll(/cursor-move[^`"']*/g)].map((m) => m[0])
    assert.ok(vakken.length, s)
    for (const v of vakken) assert.match(v, /touch-none/, `${s}: ${v}`)
  }
})
