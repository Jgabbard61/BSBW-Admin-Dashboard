// Moja AI API client for external-api.moja-ai.com
// Moja is the new call platform being introduced alongside TrackDrive. This client
// mirrors the shape of lib/trackdrive.ts so the two data sources can be combined.
//
// Money model (verified against live data):
//   revenue_paid_out    -> revenue the buyer pays  (maps to TD `revenue`/`buyer_revenue`)
//   publisher_paid_out  -> what the publisher earns (maps to TD `payout`/`traffic_source_payout`)
//   a call is "converted" when revenue_paid_out > 0
//   buyer_name -> buyer, campaign_name -> offer/campaign, publisher_name -> vendor

import { prisma } from '@/lib/db'

const MOJA_BASE_URL = process.env.MOJA_BASE_URL || 'https://external-api.moja-ai.com'
const MOJA_API_V1 = `${MOJA_BASE_URL}/api/v1`

function mojaHeaders(json = false): Record<string, string> {
  const h: Record<string, string> = {
    'X-API-Key': process.env.MOJA_API_KEY || '',
    Accept: 'application/json',
  }
  if (json) h['Content-Type'] = 'application/json'
  return h
}

// Transient-only retry: 503/502/429 are Moja being temporarily overloaded or
// rate-limiting, not a real failure - worth a few attempts before giving up.
// Any other status (4xx auth/validation errors, etc.) fails immediately.
const RETRYABLE_STATUSES = new Set([429, 502, 503])
const RETRY_DELAYS_MS = [1000, 3000, 7000]

async function fetchWithRetry(url: string, init: RequestInit, label: string): Promise<Response> {
  let lastRes: Response | null = null
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    const res = await fetch(url, init)
    if (res.ok || !RETRYABLE_STATUSES.has(res.status)) return res
    lastRes = res
    if (attempt < RETRY_DELAYS_MS.length) {
      console.error(`Moja API ${res.status} (${label}) - retrying in ${RETRY_DELAYS_MS[attempt]}ms (attempt ${attempt + 1}/${RETRY_DELAYS_MS.length})`)
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]))
    }
  }
  return lastRes!
}

async function mojaGet<T = any>(endpoint: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const url = new URL(`${MOJA_API_V1}/${endpoint}`)
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    })
  }
  const res = await fetchWithRetry(url.toString(), { headers: mojaHeaders(), cache: 'no-store' }, `GET ${endpoint}`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    console.error(`Moja API error: ${res.status} ${res.statusText} (GET ${endpoint})`, text.slice(0, 300))
    throw new Error(`Moja API error: ${res.status}`)
  }
  return res.json()
}

async function mojaPost<T = any>(endpoint: string, body: Record<string, any>): Promise<T> {
  const res = await fetchWithRetry(
    `${MOJA_API_V1}/${endpoint}`,
    { method: 'POST', headers: mojaHeaders(true), body: JSON.stringify(body), cache: 'no-store' },
    `POST ${endpoint}`
  )
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    console.error(`Moja API error: ${res.status} ${res.statusText} (POST ${endpoint})`, text.slice(0, 300))
    throw new Error(`Moja API error: ${res.status}`)
  }
  return res.json()
}

