export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getMojaBillingCallsForPeriod } from '@/lib/moja'
import { buyerParentKey } from '@/lib/billing-utils'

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
  id: number | string
  created_at: string
  offer: string
  offer_id: number | string
  caller_number: string
  caller_city: string
  caller_country: string
  total_duration: number
  answered_duration: number
  revenue: number
  buyer_revenue: number
}

// Resolves a selected buyerId to its name. A TD numeric id is looked up via TD's
// /buyers endpoint (buyer metadata persists even with zero recent calls, unlike
// pulling names off call rows — important now that TrackDrive gets no new calls
// post-cutover). A Moja-only buyer's name is encoded directly into its id (see
// app/api/billing/route.ts) since there's no id-based join for buyers — just decoded
// here, no lookup needed. Used only to find which Moja buyer_name(s) correspond to
// the selected buyerId(s).
async function resolveBuyerNames(buyerIds: string[]): Promise<string[]> {
  const names: string[] = []
  const tdIds: string[] = []
  for (const id of buyerIds) {
    if (id.startsWith('moja_name:')) {
      names.push(decodeURIComponent(id.slice('moja_name:'.length)))
    } else if (!id.startsWith('moja_')) {
      tdIds.push(id)
    }
  }

  if (tdIds.length > 0) {
    const url = new URL(`${TD_BASE_URL}/buyers`)
    url.searchParams.set('per_page', '200')
    url.searchParams.set('columns', 'id,name,company_name')
    const res = await fetch(url.toString(), {
      headers: { Authorization: getAuthHeader(), Accept: 'application/json' },
      cache: 'no-store',
    })
    if (res.ok) {
      const json = await res.json().catch(() => null)
      const all = Array.isArray(json?.buyers) ? json.buyers : Array.isArray(json) ? json : []
      const idSet = new Set(tdIds)
      for (const b of all) {
        if (idSet.has(String(b.id))) {
          const name = b.name || b.company_name || ''
          if (name) names.push(name)
        }
      }
    }
  }

  return names
}

