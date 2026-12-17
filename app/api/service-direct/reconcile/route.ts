export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { runServiceDirectReconciliation } from '@/lib/service-direct-reconcile'

// Manual-only by design: this is triggered exclusively from the "Run Now"
// button on the ServiceDirect Reconciliation page — deliberately no automatic
// nightly schedule, so a correction run only ever happens when someone chooses
// to kick it off and is watching the results.
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const summary = await runServiceDirectReconciliation()
    return NextResponse.json(summary, { status: summary.ok ? 200 : 502 })
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message ?? 'Unknown error' }, { status: 500 })
  }
}