const num = (v: any): number => {
  const n = typeof v === 'number' ? v : parseFloat(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (n: number) => Math.round(n * 100) / 100

// Moja accepts 'YYYY-MM-DD HH:MM:SS'. We pass UTC bounds + timezone=UTC so the
// window aligns exactly with TrackDrive queries (which also use UTC).
function mojaDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
}

// ============================================================
// Live RTB / buyers panel
// ============================================================

export type MojaStatus = 'active' | 'paused' | 'inactive'

export interface MojaRTB {
  id: string
  name: string
  type: string
  buyerId: string | null
  buyerName: string
  status: MojaStatus
  pausedUntil: string | null
  pausedBy: string | null
  maxConcurrency: number | null
}

export interface MojaBuyerRow {
  id: string
  name: string
  isActive: boolean
}

function rtbStatus(r: any): MojaStatus {
  if (r?.is_paused) return 'paused'
  if (r?.is_active) return 'active'
  return 'inactive'
}

export async function getMojaRTBs(): Promise<MojaRTB[]> {
  const out: MojaRTB[] = []
  let offset = 0
  const limit = 100
  while (true) {
    const res = await mojaGet<any>('rtbs', { limit, offset })
    const rows: any[] = res?.data ?? []
    for (const r of rows) {
      out.push({
        id: r.id,
        name: r.rtb_name ?? 'Unnamed RTB',
        type: r.rtb_type ?? '',
        buyerId: r.buyer_id ?? null,
        buyerName: r.buyer_name || 'Unassigned',
        status: rtbStatus(r),
        pausedUntil: r.paused_until ?? null,
        pausedBy: r.paused_by ?? null,
        maxConcurrency: r.max_concurrency ?? null,
      })
    }
    const meta = res?.meta
    if (!meta?.has_more || rows.length === 0) break
    offset = meta?.next_offset ?? offset + limit
    if (out.length >= 2000) break
  }
  return out
}

export async function getMojaBuyers(): Promise<MojaBuyerRow[]> {
  const out: MojaBuyerRow[] = []
  let offset = 0
  const limit = 100
  while (true) {
    const res = await mojaGet<any>('buyers', { limit, offset })
    const rows: any[] = res?.data ?? []
    for (const r of rows) {
      out.push({ id: r.id, name: r.name || 'Unnamed', isActive: !!r.is_active })
    }
    const meta = res?.meta
    if (!meta?.has_more || rows.length === 0) break
    offset = meta?.next_offset ?? offset + limit
    if (out.length >= 2000) break
  }
  return out
}

// Count of calls currently live (in progress) right now.
export async function getMojaLiveCallCount(): Promise<number> {
  const now = new Date()
  const start = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  try {
    const res = await mojaPost<any>('reporting/calls/query', {
      start_date: mojaDateTime(start),
      end_date: mojaDateTime(now),
      timezone: 'UTC',
      limit: 1,
      offset: 0,
    })
    return num(res?.live_count)
  } catch {
    return 0
  }
}

export interface MojaLiveOverview {
  rtbs: MojaRTB[]
  buyers: MojaBuyerRow[]
  summary: {
    activeRtbs: number
    pausedRtbs: number
    totalRtbs: number
    activeBuyers: number
    totalBuyers: number
    liveCalls: number
  }
  updatedAt: string
}

export async function getMojaLiveOverview(): Promise<MojaLiveOverview> {
  const [rtbs, buyers, liveCalls] = await Promise.all([
    getMojaRTBs(),
    getMojaBuyers(),
    getMojaLiveCallCount(),
  ])
  const activeRtbs = rtbs.filter((r) => r.status === 'active').length
  const pausedRtbs = rtbs.filter((r) => r.status === 'paused').length
  const activeBuyers = buyers.filter((b) => b.isActive).length
  return {
    rtbs,
    buyers,
    summary: {
      activeRtbs,
      pausedRtbs,
      totalRtbs: rtbs.length,
      activeBuyers,
      totalBuyers: buyers.length,
      liveCalls,
    },
    updatedAt: new Date().toISOString(),
  }
}

// ============================================================
// Revenue / calls reporting (shape-compatible with TrackDrive)
// ============================================================

export interface MojaRevenueRow {
  name: string
  revenue: number
  payout: number
  conversions: number
}

export interface MojaRevenueCampaignRow {
  campaign: string
  buyer: string
  revenue: number
  payout: number
  conversions: number
}

export interface MojaRevenueVendorRow {
  name: string
  revenue: number
  payout: number
  conversions: number
  campaigns: MojaRevenueCampaignRow[]
}

export interface MojaRevenueResult {
  revenue: number
  payout: number
  conversions: number
  totalCalls: number
  liveCalls: number
  byBuyer: MojaRevenueRow[]
  byOffer: MojaRevenueRow[]
  byVendor: MojaRevenueVendorRow[]
}

// Paginates the call reporting endpoint for a period and aggregates, mirroring
// lib/trackdrive.ts getTDRevenueForPeriod so results merge cleanly. Revenue
// breakdowns count only converted calls (revenue_paid_out > 0); totalCalls
// counts every call in the window.
export async function getMojaRevenueForPeriod(from: Date, to: Date): Promise<MojaRevenueResult> {
  const buyerMap = new Map<string, { revenue: number; payout: number; conversions: number }>()
  const offerMap = new Map<string, { revenue: number; payout: number; conversions: number }>()
  const vendorMap = new Map<string, {
    name: string
    revenue: number
    payout: number
    conversions: number
    campaigns: Map<string, { campaign: string; buyer: string; revenue: number; payout: number; conversions: number }>
  }>()

  let totalRevenue = 0
  let totalPayout = 0
  let totalConversions = 0
  let totalCalls = 0
  let liveCalls = 0
  let offset = 0
  const limit = 200 // reporting/calls/query caps limit at 200

  while (true) {
    const res = await mojaPost<any>('reporting/calls/query', {
      start_date: mojaDateTime(from),
      end_date: mojaDateTime(to),
      timezone: 'UTC',
      limit,
      offset,
    })
    const rows: any[] = res?.data ?? []
    liveCalls = num(res?.live_count) || liveCalls
    if (rows.length === 0) break

    for (const call of rows) {
      totalCalls++
      const rev = num(call.revenue_paid_out)
      const pay = num(call.publisher_paid_out)
      const converted = rev > 0
      if (!converted) continue

      totalConversions++
      totalRevenue += rev
      totalPayout += pay

      const buyerName = call.buyer_name || 'Unknown'
      const b = buyerMap.get(buyerName) || { revenue: 0, payout: 0, conversions: 0 }
      b.revenue += rev
      b.payout += pay
      b.conversions++
      buyerMap.set(buyerName, b)

      const offerName = call.campaign_name || 'Unknown'
      const o = offerMap.get(offerName) || { revenue: 0, payout: 0, conversions: 0 }
      o.revenue += rev
      o.payout += pay
      o.conversions++
      offerMap.set(offerName, o)

      const vendorName = call.publisher_name || 'Unknown Vendor'
      const vendorKey = String(call.publisher_id ?? vendorName)
      if (!vendorMap.has(vendorKey)) {
        vendorMap.set(vendorKey, { name: vendorName, revenue: 0, payout: 0, conversions: 0, campaigns: new Map() })
      }
      const v = vendorMap.get(vendorKey)!
      v.revenue += rev
      v.payout += pay
      v.conversions++
      const campaignKey = `${offerName}|||${buyerName}`
      const ec = v.campaigns.get(campaignKey) || { campaign: offerName, buyer: buyerName, revenue: 0, payout: 0, conversions: 0 }
      ec.revenue += rev
      ec.payout += pay
      ec.conversions++
      v.campaigns.set(campaignKey, ec)
    }

    const meta = res?.meta
    if (!meta?.has_more) break
    offset = meta?.next_offset ?? offset + limit
    if (offset > limit * 50) break // safety cap: 10k calls
  }

  const byBuyer = Array.from(buyerMap.entries())
    .map(([name, d]) => ({ name, revenue: round2(d.revenue), payout: round2(d.payout), conversions: d.conversions }))
    .sort((a, b) => b.revenue - a.revenue)
  const byOffer = Array.from(offerMap.entries())
    .map(([name, d]) => ({ name, revenue: round2(d.revenue), payout: round2(d.payout), conversions: d.conversions }))
    .sort((a, b) => b.revenue - a.revenue)
  const byVendor: MojaRevenueVendorRow[] = Array.from(vendorMap.values())
    .map((v) => ({
      name: v.name,
      revenue: round2(v.revenue),
      payout: round2(v.payout),
      conversions: v.conversions,
      campaigns: Array.from(v.campaigns.values())
        .map((c) => ({ campaign: c.campaign, buyer: c.buyer, revenue: round2(c.revenue), payout: round2(c.payout), conversions: c.conversions }))
        .sort((a, b) => b.revenue - a.revenue),
    }))
    .sort((a, b) => b.revenue - a.revenue)

  return {
    revenue: round2(totalRevenue),
    payout: round2(totalPayout),
    conversions: totalConversions,
    totalCalls,
    liveCalls,
    byBuyer,
    byOffer,
    byVendor,
  }
}

// ============================================================
// Billing: call-level rows, shaped to drop straight into the EXISTING TrackDrive
// billing aggregation code (app/api/billing/**). Deliberately NOT pre-aggregated —
// billing needs individual call line items (id/date/caller/duration) for drill-down.
// Field names/fallbacks mirror each billing route's own CallRow interface exactly,
// so a route can just do `[...tdCalls, ...mojaCalls]` and run its proven grouping/
// summing logic completely unchanged. `id` is prefixed "moja_" so it never collides
// with a TrackDrive numeric call id when both are merged into one id-keyed Map.
// ============================================================

export interface MojaBillingCallRow {
  id: string
  created_at: string
  offer: string // campaign_name
  offer_id: string // campaign_id
  buyer: string // buyer_name — billing groups buyers by NAME (buyerParentKey), not id
  buyer_id: string
  traffic_source: string // publisher_name
  traffic_source_id: string // publisher_id — joined to vendor_profile.moja_publisher_id by the caller
  caller_number: string
  caller_city: string
  caller_country: string
  total_duration: number
  answered_duration: number
  payout: number // publisher_paid_out
  traffic_source_payout: number // same as payout — some billing routes read this field name instead
  revenue: number // revenue_paid_out
  buyer_revenue: number // same as revenue — some billing routes read this field name instead
}

// Pages through reporting/calls/query for the period and returns every CONVERTED
// call (revenue_paid_out > 0) as a flat row — no publisher/buyer filter server-side
// (Moja's API doesn't support one), so callers filter by traffic_source_id/buyer in
// memory, exactly like every other Moja-merge job in this codebase already does.
// Speed-ups (nothing is written to the database):
// 1. Moja caps `limit` at 200 and each page takes ~3s, so after the first page
//    (which tells us `total`) the remaining pages are fetched in parallel.
// 2. A global limiter keeps total concurrent Moja query requests bounded, since
//    Billing History requests several periods at once.
// 3. Results are held in server memory for BILLING_CACHE_TTL_MS and concurrent
//    requests for the same period share one pull, so switching between vendor,
//    buyer and history views doesn't re-download the same month.
const MOJA_PAGE_LIMIT = 200
const MOJA_MAX_PAGES = 50 // safety cap: 10k calls, matching getMojaRevenueForPeriod
const MOJA_MAX_CONCURRENT = 8
const BILLING_CACHE_TTL_MS = 60_000

let mojaActive = 0
const mojaQueue: (() => void)[] = []
async function withMojaSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (mojaActive >= MOJA_MAX_CONCURRENT) await new Promise<void>((resolve) => mojaQueue.push(resolve))
  mojaActive++
  try {
    return await fn()
  } finally {
    mojaActive--
    mojaQueue.shift()?.()
  }
}

