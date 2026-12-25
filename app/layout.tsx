import type { Metadata } from 'next'
import { Archivo, JetBrains_Mono } from 'next/font/google'
import './globals.css'
import { VOORLAAD_SCRIPT } from '@/lib/snel-laden-regels'
import { THEMA_SCRIPT } from '@/lib/thema/schakelaar'
import { Vangnetten } from '@/components/vangnetten'

// Huisstijl NextGen Agency (23 nov 2026): Archivo voor alle tekst (titels in
// Archivo Bold, zoals het logo), JetBrains Mono voor labels en ondertitels
// (font-mono, .label-mono). Via next/font zelf-gehost: geen render-blokkerende
// Google-request en geen font-flikkering. Zie ook de font-stack in
// tailwind.config.ts: die is bewust zo geschreven dat er NOOIT een serif kan
// verschijnen als een variabele wegvalt.
const archivo = Archivo({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-sans',
  display: 'swap',
})
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'NextGen Agency',
  description: 'Werkomgeving van NextGen Agency, met NextGenMedia en NextGenSolutions',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: het thema-script zet data-thema op <html> vóór React er is.
    <html lang="nl" className={`${archivo.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      {/* Dag of nacht (lib/thema/schakelaar.ts) eerst, dan snel laden: de gegevens van de pagina
          vertrekken al terwijl de HTML binnenkomt (lib/snel-laden.ts). */}
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEMA_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: VOORLAAD_SCRIPT }} />
      </head>
      <body><Vangnetten />{children}</body>
    </html>
  )
}
