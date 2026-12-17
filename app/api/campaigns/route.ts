export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/campaigns — every campaign (Moja-synced or not), for the admin
// Campaigns tab. Includes campaigns Moja currently reports inactive (moja_live
// false) so staff can still see/edit them, unlike the vendor-facing feed which
// only shows active+live ones.
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const campaigns = await prisma.campaign.findMany({
      orderBy: [{ moja_live: 'desc' }, { name: 'asc' }],
    })
    const serialized = campaigns.map((c) => ({ ...c, payout: c.payout?.toString?.() ?? '0' }))
    return NextResponse.json({ campaigns: serialized })
  } catch (error: any) {
    console.error('Campaigns list error:', error)
    return NextResponse.json({ error: 'Failed to load campaigns' }, { status: 500 })
  }
}