const billingCache = new Map<string, { at: number; promise: Promise<MojaBillingCallRow[]> }>()

export async function getMojaBillingCallsForPeriod(from: Date, to: Date): Promise<MojaBillingCallRow[]> {
  const key = `${from.toISOString()}|${to.toISOString()}`
  const now = Date.now()
  for (const [k, v] of billingCache) if (now - v.at > BILLING_CACHE_TTL_MS) billingCache.delete(k)
  const hit = billingCache.get(key)
  if (hit) return hit.promise

  const promise = fetchMojaBillingCalls(from, to)
  billingCache.set(key, { at: now, promise })
  promise.catch(() => billingCache.delete(key)) // never cache a failure
  return promise
}

async function fetchMojaBillingCalls(from: Date, to: Date): Promise<MojaBillingCallRow[]> {
  const fetchPage = (offset: number) =>
    withMojaSlot(() =>
      mojaPost<any>('reporting/calls/query', {
        start_date: mojaDateTime(from),
        end_date: mojaDateTime(to),
        timezone: 'UTC',
        limit: MOJA_PAGE_LIMIT,
        offset,
      })
    )

  const first = await fetchPage(0)
  const pages: any[] = [first]
  const total = Number(first?.meta?.total)
  if (first?.meta?.has_more) {
    if (Number.isFinite(total) && total > 0) {
      const offsets: number[] = []
      for (let off = MOJA_PAGE_LIMIT; off < total && offsets.length < MOJA_MAX_PAGES - 1; off += MOJA_PAGE_LIMIT) offsets.push(off)
      pages.push(...(await Promise.all(offsets.map(fetchPage))))
    } else {
      // No total reported: fall back to walking next_offset sequentially.
      let res = first
      while (res?.meta?.has_more && pages.length < MOJA_MAX_PAGES) {
        res = await fetchPage(res.meta.next_offset ?? pages.length * MOJA_PAGE_LIMIT)
        pages.push(res)
      }
    }
  }

  const out: MojaBillingCallRow[] = []
  const seen = new Set<string>()
  for (const res of pages) {
    const rows: any[] = res?.data ?? []
    for (const call of rows) {
      if (seen.has(String(call.id))) continue // guard against overlap if rows shift between pages
      seen.add(String(call.id))
      const rev = num(call.revenue_paid_out)
      if (rev <= 0) continue // billing only counts converted/billable calls, same as TD's buyer_converted=true filter
      const pay = num(call.publisher_paid_out)
      out.push({
        id: `moja_${call.id}`,
        created_at: call.effective_call_time_utc || call.effective_call_time || '',
        offer: call.campaign_name || 'Unknown',
        offer_id: String(call.campaign_id ?? ''),
        buyer: call.buyer_name || 'Unknown',
        buyer_id: `moja_${call.buyer_id ?? 'unknown'}`,
        traffic_source: call.publisher_name || 'Unknown Vendor',
        traffic_source_id: call.publisher_id != null ? String(call.publisher_id) : '',
        caller_number: call.inbound_from || '',
        caller_city: call.city || '',
        caller_country: '',
        total_duration: num(call.inbound_duration),
        answered_duration: num(call.agent_connected_length) || num(call.inbound_duration),
        payout: round2(pay),
        traffic_source_payout: round2(pay),
        revenue: round2(rev),
        buyer_revenue: round2(rev),
      })
    }
  }

  return out
}

