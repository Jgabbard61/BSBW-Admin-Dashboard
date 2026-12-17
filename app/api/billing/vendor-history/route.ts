export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { parseBillingCycle, getMostRecentEndedPeriodForCycle, getMostRecentEndedMonth, DEFAULT_NET_TERMS_DAYS } from '@/lib/billing-dues'
import { fetchMojaCallsByPeriod, summarizeRecords } from '@/lib/billing-history'

const HISTORY_PERIODS = 12
const TD_BASE_URL = `https://${process.env.TD_SUBDOMAIN || 'bsbwinc'}.trackdrive.com/api/v1`

function getAuthHeader(): string {
  const pub = process.env.TD_PUBLIC_KEY || ''
  const prv = process.env.TD_PRIVATE_KEY || ''
  const encoded = Buffer.from(`${pub}:${prv}`).toString('base64')
  return `Basic ${encoded}`
}

function formatTDDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
}

interface CallRow {
  created_at: string
  traffic_source_payout: number
  payout: number
  revenue: number
  buyer_revenue: number
}

// One paginated pass over a single vendor's converted calls, across the WHOLE
// 12-period window — NOT re-fetched per period. Doing this once (instead of once
// per period, as an earlier version did via 12 parallel self-fetches to
// /api/billing/report) avoids 12x redundant TrackDrive pulls and the timeout/
// connection failures that caused "Failed to load vendor history" in production.
async function fetchAllConvertedCalls(trafficSourceId: string, from: Date, to: Date): Promise<CallRow[]> {
  const allCalls: CallRow[] = []
  let page = 1
  const perPage = 250

  while (true) {
    const url = new URL(`${TD_BASE_URL}/calls`)
    url.searchParams.set('per_page', String(perPage))
    url.searchParams.set('page', String(page))
    url.searchParams.set('buyer_converted', 'true')
    url.searchParams.set('root', 'false')
    url.searchParams.set('traffic_source_id', trafficSourceId)
    url.searchParams.set('created_at_from', formatTDDate(from))
    url.searchParams.set('created_at_to', formatTDDate(to))
    url.searchParams.set('time_zone', 'UTC')
    url.searchParams.set('columns', 'created_at,traffic_source_payout,payout,revenue,buyer_revenue')

    const res = await fetch(url.toString(), {
      headers: { 'Authorization': getAuthHeader(), 'Accept': 'application/json' },
      cache: 'no-store',
    })
    if (!res.ok) {
      console.error(`TD API error (vendor-history): ${res.status}`)
      break
    }
    const calls = await res.json()
    if (!calls || !Array.isArray(calls) || calls.length === 0) break
    allCalls.push(...calls)
    if (calls.length < perPage) break
    page++
    if (page > 30) break // Safety: max 7500 calls
  }
  return allCalls
}

/** Walks N periods backward from the most recently ended one, contiguous (each
 * period's end = the next older period's start minus 1ms) — same stepping logic as
 * the "next period" preview in Notifications, just run in reverse. */
function walkPeriodsBackward(
  periodDays: number,
  netDays: number,
  anchorDate: Date | null,
  count: number,
): Array<{ start: Date; end: Date; dueDate: Date }> {
  const periods: Array<{ start: Date; end: Date; dueDate: Date }> = []
  let cursor = periodDays === 30
    ? getMostRecentEndedMonth()
    : getMostRecentEndedPeriodForCycle(periodDays, new Date(), anchorDate)

  for (let i = 0; i < count; i++) {
    const dueDate = new Date(cursor.end.getTime() + netDays * 86400000)
    periods.push({ start: cursor.start, end: cursor.end, dueDate })

    const prevEnd = new Date(cursor.start.getTime() - 1)
    const prevStart = periodDays === 30
      ? new Date(Date.UTC(prevEnd.getUTCFullYear(), prevEnd.getUTCMonth(), 1))
      : new Date(prevEnd.getTime() - (periodDays - 1) * 86400000)
    cursor = { start: prevStart, end: prevEnd }
  }
  return periods
}

const round2 = (n: number) => Math.round(n * 100) / 100

