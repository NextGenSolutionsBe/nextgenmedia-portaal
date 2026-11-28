import { NextRequest } from 'next/server'
import { doorverwijzingGET, doorverwijzingPOST } from '@/lib/sales/doorverwijzing-api'

export const dynamic = 'force-dynamic'

/** Wie ons aanraadde bij een deal van NextGenSolutions (bron Doorverwezen). Zie lib/sales/doorverwijzing-api.ts. */
export const GET = (req: NextRequest) => doorverwijzingGET(req)
export const POST = (req: NextRequest) => doorverwijzingPOST(req)