// ============================================================
// Vendor Scorecard — mirrors lib/trackdrive.ts getVendorScorecard exactly, so
// Loss Monitor's threshold checks (low-conversion, zero-conversion, no-answer
// spikes) see Moja-routed activity too. TrackDrive gets no new calls post-cutover,
// so without this Loss Monitor silently looks at near-empty data and never alerts
// on anything happening on live traffic.
// ============================================================

export interface MojaScorecardCampaign {
  campaign: string
  buyer: string
  calls: number
  conversions: number
  convPct: number
  revenue: number
  payout: number
  profit: number
  rpc: number
  dupePct: number
  avgDuration: number
  noAnswers: number
}

export interface MojaScorecardVendor {
  trafficSourceId: string
  vendor: string
  calls: number
  conversions: number
  convPct: number
  revenue: number
  payout: number
  profit: number
  rpc: number
  dupePct: number
  avgDuration: number
  noAnswers: number
  connectedCalls: number
  campaigns: MojaScorecardCampaign[]
}

interface RawAgg {
  calls: number
  conversions: number
  revenue: number
  payout: number
  durationSum: number
  duplicates: number
  noAnswers: number
  connected: number
}

function newAgg(): RawAgg {
  return { calls: 0, conversions: 0, revenue: 0, payout: 0, durationSum: 0, duplicates: 0, noAnswers: 0, connected: 0 }
}

