export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { adCheckerPrisma } from '@/lib/ad-checker/db'
import { z } from 'zod'

/**
 * Called by qa-backend once a vendor is fully onboarded, ONLY when they provided a
 * creative and/or lander URL during application (both are optional — most call
 * centers don't have one, and that must never block onboarding). Idempotent: keyed
 * on bsbwVendorId so re-running onboarding for the same vendor updates the same Ad
 * Checker Publisher row instead of creating duplicates.
 */
const ensureSchema = z.object({
  bsbwVendorId: z.string().min(1),
  companyName: z.string().min(1),
  website: z.string().nullable().optional(),
  creativeUrl: z.string().nullable().optional(),
  landerUrl: z.string().nullable().optional(),
})

export async function POST(req: Request) {
  // Auth: either the shared ingest key (server-to-server, from qa-backend) or a dashboard session.
  const key = req.headers.get('x-adchecker-ingest-key')
  let authed = false
  if (key && process.env.ADCHECKER_INGEST_KEY && key === process.env.ADCHECKER_INGEST_KEY) authed = true
  if (!authed) {
    const session = await getServerSession(authOptions)
    if (session) authed = true
  }
  if (!authed) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const parsed = ensureSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const { bsbwVendorId, companyName, website, creativeUrl, landerUrl } = parsed.data

  if (!creativeUrl && !landerUrl) {
    // Nothing to forward — this vendor didn't provide either, which is fine and
    // expected. Don't create an empty Publisher row for every onboarded vendor.
    return NextResponse.json({ skipped: 'No creative or lander URL provided' })
  }

  const existing = await adCheckerPrisma.publisher.findFirst({
    where: { otherIdentifiers: { path: ['bsbwVendorId'], equals: bsbwVendorId } },
  })

  const data = {
    name: companyName,
    companyName,
    website: website || undefined,
    otherIdentifiers: { bsbwVendorId },
    selfReportedCreativeUrl: creativeUrl || null,
    selfReportedLanderUrl: landerUrl || null,
  }

  const publisher = existing
    ? await adCheckerPrisma.publisher.update({ where: { id: existing.id }, data })
    : await adCheckerPrisma.publisher.create({ data })

  return NextResponse.json({ publisher, created: !existing })
}
