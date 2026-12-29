// Shared report-computation functions behind /api/billing/all-buyers-report and
// /api/billing/all-vendors-report. Extracted out of those route handlers so that
// OTHER server-side code (buyer-terms, billing-dues) can call the same logic
// in-process instead of self-fetching the route's own public URL — a self-HTTP-call
// from this app back to its own hosted domain has been observed to fail unreliably
// on Abacus (same family of issue as the platform-level 503 seen on brand-new
// webhook routes), while the exact same computation called directly in-process is
// just a normal function call with no network round-trip to go wrong.
import { prisma } from './db'
import { buyerParentKey, buyerParentLabel, getPaymentDueDate, dedupePaidRecords } from './billing-utils'
import { getMojaBillingCallsForPeriod } from './moja'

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

function parsePeriod(periodStart: string, periodEnd: string): { from: Date; to: Date } {
  const [sy, sm, sd] = periodStart.split('-').map(Number)
  const [ey, em, ed] = periodEnd.split('-').map(Number)
  return {
    from: new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0)),
    to: new Date(Date.UTC(ey, em - 1, ed, 23, 59, 59, 999)),
  }
}

// ---------- Buyers report ----------

interface BuyerCallRow {
  id: number
  created_at: string
  offer: string
  offer_id: number
  buyer: string
  buyer_id: number | string
  total_duration: number
  answered_duration: number
  payout: number
  traffic_source_payout: number
  revenue: number
  buyer_revenue: number
}

async function fetchAllConvertedCallsForBuyers(from: Date, to: Date): Promise<BuyerCallRow[]> {
  const allCalls: BuyerCallRow[] = []
  let page = 1
  const perPage = 250

  while (true) {
    const url = new URL(`${TD_BASE_URL}/calls`)
    url.searchParams.set('per_page', String(perPage))
    url.searchParams.set('page', String(page))
    url.searchParams.set('buyer_converted', 'true')
    url.searchParams.set('root', 'false')
    url.searchParams.set('created_at_from', formatTDDate(from))
    url.searchParams.set('created_at_to', formatTDDate(to))
    url.searchParams.set('time_zone', 'UTC')
    url.searchParams.set('columns', 'id,created_at,offer,offer_id,buyer,buyer_id,total_duration,answered_duration,payout,traffic_source_payout,revenue,buyer_revenue')

    const res = await fetch(url.toString(), {
      headers: { 'Authorization': getAuthHeader(), 'Accept': 'application/json' },
      cache: 'no-store',
    })

    if (!res.ok) {
      console.error(`TD API error (all-buyers): ${res.status}`)
      break
    }

    const calls = await res.json()
    const arr = Array.isArray(calls) ? calls : (calls?.calls || [])
    if (!arr || arr.length === 0) break

    allCalls.push(...arr)
    if (arr.length < perPage) break
    page++
    if (page > 40) break // Safety: max 10000 calls
  }

  return allCalls
}

interface BuyerCampaignAgg {
  td_buyer_id: string
  campaign: string
  calls: number
  revenue: number
  payout: number
}

interface BuyerAgg {
  parentKey: string
  buyer_name: string
  totalCalls: number
  totalRevenue: number
  totalPayout: number
  campaigns: Map<string, BuyerCampaignAgg>
}