export async function getMojaVendorScorecard(from: Date, to: Date): Promise<MojaScorecardVendor[]> {
  const vendors = new Map<string, {
    name: string
    agg: RawAgg
    campaigns: Map<string, { campaign: string; buyer: string; agg: RawAgg }>
  }>()

  let offset = 0
  const limit = 200

  while (true) {
    const res = await mojaPost<any>('reporting/calls/query', {
      start_date: mojaDateTime(from),
      end_date: mojaDateTime(to),
      timezone: 'UTC',
      limit,
      offset,
    })
    const rows: any[] = res?.data ?? []
    if (rows.length === 0) break

    for (const call of rows) {
      const vName = call.publisher_name || 'Unknown Vendor'
      const vId = call.publisher_id != null ? String(call.publisher_id) : vName
      const cName = call.campaign_name || 'Unknown Campaign'
      const buyer = call.buyer_name || '—'
      const rev = num(call.revenue_paid_out)
      const converted = rev > 0
      const pay = converted ? num(call.publisher_paid_out) : 0
      const dur = num(call.agent_connected_length) || num(call.inbound_duration)
      // sticky_caller is Moja's repeat-caller flag — the direct equivalent of TD's
      // traffic_source_repeat_caller === 'Repeat'.
      const isDup = call.sticky_caller === true
      // agent_connected_length is always 0 for every call on this account regardless
      // of outcome (verified against live data: 438/438 converted calls had it at 0) —
      // it's not populated for RTB-routed traffic. inbound_duration > 0 is the real
      // signal: 100% of converted calls and 0% of true no-answers (vs. "connected but
      // didn't meet buyer criteria") have it > 0, matching the same fallback already
      // used for `dur` above.
      const isConnected = num(call.agent_connected_length) > 0 || num(call.inbound_duration) > 0
      const isNoAnswer = !isConnected

      if (!vendors.has(vId)) {
        vendors.set(vId, { name: vName, agg: newAgg(), campaigns: new Map() })
      }
      const v = vendors.get(vId)!
      const cKey = `${cName}|||${buyer}`
      if (!v.campaigns.has(cKey)) {
        v.campaigns.set(cKey, { campaign: cName, buyer, agg: newAgg() })
      }
      const c = v.campaigns.get(cKey)!

      for (const a of [v.agg, c.agg]) {
        a.calls++
        if (converted) a.conversions++
        a.revenue += rev
        a.payout += pay
        a.durationSum += dur
        if (isDup) a.duplicates++
        if (isNoAnswer) a.noAnswers++
        if (isConnected) a.connected++
      }
    }

    const meta = res?.meta
    if (!meta?.has_more) break
    offset = meta?.next_offset ?? offset + limit
    if (offset > limit * 50) break // safety cap: 10k calls
  }

  const result: MojaScorecardVendor[] = Array.from(vendors.entries()).map(([vId, v]) => {
    const a = v.agg
    const campaigns: MojaScorecardCampaign[] = Array.from(v.campaigns.values()).map((c) => {
      const ca = c.agg
      return {
        campaign: c.campaign,
        buyer: c.buyer,
        calls: ca.calls,
        conversions: ca.conversions,
        convPct: ca.calls ? round2((ca.conversions / ca.calls) * 100) : 0,
        revenue: round2(ca.revenue),
        payout: round2(ca.payout),
        profit: round2(ca.revenue - ca.payout),
        rpc: ca.calls ? round2(ca.revenue / ca.calls) : 0,
        dupePct: ca.calls ? round2((ca.duplicates / ca.calls) * 100) : 0,
        avgDuration: ca.calls ? Math.round(ca.durationSum / ca.calls) : 0,
        noAnswers: ca.noAnswers,
      }
    }).sort((x, y) => y.revenue - x.revenue || y.calls - x.calls)

    return {
      trafficSourceId: vId,
      vendor: v.name,
      calls: a.calls,
      conversions: a.conversions,
      convPct: a.calls ? round2((a.conversions / a.calls) * 100) : 0,
      revenue: round2(a.revenue),
      payout: round2(a.payout),
      profit: round2(a.revenue - a.payout),
      rpc: a.calls ? round2(a.revenue / a.calls) : 0,
      dupePct: a.calls ? round2((a.duplicates / a.calls) * 100) : 0,
      avgDuration: a.calls ? Math.round(a.durationSum / a.calls) : 0,
      noAnswers: a.noAnswers,
      connectedCalls: a.connected,
      campaigns,
    }
  }).sort((x, y) => y.revenue - x.revenue || y.calls - x.calls)

  return result
}