async function fetchAllConvertedCallsForBuyer(
  buyerId: string,
  from: Date,
  to: Date
): Promise<CallRow[]> {
  const allCalls: CallRow[] = []
  let page = 1
  const perPage = 250

  while (true) {
    const url = new URL(`${TD_BASE_URL}/calls`)
    url.searchParams.set('per_page', String(perPage))
    url.searchParams.set('page', String(page))
    url.searchParams.set('buyer_converted', 'true')
    url.searchParams.set('root', 'false')
    url.searchParams.set('buyer_id', buyerId)
    url.searchParams.set('created_at_from', formatTDDate(from))
    url.searchParams.set('created_at_to', formatTDDate(to))
    url.searchParams.set('time_zone', 'UTC')
    url.searchParams.set('columns', 'id,created_at,offer,offer_id,caller_number,caller_city,caller_country,total_duration,answered_duration,revenue,buyer_revenue')

    const res = await fetch(url.toString(), {
      headers: { 'Authorization': getAuthHeader(), 'Accept': 'application/json' },
      cache: 'no-store',
    })

    if (!res.ok) {
      console.error(`TD API error (buyer report): ${res.status}`)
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

export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    // Accept a single buyerId or multiple comma-separated buyerIds
    const buyerIdsParam = searchParams.get('buyerIds') || searchParams.get('buyerId') || ''
    const buyerIds = buyerIdsParam.split(',').map((s) => s.trim()).filter(Boolean)
    const periodStart = searchParams.get('periodStart') // YYYY-MM-DD
    const periodEnd = searchParams.get('periodEnd') // YYYY-MM-DD

    if (buyerIds.length === 0) {
      return NextResponse.json({ error: 'buyerId required' }, { status: 400 })
    }
    if (!periodStart || !periodEnd) {
      return NextResponse.json({ error: 'periodStart and periodEnd required' }, { status: 400 })
    }

    // Parse dates
    const [sy, sm, sd] = periodStart.split('-').map(Number)
    const [ey, em, ed] = periodEnd.split('-').map(Number)
    const from = new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0))
    const to = new Date(Date.UTC(ey, em - 1, ed, 23, 59, 59, 999))

    // Fetch calls for each selected buyer and combine (dedupe by call id).
    // TrackDrive is retired (no new data post-cutover) but left in place so
    // historical periods still compute correctly. Moja-only buyer ids (encoded
    // names, no real TD id) are skipped here — there's nothing for TD to look up.
    const tdBuyerIds = buyerIds.filter((id) => !id.startsWith('moja_'))
    // Start the Moja pull now so it runs alongside the TrackDrive lookups.
    const mojaCallsPromise = getMojaBillingCallsForPeriod(from, to)
    mojaCallsPromise.catch(() => {}) // handled where awaited below
    const callsById = new Map<string, CallRow>()
    const tdResults = await Promise.all(tdBuyerIds.map((bid) => fetchAllConvertedCallsForBuyer(bid, from, to)))
    for (const buyerCalls of tdResults) {
      for (const c of buyerCalls) {
        callsById.set(String(c.id), c)
      }
    }

    // Moja merge: resolve which buyer NAME(s) the selected buyerId(s) belong to,
    // then pull any Moja calls whose buyer rolls up under the same parent name.
    // Uses the SAME parent-key rule as all-buyers-report so the invoice always
    // equals the summary row. Parent keys come from (a) the explicit parentKey
    // param, (b) resolved names, and (c) any Moja call whose buyer_id is one of the
    // requested child ids — (c) matters because TrackDrive's /buyers lookup no longer
    // returns names, which previously dropped every Moja call from the invoice.
    const parentKeyParam = (searchParams.get('parentKey') || '').trim().toUpperCase()
    const buyerNames = await resolveBuyerNames(buyerIds)
    const parentKeys = new Set(buyerNames.map(buyerParentKey))
    if (parentKeyParam) parentKeys.add(parentKeyParam)
    const hasMojaIds = buyerIds.some((id) => id.startsWith('moja_'))
    if (parentKeys.size > 0 || hasMojaIds) {
      const mojaCalls = await mojaCallsPromise
      const requestedIds = new Set(buyerIds)
      for (const c of mojaCalls) {
        if (requestedIds.has(String(c.buyer_id))) parentKeys.add(buyerParentKey(c.buyer))
      }
      for (const c of mojaCalls) {
        if (parentKeys.has(buyerParentKey(c.buyer))) {
          callsById.set(c.id, c)
        }
      }
    }
    // Calls manually excluded from invoices whose period falls within this range
    const exclusions = await prisma.buyer_invoice_call_exclusion.findMany({
      where: {
        period_start: { gte: from },
        period_end: { lte: to },
        td_call_id: { in: Array.from(callsById.keys()).map(String) },
      },
    })
    const exclusionByCallId = new Map(exclusions.map((e) => [e.td_call_id, e]))
    const excludedCalls: {
      exclusionId: string; id: number | string; date: string; callerNumber: string
      campaign: string; duration: number; revenue: number; reason: string | null
    }[] = []

    const calls = Array.from(callsById.values()).filter((c) => {
      const ex = exclusionByCallId.get(String(c.id))
      if (!ex) return true
      const rev = parseFloat(String(c.revenue)) || parseFloat(String(c.buyer_revenue)) || 0
      excludedCalls.push({
        exclusionId: ex.id,
        id: c.id,
        date: c.created_at,
        callerNumber: c.caller_number || '',
        campaign: c.offer || 'Unknown',
        duration: c.answered_duration || c.total_duration || 0,
        revenue: Math.round(rev * 100) / 100,
        reason: ex.reason,
      })
      return false
    })

    // Group by campaign (offer)
    const byCampaign = new Map<string, {
      offerId: number | string
      calls: number
      revenue: number
      totalDuration: number
      callDetails: {
        id: number | string
        date: string
        callerNumber: string
        city: string
        duration: number
        revenue: number
      }[]
    }>()

    let totalRevenue = 0
    let totalCalls = 0

    for (const call of calls) {
      const campaign = call.offer || 'Unknown'
      const rev = parseFloat(String(call.revenue)) || parseFloat(String(call.buyer_revenue)) || 0

      if (!byCampaign.has(campaign)) {
        byCampaign.set(campaign, { offerId: call.offer_id, calls: 0, revenue: 0, totalDuration: 0, callDetails: [] })
      }
      const entry = byCampaign.get(campaign)!
      entry.calls++
      entry.revenue += rev
      entry.totalDuration += (call.answered_duration || call.total_duration || 0)
      entry.callDetails.push({
        id: call.id,
        date: call.created_at,
        callerNumber: call.caller_number || '',
        city: call.caller_city || '',
        duration: call.answered_duration || call.total_duration || 0,
        revenue: Math.round(rev * 100) / 100,
      })

      totalRevenue += rev
      totalCalls++
    }

    // Sort call details by date within each campaign
    for (const entry of byCampaign.values()) {
      entry.callDetails.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    }

    const campaignBreakdown = Array.from(byCampaign.entries())
      .map(([campaign, data]) => ({
        campaign,
        offerId: data.offerId,
        calls: data.calls,
        revenue: Math.round(data.revenue * 100) / 100,
        avgDuration: data.calls > 0 ? Math.round(data.totalDuration / data.calls) : 0,
        avgRevenue: data.calls > 0 ? Math.round((data.revenue / data.calls) * 100) / 100 : 0,
        callDetails: data.callDetails,
      }))
      .sort((a, b) => b.revenue - a.revenue)

    return NextResponse.json({
      buyerIds,
      periodStart,
      periodEnd,
      totalCalls,
      totalRevenue: Math.round(totalRevenue * 100) / 100,
      campaignBreakdown,
      excludedCalls,
    })
  } catch (error: any) {
    console.error('Buyer report error:', error)
    return NextResponse.json({ error: 'Failed to generate buyer report' }, { status: 500 })
  }
}