export async function computeAllBuyersReport(periodStart: string, periodEnd: string) {
  const { from, to } = parsePeriod(periodStart, periodEnd)

  const [calls, mojaCalls] = await Promise.all([
    fetchAllConvertedCallsForBuyers(from, to),
    getMojaBillingCallsForPeriod(from, to),
  ])

  const exclusions = await prisma.buyer_invoice_call_exclusion.findMany({
    where: { period_start: { gte: from }, period_end: { lte: to } },
    select: { td_call_id: true },
  })
  const excludedIds = new Set(exclusions.map((e) => e.td_call_id))

  const byBuyer = new Map<string, BuyerAgg>()

  function addCall(childId: string, buyerName: string, rev: number, pay: number, isMojaSource = false) {
    if (!childId) return
    // buyerParentKey/buyerParentLabel exist to roll up TrackDrive's per-campaign
    // "buyer" naming convention ("CHM - Pest Control", "CHM Auto") under one real
    // company by its leading token. Moja's buyer field is already the clean, full
    // company name ("7 Made Media", "Broad Base Media") with no such convention to
    // unpick - running it through the same first-word split truncated every Moja
    // buyer down to one word ("7", "Broad", "Scale").
    const pKey = isMojaSource ? (buyerName || 'Unknown').trim().toUpperCase() : buyerParentKey(buyerName)
    const label = isMojaSource ? (buyerName || 'Unknown').trim() : buyerParentLabel(buyerName)
    if (!byBuyer.has(pKey)) {
      byBuyer.set(pKey, {
        parentKey: pKey,
        buyer_name: label,
        totalCalls: 0,
        totalRevenue: 0,
        totalPayout: 0,
        campaigns: new Map(),
      })
    }
    const b = byBuyer.get(pKey)!
    b.totalCalls++
    b.totalRevenue += rev
    b.totalPayout += pay

    if (!b.campaigns.has(childId)) {
      b.campaigns.set(childId, { td_buyer_id: childId, campaign: buyerName || `Buyer ${childId}`, calls: 0, revenue: 0, payout: 0 })
    }
    const c = b.campaigns.get(childId)!
    c.calls++
    c.revenue += rev
    c.payout += pay
    if ((!c.campaign || c.campaign === `Buyer ${childId}`) && buyerName) c.campaign = buyerName
  }

  for (const call of calls) {
    if (excludedIds.has(String(call.id))) continue
    const childId = String(call.buyer_id ?? '')
    const rev = parseFloat(String(call.revenue)) || parseFloat(String(call.buyer_revenue)) || 0
    const pay = parseFloat(String(call.traffic_source_payout)) || parseFloat(String(call.payout)) || 0
    addCall(childId, call.buyer || '', rev, pay)
  }

  for (const call of mojaCalls) {
    addCall(call.buyer_id, call.buyer, call.revenue, call.traffic_source_payout, true)
  }

  const contacts = await prisma.buyer_billing_contact.findMany({
    select: { td_buyer_id: true, email: true, is_default: true },
  })
  const contactCountByBuyer = new Map<string, number>()
  for (const c of contacts) {
    contactCountByBuyer.set(c.td_buyer_id, (contactCountByBuyer.get(c.td_buyer_id) || 0) + 1)
  }

  const invoiceRecords = await prisma.buyer_invoice_record.findMany({
    where: {
      period_start: { gte: from },
      period_end: { lte: to },
    },
    select: { td_buyer_id: true, amount: true, status: true, sent_at: true, period_start: true, period_end: true },
  })
  const paidByBuyer = new Map<string, number>()
  const sentByBuyer = new Map<string, boolean>()
  const paidRecordsByBuyer = new Map<string, typeof invoiceRecords>()
  for (const r of invoiceRecords) {
    if (r.status === 'paid') {
      if (!paidRecordsByBuyer.has(r.td_buyer_id)) paidRecordsByBuyer.set(r.td_buyer_id, [])
      paidRecordsByBuyer.get(r.td_buyer_id)!.push(r)
    }
    if (r.sent_at) sentByBuyer.set(r.td_buyer_id, true)
  }
  for (const [key, recs] of paidRecordsByBuyer) {
    paidByBuyer.set(key, dedupePaidRecords(recs).reduce((s, r) => s + (Number(r.amount) || 0), 0))
  }

  const parentKeys = new Set<string>([...byBuyer.keys()])
  for (const r of invoiceRecords) parentKeys.add(r.td_buyer_id)

  const buyers = Array.from(parentKeys).map((pKey) => {
    const agg = byBuyer.get(pKey)
    const totalRevenue = agg ? Math.round(agg.totalRevenue * 100) / 100 : 0
    const totalPayout = agg ? Math.round(agg.totalPayout * 100) / 100 : 0
    const paid = Math.round((paidByBuyer.get(pKey) || 0) * 100) / 100
    const owed = Math.round(Math.max(0, totalRevenue - paid) * 100) / 100

    const campaigns = agg
      ? Array.from(agg.campaigns.values())
          .map((c) => ({
            td_buyer_id: c.td_buyer_id,
            campaign: c.campaign,
            calls: c.calls,
            revenue: Math.round(c.revenue * 100) / 100,
            payout: Math.round(c.payout * 100) / 100,
            margin: Math.round((c.revenue - c.payout) * 100) / 100,
          }))
          .sort((a, b) => b.revenue - a.revenue)
      : []

    const childBuyerIds = campaigns.map((c) => c.td_buyer_id)

    let status: 'paid' | 'partial' | 'unpaid' | 'none' = 'none'
    if (totalRevenue > 0) {
      if (paid <= 0) status = 'unpaid'
      else if (owed <= 0.005) status = 'paid'
      else status = 'partial'
    }

    return {
      td_buyer_id: pKey,
      parentKey: pKey,
      buyer_name: agg?.buyer_name || pKey,
      childBuyerIds,
      savedContactCount: contactCountByBuyer.get(pKey) || 0,
      invoiceSent: sentByBuyer.get(pKey) || false,
      totalCalls: agg?.totalCalls || 0,
      totalRevenue,
      totalPayout,
      margin: Math.round((totalRevenue - totalPayout) * 100) / 100,
      paid,
      owed,
      status,
      campaigns,
    }
  })
  .sort((a, b) => {
    if (b.totalRevenue !== a.totalRevenue) return b.totalRevenue - a.totalRevenue
    return a.buyer_name.localeCompare(b.buyer_name)
  })

  const totals = buyers.reduce(
    (acc, b) => {
      acc.totalCalls += b.totalCalls
      acc.totalRevenue += b.totalRevenue
      acc.totalPayout += b.totalPayout
      acc.paid += b.paid
      acc.owed += b.owed
      return acc
    },
    { totalCalls: 0, totalRevenue: 0, totalPayout: 0, paid: 0, owed: 0 }
  )
  totals.totalRevenue = Math.round(totals.totalRevenue * 100) / 100
  totals.totalPayout = Math.round(totals.totalPayout * 100) / 100
  totals.paid = Math.round(totals.paid * 100) / 100
  totals.owed = Math.round(totals.owed * 100) / 100
  const totalMargin = Math.round((totals.totalRevenue - totals.totalPayout) * 100) / 100

  const paymentDueDate = getPaymentDueDate(to)

  return {
    periodStart,
    periodEnd,
    paymentDueDate,
    totals: { ...totals, margin: totalMargin },
    buyerCount: buyers.length,
    activeBuyerCount: buyers.filter((b) => b.totalRevenue > 0).length,
    buyers,
  }
}