// ============================================================
// Buyer payout stats (per offer/campaign) — mirrors lib/trackdrive.ts
// getTDBuyerPayoutStats exactly (same shape), so the Buyers tab's "what payout
// can I promise a new vendor" numbers include live Moja activity. TrackDrive
// gets no new calls post-cutover, so without this the tab goes to zero for any
// period after the cutover date.
// ============================================================

export interface MojaPayoutAgg {
  conversions: number
  totalPayout: number
  totalRevenue: number
  avgPayout: number
  minPayout: number
  maxPayout: number
}

export interface MojaBuyerPayoutRow extends MojaPayoutAgg {
  buyer: string
}

export interface MojaOfferPayoutRow extends MojaPayoutAgg {
  offer: string
  buyers: MojaBuyerPayoutRow[]
}

export interface MojaBuyerPayoutStats {
  offers: MojaOfferPayoutRow[]
  totals: { offers: number; buyers: number; conversions: number; totalPayout: number; totalRevenue: number; avgPayout: number; minPayout: number; maxPayout: number }
}

interface RawPayoutAgg {
  conversions: number
  totalPayout: number
  totalRevenue: number
  minPayout: number
  maxPayout: number
}

function newRawPayoutAgg(): RawPayoutAgg {
  return { conversions: 0, totalPayout: 0, totalRevenue: 0, minPayout: Infinity, maxPayout: 0 }
}

function accumulateRawPayout(a: RawPayoutAgg, pay: number, rev: number) {
  a.conversions++
  a.totalPayout += pay
  a.totalRevenue += rev
  if (pay > 0) {
    if (pay < a.minPayout) a.minPayout = pay
    if (pay > a.maxPayout) a.maxPayout = pay
  }
}

export async function getMojaBuyerPayoutStats(from: Date, to: Date): Promise<MojaBuyerPayoutStats> {
  const offerMap = new Map<string, { agg: RawPayoutAgg; buyers: Map<string, RawPayoutAgg> }>()
  const buyerSet = new Set<string>()
  const grand = newRawPayoutAgg()
  let offset = 0
  const limit = 200

  while (true) {
    const res = await mojaPost<any>('reporting/calls/query', {
      start_date: mojaDateTime(from),
      end_date: mojaDateTime(to),
      timezone: 'UTC',
      limit,
      offset,
    })
    const rows: any[] = res?.data ?? []
    if (rows.length === 0) break

    for (const call of rows) {
      const rev = num(call.revenue_paid_out)
      if (rev <= 0) continue // converted calls only, same as TD's buyer_converted=true filter
      const pay = num(call.publisher_paid_out)
      const offerName = call.campaign_name || 'Unknown'
      const buyerName = call.buyer_name || 'Unknown'
      buyerSet.add(buyerName)

      if (!offerMap.has(offerName)) offerMap.set(offerName, { agg: newRawPayoutAgg(), buyers: new Map() })
      const o = offerMap.get(offerName)!
      accumulateRawPayout(o.agg, pay, rev)
      if (!o.buyers.has(buyerName)) o.buyers.set(buyerName, newRawPayoutAgg())
      accumulateRawPayout(o.buyers.get(buyerName)!, pay, rev)
      accumulateRawPayout(grand, pay, rev)
    }

    const meta = res?.meta
    if (!meta?.has_more) break
    offset = meta?.next_offset ?? offset + limit
    if (offset > limit * 50) break // safety cap: 10k calls
  }

  const finalize = (a: RawPayoutAgg): MojaPayoutAgg => ({
    conversions: a.conversions,
    totalPayout: round2(a.totalPayout),
    totalRevenue: round2(a.totalRevenue),
    avgPayout: a.conversions > 0 ? round2(a.totalPayout / a.conversions) : 0,
    minPayout: a.minPayout === Infinity ? 0 : round2(a.minPayout),
    maxPayout: round2(a.maxPayout),
  })

  const offers: MojaOfferPayoutRow[] = Array.from(offerMap.entries())
    .map(([offer, data]) => ({
      offer,
      ...finalize(data.agg),
      buyers: Array.from(data.buyers.entries())
        .map(([buyer, agg]) => ({ buyer, ...finalize(agg) }))
        .sort((a, b) => b.conversions - a.conversions),
    }))
    .sort((a, b) => b.conversions - a.conversions)

  return {
    offers,
    totals: {
      offers: offers.length,
      buyers: buyerSet.size,
      ...finalize(grand),
    },
  }
}

