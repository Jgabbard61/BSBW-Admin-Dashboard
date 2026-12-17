export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getMostRecentEndedMonth, computeDueDate, DEFAULT_NET_TERMS_DAYS } from '@/lib/billing-dues'
import { buyerParentKey } from '@/lib/billing-utils'
import { fetchMojaCallsByPeriod, summarizeRecords, type HistoryPeriod } from '@/lib/billing-history'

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
  id?: number | string
  created_at: string
  buyer: string
  buyer_id: number | string
  payout: number
  traffic_source_payout: number
  revenue: number
  buyer_revenue: number
}

// One paginated pass over ALL converted calls (no buyer filter — TD has none),
// across the WHOLE 12-period window — NOT re-fetched per period. An earlier version
// made 12 parallel self-fetches to the heavy, full-company /api/billing/all-buyers-report
// (itself a full TD + full Moja pull every call) — that's the production failure mode
// this avoids: one pull, bucketed locally, instead of 12 redundant company-wide pulls.
async function fetchAllConvertedCalls(from: Date, to: Date): Promise<CallRow[]> {
  const allCalls: CallRow[] = []
  const perPage = 250
  const batch = 4 // pages fetched in parallel — a 12-month TD window is ~25 pages

  const fetchPage = async (page: number): Promise<CallRow[] | null> => {
    const url = new URL(`${TD_BASE_URL}/calls`)
    url.searchParams.set('per_page', String(perPage))
    url.searchParams.set('page', String(page))
    url.searchParams.set('buyer_converted', 'true')
    url.searchParams.set('root', 'false')
    url.searchParams.set('created_at_from', formatTDDate(from))
    url.searchParams.set('created_at_to', formatTDDate(to))
    url.searchParams.set('time_zone', 'UTC')
    url.searchParams.set('columns', 'id,created_at,buyer,buyer_id,payout,traffic_source_payout,revenue,buyer_revenue')
    const res = await fetch(url.toString(), {
      headers: { 'Authorization': getAuthHeader(), 'Accept': 'application/json' },
      cache: 'no-store',
    })
    if (!res.ok) {
      console.error(`TD API error (buyer-history): ${res.status}`)
      return null
    }
    const calls = await res.json()
    return Array.isArray(calls) ? calls : (calls?.calls || [])
  }

  for (let first = 1; first <= 40; first += batch) {
    const pages = await Promise.all(Array.from({ length: batch }, (_, i) => fetchPage(first + i)))
    let done = false
    for (const arr of pages) {
      if (!arr || arr.length === 0) { done = true; break }
      allCalls.push(...arr)
      if (arr.length < perPage) { done = true; break }
    }
    if (done) break
  }
  return allCalls
}

const round2 = (n: number) => Math.round(n * 100) / 100