// GET /api/billing/vendor-history?vendorId=X — the last 12 periods for this vendor,
// each with the real owed amount and whatever payment record exists for it. Fetches
// TrackDrive/Moja call data ONCE for the whole 12-period span (not once per period),
// then buckets locally — never re-derives a dollar amount from anything other than
// the same raw call fields the Billing tab's own per-vendor report reads.
export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const vendorId = searchParams.get('vendorId')
    if (!vendorId) return NextResponse.json({ error: 'vendorId is required' }, { status: 400 })

    const vendor = await prisma.vendor_profile.findUnique({
      where: { id: vendorId },
      select: { id: true, company_name: true, td_source_id: true, moja_publisher_id: true },
    })
    if (!vendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 })

    const nowMs = Date.now()
    const ios = await prisma.insertion_order.findMany({
      where: { vendor_id: vendorId, counter_signed_at: { not: null } },
      select: { billing_cycle: true, effective_date: true, expiry_date: true },
    })
    const currentlyEffective = ios.filter(
      (io) =>
        (!io.effective_date || io.effective_date.getTime() <= nowMs) &&
        (!io.expiry_date || io.expiry_date.getTime() > nowMs),
    )
    currentlyEffective.sort((a, b) => (b.effective_date?.getTime() ?? -Infinity) - (a.effective_date?.getTime() ?? -Infinity))
    const contract = currentlyEffective[0]
      ? { ...parseBillingCycle(currentlyEffective[0].billing_cycle), anchorDate: currentlyEffective[0].effective_date }
      : null

    const periodDays = contract?.periodDays ?? 30
    const netDays = contract?.netDays ?? DEFAULT_NET_TERMS_DAYS
    const anchorDate = periodDays !== 30 ? contract?.anchorDate ?? null : null

    const ended = walkPeriodsBackward(periodDays, netDays, anchorDate, HISTORY_PERIODS)
    // Prepend the in-progress period (month-to-date for monthly vendors) — Moja traffic
    // only started in Sep 2026, so without it most vendors showed nothing at all.
    const curStart = new Date(ended[0].end.getTime() + 1)
    const curEnd = periodDays === 30
      ? new Date(Date.UTC(curStart.getUTCFullYear(), curStart.getUTCMonth() + 1, 1) - 1)
      : new Date(curStart.getTime() + periodDays * 86400000 - 1)
    const periods = [
      { start: curStart, end: curEnd, dueDate: new Date(curEnd.getTime() + netDays * 86400000), current: true },
      ...ended.map((p) => ({ ...p, current: false })),
    ]
    const windowStart = periods[periods.length - 1].start
    const windowEnd = periods[0].end
    const now = new Date()

    // Moja has no server-side publisher filter, so each pull is company-wide; it is done
    // one period at a time so no period is truncated by the 10k raw-call page cap.
    const [tdCalls, mojaCallsRaw, paymentRecords] = await Promise.all([
      vendor.td_source_id ? fetchAllConvertedCalls(String(vendor.td_source_id), windowStart, ended[0].end) : Promise.resolve([] as CallRow[]),
      vendor.moja_publisher_id
        ? fetchMojaCallsByPeriod(periods.map((p) => ({ start: p.start, end: p.current ? now : p.end })))
        : Promise.resolve([]),
      prisma.vendor_payment_record.findMany({
        where: { vendor_id: vendorId, period_start: { gte: windowStart }, period_end: { lte: windowEnd } },
      }),
    ])
    const mojaCalls: CallRow[] = vendor.moja_publisher_id
      ? mojaCallsRaw.filter((c) => c.traffic_source_id === vendor.moja_publisher_id)
      : []
    const allCalls = [...tdCalls, ...mojaCalls]

    const results = periods.map(({ start, end, dueDate, current }) => {
      const inRange = allCalls.filter((c) => {
        const t = new Date(c.created_at).getTime()
        return t >= start.getTime() && t <= end.getTime()
      })
      const totalPayout = round2(
        inRange.reduce((sum, c) => sum + (parseFloat(String(c.traffic_source_payout)) || parseFloat(String(c.payout)) || 0), 0),
      )
      const record = summarizeRecords(paymentRecords, start, end)

      return {
        periodStart: start.toISOString().split('T')[0],
        periodEnd: end.toISOString().split('T')[0],
        dueDate: dueDate.toISOString().split('T')[0],
        current,
        calls: inRange.length,
        totalPayout,
        status: record?.status ?? (totalPayout > 0.005 ? (current ? 'in_progress' : 'unpaid') : 'none'),
        paidAmount: record ? record.amount : null,
        paidAt: record?.paidAt ?? null,
        paidMethod: record?.paidMethod ?? null,
      }
    })

    return NextResponse.json({
      vendor: { id: vendor.id, companyName: vendor.company_name },
      billingCycleRaw: currentlyEffective[0]?.billing_cycle ?? null,
      periods: results,
    })
  } catch (error: any) {
    console.error('Vendor history error:', error)
    return NextResponse.json({ error: 'Failed to load vendor history' }, { status: 500 })
  }
}