// ---------- Vendors report ----------

interface VendorCallRow {
  id: number
  created_at: string
  offer: string
  offer_id: number
  traffic_source: string
  traffic_source_id: number | string
  total_duration: number
  answered_duration: number
  traffic_source_payout: number
  payout: number
  revenue: number
  buyer_revenue: number
}

async function fetchAllConvertedCallsForVendors(from: Date, to: Date): Promise<VendorCallRow[]> {
  const allCalls: VendorCallRow[] = []
  let page = 1
  const perPage = 250

  while (true) {
    const url = new URL(`${TD_BASE_URL}/calls`)
    url.searchParams.set('per_page', String(perPage))
    url.searchParams.set('page', String(page))
    url.searchParams.set('buyer_converted', 'true')
    url.searchParams.set('root', 'false')
    url.searchParams.set('created_at_from', formatTDDate(from))
    url.searchParams.set('created_at_to', formatTDDate(to))
    url.searchParams.set('time_zone', 'UTC')
    url.searchParams.set('columns', 'id,created_at,offer,offer_id,traffic_source,traffic_source_id,total_duration,answered_duration,traffic_source_payout,payout,revenue,buyer_revenue')

    const res = await fetch(url.toString(), {
      headers: { 'Authorization': getAuthHeader(), 'Accept': 'application/json' },
      cache: 'no-store',
    })

    if (!res.ok) {
      console.error(`TD API error: ${res.status}`)
      break
    }

    const calls = await res.json()
    if (!calls || !Array.isArray(calls) || calls.length === 0) break

    allCalls.push(...calls)
    if (calls.length < perPage) break
    page++
    if (page > 40) break // Safety: max 10000 calls
  }

  return allCalls
}