// Account-state counts for the overview cards.
export async function getMojaCampaignCounts(): Promise<{ active: number; paused: number; total: number }> {
  const out: any[] = []
  let offset = 0
  const limit = 100
  while (true) {
    const res = await mojaGet<any>('campaigns', { limit, offset })
    const rows: any[] = res?.data ?? []
    out.push(...rows)
    const meta = res?.meta
    if (!meta?.has_more || rows.length === 0) break
    offset = meta?.next_offset ?? offset + limit
    if (out.length >= 2000) break
  }
  const active = out.filter((c) => c.is_active).length
  return { active, paused: out.length - active, total: out.length }
}

// A campaign whose name contains "internal" must never become vendor-visible —
// same rule vendor-portal's own sync applies (lib/moja.ts there). Both repos
// write to the SAME shared `campaign` table, so this exclusion has to match
// exactly or this sync could flip moja_live=true on an internal campaign and
// leak it onto the vendor-facing dashboard.
function isInternalMojaCampaign(name: string | null | undefined): boolean {
  if (!name) return false
  return /internal/i.test(name)
}

export interface CampaignSyncResult {
  ok: boolean
  liveMojaCount: number
  campaignsMarkedLive: number
  campaignsMarkedOffline: number
  campaignsCreated: number
  error?: string
}

/**
 * Admin-dashboard's own copy of the same sync vendor-portal runs on a schedule —
 * lets the Campaigns tab's "Refresh" actually pull fresh Moja data on demand,
 * instead of only re-reading whatever the last scheduled sync left in the local
 * table. Writes ONLY name/payout/is_active-derived fields (moja_live) — never
 * touches industry/call_type/concurrency_cap/etc, which are admin-owned.
 *
 * Deliberately duplicated rather than calling vendor-portal's endpoint: this way
 * it works with admin-dashboard's own already-configured MOJA_API_KEY, no new
 * cross-app credential needed.
 */
export async function syncCampaignsFromMoja(): Promise<CampaignSyncResult> {
  let mojaCampaigns: any[]
  try {
    const out: any[] = []
    let offset = 0
    const limit = 100
    while (true) {
      const res = await mojaGet<any>('campaigns', { limit, offset })
      const rows: any[] = res?.data ?? []
      out.push(...rows)
      if (!res?.meta?.has_more || rows.length === 0) break
      offset = res?.meta?.next_offset ?? offset + limit
      if (out.length >= 2000) break
    }
    mojaCampaigns = out
      .filter((c) => c?.id && !isInternalMojaCampaign(c?.name))
      .map((c) => ({
        id: String(c.id),
        name: String(c.name ?? ''),
        is_active: Boolean(c.is_active),
        payout: typeof c.payout === 'number' ? c.payout : c.payout != null ? Number(c.payout) || null : null,
      }))
  } catch (e: any) {
    return { ok: false, liveMojaCount: 0, campaignsMarkedLive: 0, campaignsMarkedOffline: 0, campaignsCreated: 0, error: e?.message ?? String(e) }
  }

  const liveIds = new Set(mojaCampaigns.filter((c) => c.is_active).map((c) => c.id))
  const mojaById = new Map(mojaCampaigns.map((c) => [c.id, c]))

  const localCampaigns = await prisma.campaign.findMany({
    select: { id: true, name: true, moja_campaign_id: true, moja_live: true },
  })
  const localByMojaId = new Map(localCampaigns.filter((c) => c.moja_campaign_id).map((c) => [c.moja_campaign_id as string, c]))
  const localByNameLower = new Map(localCampaigns.filter((c) => !c.moja_campaign_id).map((c) => [c.name.toLowerCase(), c]))

  const now = new Date()
  let markedLive = 0
  let markedOffline = 0
  let created = 0

  for (const c of localCampaigns) {
    const shouldBeLive = !!c.moja_campaign_id && liveIds.has(c.moja_campaign_id)
    if (shouldBeLive && !c.moja_live) markedLive++
    if (!shouldBeLive && c.moja_live) markedOffline++
    const mojaRow = c.moja_campaign_id ? mojaById.get(c.moja_campaign_id) : undefined
    await prisma.campaign.update({
      where: { id: c.id },
      data: { moja_live: shouldBeLive, moja_synced_at: now, ...(mojaRow?.payout != null ? { payout: mojaRow.payout } : {}) },
    })
  }

  for (const mc of mojaCampaigns) {
    if (localByMojaId.has(mc.id)) continue

    const unlinkedMatch = localByNameLower.get(mc.name.toLowerCase())
    if (unlinkedMatch) {
      await prisma.campaign.update({
        where: { id: unlinkedMatch.id },
        data: {
          moja_campaign_id: mc.id,
          moja_live: mc.is_active,
          moja_synced_at: now,
          ...(mc.payout != null ? { payout: mc.payout } : {}),
        },
      })
      if (mc.is_active) markedLive++
      continue
    }

    await prisma.campaign.create({
      data: {
        name: mc.name,
        payout: mc.payout ?? 0,
        // Hidden from vendors until a human reviews it on the Active Campaigns
        // page — Moja's raw campaign name can carry buyer-identifying text
        // (e.g. a buyer's own brand name), which must never reach the public
        // /apply page unreviewed. Previously defaulted to true, exposing every
        // brand-new Moja campaign immediately with no review step at all.
        is_active: false,
        moja_campaign_id: mc.id,
        moja_live: mc.is_active,
        moja_synced_at: now,
      },
    })
    created++
    if (mc.is_active) markedLive++
  }

  return { ok: true, liveMojaCount: liveIds.size, campaignsMarkedLive: markedLive, campaignsMarkedOffline: markedOffline, campaignsCreated: created }
}

