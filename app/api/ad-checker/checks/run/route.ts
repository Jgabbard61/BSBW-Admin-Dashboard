export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { runWeeklyCheck } from '@/lib/ad-checker/weeklyCheck'

// Manual trigger from the dashboard. Runs synchronously - fine for the expected
// scale (tens to a few hundred publishers); if that grows significantly, move
// this to a background queue instead of an inline API-route execution.
export async function POST() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const summary = await runWeeklyCheck('manual')
    return NextResponse.json({ summary })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 })
  }
}
