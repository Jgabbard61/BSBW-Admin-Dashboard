export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { syncCampaignsFromMoja } from '@/lib/moja'

// POST /api/campaigns/sync — pulls fresh name/payout/live-status from Moja into
// the local campaign table on demand (the Campaigns tab's "Refresh" button).
// One-directional: reads Moja, writes local DB, never writes back to Moja.
// Never touches admin-owned fields (industry/call_type/concurrency_cap/etc).
export async function POST() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const result = await syncCampaignsFromMoja()
    if (!result.ok) {
      return NextResponse.json({ error: `Could not reach Moja: ${result.error ?? 'unknown error'}. Nothing was changed.` }, { status: 502 })
    }
    return NextResponse.json(result)
  } catch (error: any) {
    console.error('Campaign sync error:', error)
    return NextResponse.json({ error: 'Failed to sync with Moja' }, { status: 500 })
  }
}