export async function getMojaPublisherCounts(): Promise<{ active: number; paused: number; total: number }> {
  const out: any[] = []
  let offset = 0
  const limit = 100
  while (true) {
    const res = await mojaGet<any>('publishers', { limit, offset })
    const rows: any[] = res?.data ?? []
    out.push(...rows)
    const meta = res?.meta
    if (!meta?.has_more || rows.length === 0) break
    offset = meta?.next_offset ?? offset + limit
    if (out.length >= 2000) break
  }
  const active = out.filter((p) => p.is_active).length
  return { active, paused: out.length - active, total: out.length }
}

// ============================================================
// ServiceDirect reconciliation support
// ============================================================

export interface MojaServiceDirectCallRow {
  id: string // Moja's own call id — the call_log_id the bulk-adjust API expects
  campaign_id: string | null
  campaign_name: string | null
  effective_call_time: string // UTC
  inbound_from: string | null
  inbound_duration: number
  revenue_paid_out: number
  publisher_paid_out: number
}

// Pages through reporting/calls/query for the window and keeps only calls
// routed to the ServiceDirect buyer — every other caller in this file filters
// client-side the same way (no server-side buyer filter param exists on this
// endpoint), so this follows the same pattern as getMojaRevenueForPeriod above.
export async function getMojaServiceDirectCalls(from: Date, to: Date): Promise<MojaServiceDirectCallRow[]> {
  const out: MojaServiceDirectCallRow[] = []
  const seen = new Set<string>()
  let offset = 0
  const limit = 200

  while (true) {
    const res = await mojaPost<any>('reporting/calls/query', {
      start_date: mojaDateTime(from),
      end_date: mojaDateTime(to),
      timezone: 'UTC',
      limit,
      offset,
    })
    const rows: any[] = res?.data ?? []
    if (rows.length === 0) break

    for (const call of rows) {
      if (call.buyer_name !== 'ServiceDirect') continue
      const id = String(call.id ?? '')
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push({
        id,
        campaign_id: call.campaign_id != null ? String(call.campaign_id) : null,
        campaign_name: call.campaign_name || null,
        effective_call_time: call.effective_call_time_utc || call.effective_call_time || '',
        inbound_from: call.inbound_from || null,
        inbound_duration: num(call.inbound_duration),
        revenue_paid_out: round2(num(call.revenue_paid_out)),
        publisher_paid_out: round2(num(call.publisher_paid_out)),
      })
    }

    if (rows.length < limit) break
    offset += limit
    if (offset > 50000) break // safety cap
  }

  return out
}

export interface MojaBulkAdjustResult {
  ok: boolean
  updated_count?: number
  failed_call_log_ids?: string[]
  error?: string
  raw?: any
}

// Writes revenue_paid_out / publisher_paid_out directly onto specific Moja call
// log ids. Per Moja's own docs this REPLACES the value (not additive), and
// setting a field to 0 is the documented way to clear a conversion. Max 500 ids
// per call — reconciliation always calls this one call_log_id at a time, so
// that cap is never actually exercised here.
export async function bulkAdjustMojaPayout(
  callLogIds: string[],
  amounts: { revenue_paid_out?: number; publisher_paid_out?: number },
  adjustmentNote: string
): Promise<MojaBulkAdjustResult> {
  try {
    const raw = await mojaPost<any>('reporting/calls/payout/bulk-adjust', {
      call_log_ids: callLogIds,
      ...amounts,
      adjustment_note: adjustmentNote,
    })
    const failed: string[] = raw?.failed_call_log_ids ?? []
    return { ok: failed.length === 0, updated_count: raw?.updated_count, failed_call_log_ids: failed, raw }
  } catch (e: any) {
    return { ok: false, error: e?.message ?? String(e) }
  }
}