interface VendorOfferAgg {
  offer: string
  offerId: number | string
  calls: number
  payout: number
  revenue: number
}

interface VendorAgg {
  td_source_id: string
  td_source_name: string
  totalCalls: number
  totalPayout: number
  totalRevenue: number
  offers: Map<string, VendorOfferAgg>
}

export async function computeAllVendorsReport(periodStart: string, periodEnd: string) {
  const { from, to } = parsePeriod(periodStart, periodEnd)

  const [calls, mojaCalls] = await Promise.all([
    fetchAllConvertedCallsForVendors(from, to),
    getMojaBillingCallsForPeriod(from, to),
  ])

  function aggregate(rows: { key: string; name: string; offer: string; offerId: number | string; payout: number; revenue: number }[]): Map<string, VendorAgg> {
    const map = new Map<string, VendorAgg>()
    for (const r of rows) {
      if (!r.key) continue
      if (!map.has(r.key)) {
        map.set(r.key, { td_source_id: r.key, td_source_name: r.name, totalCalls: 0, totalPayout: 0, totalRevenue: 0, offers: new Map() })
      }
      const v = map.get(r.key)!
      v.totalCalls++
      v.totalPayout += r.payout
      v.totalRevenue += r.revenue
      if (!v.td_source_name && r.name) v.td_source_name = r.name
      if (!v.offers.has(r.offer)) v.offers.set(r.offer, { offer: r.offer, offerId: r.offerId, calls: 0, payout: 0, revenue: 0 })
      const o = v.offers.get(r.offer)!
      o.calls++
      o.payout += r.payout
      o.revenue += r.revenue
    }
    return map
  }

  const byVendor = aggregate(
    calls.map((call) => ({
      key: String(call.traffic_source_id ?? ''),
      name: call.traffic_source || '',
      offer: call.offer || 'Unknown',
      offerId: call.offer_id,
      payout: parseFloat(String(call.traffic_source_payout)) || parseFloat(String(call.payout)) || 0,
      revenue: parseFloat(String(call.revenue)) || parseFloat(String(call.buyer_revenue)) || 0,
    }))
  )

  const byMojaPublisher = aggregate(
    mojaCalls.map((call) => ({
      key: call.traffic_source_id,
      name: call.traffic_source,
      offer: call.offer,
      offerId: call.offer_id,
      payout: call.traffic_source_payout,
      revenue: call.revenue,
    }))
  )

  const localVendors = await prisma.vendor_profile.findMany({
    select: {
      id: true,
      company_name: true,
      contact_name: true,
      email: true,
      td_source_id: true,
      td_source_name: true,
      moja_publisher_id: true,
      status: true,
    },
  })
  const localByTdId = new Map<string, typeof localVendors[0]>()
  const localByMojaId = new Map<string, typeof localVendors[0]>()
  for (const v of localVendors) {
    if (v.td_source_id) localByTdId.set(String(v.td_source_id), v)
    if (v.moja_publisher_id) localByMojaId.set(v.moja_publisher_id, v)
  }

  const paidRecords = await prisma.vendor_payment_record.findMany({
    where: {
      status: 'paid',
      period_start: { gte: from },
      period_end: { lte: to },
    },
    select: { vendor_id: true, amount: true },
  })
  const paidByVendorId = new Map<string, number>()
  for (const r of paidRecords) {
    const prev = paidByVendorId.get(r.vendor_id) || 0
    paidByVendorId.set(r.vendor_id, prev + (Number(r.amount) || 0))
  }

  const round2 = (n: number) => Math.round(n * 100) / 100
  const rowKeys = new Set<string>()
  for (const v of localVendors) {
    if (v.td_source_id || v.moja_publisher_id) rowKeys.add(`local:${v.id}`)
  }
  for (const tdId of byVendor.keys()) {
    if (!localByTdId.has(tdId)) rowKeys.add(`td:${tdId}`)
  }
  for (const pubId of byMojaPublisher.keys()) {
    if (!localByMojaId.has(pubId)) rowKeys.add(`moja:${pubId}`)
  }

  const vendors = Array.from(rowKeys).map((rowKey) => {
    const sep = rowKey.indexOf(':')
    const kind = rowKey.slice(0, sep)
    const key = rowKey.slice(sep + 1)

    let local: (typeof localVendors)[0] | undefined
    let tdAgg: VendorAgg | undefined
    let mojaAgg: VendorAgg | undefined
    let tdId = ''

    if (kind === 'local') {
      local = localVendors.find((v) => v.id === key)
      if (local?.td_source_id) {
        tdId = String(local.td_source_id)
        tdAgg = byVendor.get(tdId)
      }
      if (local?.moja_publisher_id) mojaAgg = byMojaPublisher.get(local.moja_publisher_id)
    } else if (kind === 'td') {
      tdId = key
      tdAgg = byVendor.get(key)
    } else {
      mojaAgg = byMojaPublisher.get(key)
    }

    const totalCalls = (tdAgg?.totalCalls || 0) + (mojaAgg?.totalCalls || 0)
    const totalPayout = round2((tdAgg?.totalPayout || 0) + (mojaAgg?.totalPayout || 0))
    const totalRevenue = round2((tdAgg?.totalRevenue || 0) + (mojaAgg?.totalRevenue || 0))
    const paid = local ? round2(paidByVendorId.get(local.id) || 0) : 0
    const owed = round2(Math.max(0, totalPayout - paid))

    const offerMap = new Map<string, { offer: string; offerId: number | string; calls: number; payout: number; revenue: number }>()
    for (const agg of [tdAgg, mojaAgg]) {
      if (!agg) continue
      for (const o of agg.offers.values()) {
        const existing = offerMap.get(o.offer) || { offer: o.offer, offerId: o.offerId, calls: 0, payout: 0, revenue: 0 }
        existing.calls += o.calls
        existing.payout += o.payout
        existing.revenue += o.revenue
        offerMap.set(o.offer, existing)
      }
    }
    const offerBreakdown = Array.from(offerMap.values())
      .map((o) => ({ ...o, payout: round2(o.payout), revenue: round2(o.revenue), margin: round2(o.revenue - o.payout) }))
      .sort((a, b) => b.payout - a.payout)

    let status: 'paid' | 'partial' | 'unpaid' | 'none' = 'none'
    if (totalPayout > 0) {
      if (paid <= 0) status = 'unpaid'
      else if (owed <= 0.005) status = 'paid'
      else status = 'partial'
    }

    return {
      rowKey,
      td_source_id: tdId || (local?.td_source_id ? String(local.td_source_id) : ''),
      vendorId: local?.id || null,
      company_name: local?.company_name || tdAgg?.td_source_name || mojaAgg?.td_source_name || 'Unknown',
      contact_name: local?.contact_name || '',
      email: local?.email || '',
      td_source_name: local?.td_source_name || tdAgg?.td_source_name || mojaAgg?.td_source_name || '',
      hasLocalProfile: !!local,
      totalCalls,
      totalPayout,
      totalRevenue,
      margin: round2(totalRevenue - totalPayout),
      paid,
      owed,
      status,
      offerBreakdown,
    }
  })
  .sort((a, b) => {
    if (b.totalPayout !== a.totalPayout) return b.totalPayout - a.totalPayout
    return a.company_name.localeCompare(b.company_name)
  })

  const totals = vendors.reduce(
    (acc, v) => {
      acc.totalCalls += v.totalCalls
      acc.totalPayout += v.totalPayout
      acc.totalRevenue += v.totalRevenue
      acc.paid += v.paid
      acc.owed += v.owed
      return acc
    },
    { totalCalls: 0, totalPayout: 0, totalRevenue: 0, paid: 0, owed: 0 }
  )
  totals.totalPayout = Math.round(totals.totalPayout * 100) / 100
  totals.totalRevenue = Math.round(totals.totalRevenue * 100) / 100
  totals.paid = Math.round(totals.paid * 100) / 100
  totals.owed = Math.round(totals.owed * 100) / 100
  const totalMargin = Math.round((totals.totalRevenue - totals.totalPayout) * 100) / 100

  const paymentDueDate = getPaymentDueDate(to)

  return {
    periodStart,
    periodEnd,
    paymentDueDate,
    totals: { ...totals, margin: totalMargin },
    vendorCount: vendors.length,
    activeVendorCount: vendors.filter((v) => v.totalPayout > 0).length,
    vendors,
  }
}
