export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getMojaLiveOverview, MojaLiveOverview } from '@/lib/moja'

function emptyOverview(): MojaLiveOverview {
  return {
    rtbs: [],
    buyers: [],
    summary: {
      activeRtbs: 0,
      pausedRtbs: 0,
      totalRtbs: 0,
      activeBuyers: 0,
      totalBuyers: 0,
      liveCalls: 0,
    },
    updatedAt: new Date().toISOString(),
  }
}

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const overview = await getMojaLiveOverview()
    return NextResponse.json({ ok: true, ...overview })
  } catch (err) {
    console.error('[api/moja/live] failed to load Moja live overview:', err)
    // Graceful degradation: never break the dashboard if Moja is unreachable.
    return NextResponse.json({ ok: false, ...emptyOverview() })
  }
}
