// Bestanden en links bij een taak in de agenda (1 dec 2026).
//   npx tsx tests/agenda-bijlagen.test.ts
import assert from 'node:assert/strict'
import { leesLink, linkNaam, linkTitel, isBeeld, magBestand, linkUitPlaksel } from '../lib/agenda/bijlagen'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('links: enkel http(s), www en een kaal domein worden https', () => {
  assert.equal(leesLink('https://drive.google.com/file/d/abc'), 'https://drive.google.com/file/d/abc')
  assert.equal(leesLink('www.voorbeeld.be/pagina'), 'https://www.voorbeeld.be/pagina')
  assert.equal(leesLink('voorbeeld.be'), 'https://voorbeeld.be/')
  assert.equal(leesLink('http://voorbeeld.be'), 'http://voorbeeld.be/')
  assert.equal(leesLink('javascript:alert(1)'), null)
  assert.equal(leesLink('data:text/html,<b>x</b>'), null)
  assert.equal(leesLink('ftp://voorbeeld.be'), null)
  assert.equal(leesLink('https://gebruiker:geheim@voorbeeld.be'), null)
  assert.equal(leesLink('https://localhost'), null)
  assert.equal(leesLink('twee woorden.be'), null)
  assert.equal(leesLink(''), null)
  assert.equal(leesLink(undefined), null)
})

test('naam van een link: eigen titel, anders het domein zonder www', () => {
  assert.equal(linkNaam('https://www.figma.com/file/x'), 'figma.com')
  assert.equal(linkTitel('https://www.figma.com/file/x', '  Ontwerp   v2 '), 'Ontwerp v2')
  assert.equal(linkTitel('https://wetransfer.com/x', ''), 'wetransfer.com')
})

test('foto als voorbeeld: png, jpg, webp …; heic en pdf niet', () => {
  assert.ok(isBeeld({ naam: 'scherm.PNG', type: null }))
  assert.ok(isBeeld({ naam: 'x', type: 'image/jpeg' }))
  assert.ok(!isBeeld({ naam: 'foto.heic', type: 'image/heic' }))
  assert.ok(!isBeeld({ naam: 'offerte.pdf', type: 'application/pdf' }))
})

test('bestanden: geen programma\'s of webpagina\'s, niet leeg, hoogstens 50 MB', () => {
  assert.equal(magBestand({ name: 'offerte.pdf', size: 1000 }), null)
  assert.equal(magBestand({ name: 'logo.png', size: 1000 }), null)
  assert.match(String(magBestand({ name: 'setup.exe', size: 1000 })), /programma/)
  assert.match(String(magBestand({ name: 'pagina.html', size: 1000 })), /webpagina/)
  assert.match(String(magBestand({ name: 'leeg.txt', size: 0 })), /Leeg/)
  assert.match(String(magBestand({ name: 'groot.mov', size: 51 * 1024 * 1024 })), /50 MB/)
})

test('plakken: enkel een losse link wordt een link', () => {
  assert.equal(linkUitPlaksel(' https://voorbeeld.be/x '), 'https://voorbeeld.be/x')
  assert.equal(linkUitPlaksel('www.voorbeeld.be'), 'https://www.voorbeeld.be/')
  assert.equal(linkUitPlaksel('kijk eens naar https://voorbeeld.be'), null)
  assert.equal(linkUitPlaksel('gewone tekst'), null)
})

console.log(`\n${n} tests geslaagd`)
