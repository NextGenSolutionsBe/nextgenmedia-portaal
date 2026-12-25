import { type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'

export async function middleware(request: NextRequest) {
  return await updateSession(request)
}

// LET OP — deze bestandstypes moeten buiten de middleware blijven.
// Resend haalt de brochure en de handtekening zélf op via een publieke URL,
// zonder cookies. Loopt zo'n verzoek door de middleware, dan krijgt Resend een
// omleiding naar /login en plakt hij de INLOGPAGINA als bijlage in de mail —
// wat bij de ontvanger aankomt als een "beschadigde pdf". Vandaar ook .pdf.
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|pdf|ico|webmanifest|txt|xml|mjs)$).*)',
    // Onder de routes van de app (api, admin, portal, kantoor, partner, team, remote en de
    // publieke links) staan geen statische bestanden: daar loopt de middleware ALTIJD,
    // ook als een adres op .pdf of .png eindigt (bv. /api/admin/x/abc.pdf als id).
    // Anders kwam zo'n verzoek zonder middleware binnen, en dan haalt niemand de
    // x-ngm-headers weg die de guards vertrouwen. De bestanden in public/ (brochures,
    // handtekeningen, logo's) blijven erbuiten.
    '/api/:path*',
    '/admin/:path*',
    '/portal/:path*',
    '/kantoor/:path*',
    '/partner/:path*',
    '/team/:path*',
    '/sign/:path*',
    '/document/:path*',
    '/offerte/:path*',
    '/factuur/:path*',
    '/rapport/:path*',
    '/shoot/:path*',
    '/welkom/:path*',
    '/f/:path*',
    '/boeken/:path*',
    '/afspraak/:path*',
    '/remote/:path*',
  ],
}
