export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { computeBuyerDues, computeVendorDues } from '@/lib/billing-dues'
import { computeAllBuyersReport, computeAllVendorsReport } from '@/lib/billing-reports'

// GET /api/billing/dues — buyer invoices AND vendor payouts due soon or overdue (see
// lib/billing-dues.ts). Auth: either a valid dashboard session, or the shared scheduler
// key (same pattern as /api/loss-monitor/run) so qa-backend's daily scheduler can call
// this to build the proactive Telegram notification without a dashboard session.
//
// Both buyer and vendor dues need the real revenue/payout numbers that only
// computeAllBuyersReport/computeAllVendorsReport compute (lib/billing-reports.ts —
// the same logic the all-buyers-report/all-vendors-report endpoints themselves call).
// That used to require a dashboard session to forward as a cookie when this called
// those endpoints over HTTP; now that it's an in-process function call, the full
// buyer+vendor list is available on BOTH auth paths, including the scheduler's
// shared-key path with no session at all.
export async function GET(req: Request) {
  const url = new URL(req.url)
  const key = req.headers.get('x-billing-dues-key') || url.searchParams.get('key')
  let authed = false
  if (key && process.env.BILLING_DUES_KEY && key === process.env.BILLING_DUES_KEY) authed = true
  if (!authed) {
    const session = await getServerSession(authOptions)
    if (session) authed = true
  }
  if (!authed) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const buyerDues = await computeBuyerDues(new Date(), computeAllBuyersReport)
    const vendorDues = await computeVendorDues(new Date(), computeAllVendorsReport)

    return NextResponse.json({ buyerDues, vendorDues })
  } catch (error: any) {
    console.error('Billing dues error:', error)
    return NextResponse.json({ error: 'Failed to compute dues' }, { status: 500 })
  }
}