// GET /api/billing/buyer-history?tdBuyerId=X — the last 12 calendar months for this
// buyer. Buyers are always monthly (no IO/cycle concept at all — see billing-dues.ts),
// so this just walks back calendar months. Pulls TD + Moja call data ONCE for the
// whole 12-month window, then buckets per month and filters to this buyer's parent
// key locally — never re-derives revenue from anything other than the same raw call
// fields all-buyers-report itself reads.
export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const tdBuyerId = searchParams.get('tdBuyerId')
    if (!tdBuyerId) return NextResponse.json({ error: 'tdBuyerId is required' }, { status: 400 })

    const profile = await prisma.buyer_profile.findUnique({
      where: { td_buyer_id: tdBuyerId },
      select: { net_terms_days: true, company_name: true },
    })
    const netTermsDays = profile?.net_terms_days ?? DEFAULT_NET_TERMS_DAYS

    // Current (in-progress) month first, then the last 12 ended months. Moja traffic
    // only started in Sep 2026, so without the current month most buyers looked empty.
    const lastEnded = getMostRecentEndedMonth()
    const months: HistoryPeriod[] = [{
      start: new Date(lastEnded.end.getTime() + 1),
      end: new Date(Date.UTC(lastEnded.end.getUTCFullYear(), lastEnded.end.getUTCMonth() + 2, 1) - 1),
      current: true,
    }]
    let cursor = lastEnded
    for (let i = 0; i < HISTORY_PERIODS; i++) {
      months.push({ ...cursor, current: false })
      const prevEnd = new Date(cursor.start.getTime() - 1)
      const prevStart = new Date(Date.UTC(prevEnd.getUTCFullYear(), prevEnd.getUTCMonth(), 1))
      cursor = { start: prevStart, end: prevEnd }
    }
    const windowStart = months[months.length - 1].start
    const windowEnd = months[0].end
    const now = new Date()

    const [tdCalls, mojaCalls, invoiceRecords, exclusions] = await Promise.all([
      fetchAllConvertedCalls(windowStart, lastEnded.end),
      // Moja is pulled month by month (see fetchMojaCallsByPeriod) so no month gets truncated.
      fetchMojaCallsByPeriod(months.map((m) => ({ start: m.start, end: m.current ? now : m.end }))),
      prisma.buyer_invoice_record.findMany({
        where: { td_buyer_id: tdBuyerId, period_start: { gte: windowStart }, period_end: { lte: windowEnd } },
      }),
      prisma.buyer_invoice_call_exclusion.findMany({
        where: { td_buyer_id: tdBuyerId, period_start: { gte: windowStart }, period_end: { lte: windowEnd } },
        select: { td_call_id: true },
      }),
    ])
    const excludedIds = new Set(exclusions.map((e) => e.td_call_id))

    // tdBuyerId is the PARENT key (e.g. "IDS"), same grouping rule as all-buyers-report.
    const matchesThisBuyer = (buyerName: string) => buyerParentKey(buyerName || '') === tdBuyerId
    const relevantCalls: CallRow[] = [
      ...tdCalls.filter((c) => matchesThisBuyer(c.buyer)),
      ...mojaCalls.filter((c) => matchesThisBuyer(c.buyer)),
    ].filter((c) => !excludedIds.has(String(c.id)))

    let fallbackName: string | null = null
    const results = months.map(({ start, end, current }) => {
      const inRange = relevantCalls.filter((c) => {
        const t = new Date(c.created_at).getTime()
        return t >= start.getTime() && t <= end.getTime()
      })
      const totalRevenue = inRange.length
        ? round2(inRange.reduce((sum, c) => sum + (parseFloat(String(c.revenue)) || parseFloat(String(c.buyer_revenue)) || 0), 0))
        : null
      if (!fallbackName && inRange.length) fallbackName = inRange[0].buyer || null

      const dueDate = computeDueDate(end, netTermsDays)
      const record = summarizeRecords(invoiceRecords, start, end)
      const hasActivity = !!totalRevenue && totalRevenue > 0.005

      return {
        periodStart: start.toISOString().split('T')[0],
        periodEnd: end.toISOString().split('T')[0],
        dueDate: dueDate.toISOString().split('T')[0],
        current,
        calls: inRange.length,
        totalRevenue,
        buyerName: inRange[0]?.buyer ?? null,
        status: record?.status ?? (current && hasActivity ? 'in_progress' : hasActivity ? 'unpaid' : 'none'),
        invoiceAmount: record ? record.amount : null,
        sentAt: record?.sentAt ?? null,
        paidAt: record?.paidAt ?? null,
        paidMethod: record?.paidMethod ?? null,
      }
    })

    // Fall back to whatever real buyer name turned up in any period's calls — most
    // buyers have no buyer_profile row at all, so profile.company_name is often null.
    const displayName = profile?.company_name ?? fallbackName ?? tdBuyerId

    return NextResponse.json({
      buyer: { tdBuyerId, companyName: displayName },
      netTermsDays,
      periods: results,
    })
  } catch (error: any) {
    console.error('Buyer history error:', error)
    return NextResponse.json({ error: 'Failed to load buyer history' }, { status: 500 })
  }
}
