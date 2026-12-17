export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getTDBuyerPayoutStats, type BuyerPayoutStats, type OfferPayoutRow, type BuyerPayoutRow } from '@/lib/trackdrive'
import { getMojaBuyerPayoutStats } from '@/lib/moja'

// Merges two BuyerPayoutStats results (TD + Moja) by offer name, then by buyer
// name within each offer, summing conversions/payout/revenue and re-deriving
// avg/min/max from the combined totals.
function mergePayoutStats(a: BuyerPayoutStats, b: BuyerPayoutStats): BuyerPayoutStats {
  const round2 = (n: number) => Math.round(n * 100) / 100
  const offerMap = new Map<string, { conversions: number; totalPayout: number; totalRevenue: number; minPayout: number; maxPayout: number; buyers: Map<string, { conversions: number; totalPayout: number; totalRevenue: number; minPayout: number; maxPayout: number }> }>()

  const addRow = (offer: string, buyer: string, row: { conversions: number; totalPayout: number; totalRevenue: number; minPayout: number; maxPayout: number }) => {
    if (!offerMap.has(offer)) offerMap.set(offer, { conversions: 0, totalPayout: 0, totalRevenue: 0, minPayout: Infinity, maxPayout: 0, buyers: new Map() })
    const o = offerMap.get(offer)!
    o.conversions += row.conversions
    o.totalPayout += row.totalPayout
    o.totalRevenue += row.totalRevenue
    if (row.minPayout > 0 && row.minPayout < o.minPayout) o.minPayout = row.minPayout
    if (row.maxPayout > o.maxPayout) o.maxPayout = row.maxPayout

    if (!o.buyers.has(buyer)) o.buyers.set(buyer, { conversions: 0, totalPayout: 0, totalRevenue: 0, minPayout: Infinity, maxPayout: 0 })
    const bAgg = o.buyers.get(buyer)!
    bAgg.conversions += row.conversions
    bAgg.totalPayout += row.totalPayout
    bAgg.totalRevenue += row.totalRevenue
    if (row.minPayout > 0 && row.minPayout < bAgg.minPayout) bAgg.minPayout = row.minPayout
    if (row.maxPayout > bAgg.maxPayout) bAgg.maxPayout = row.maxPayout
  }

  for (const source of [a, b]) {
    for (const offer of source.offers) {
      for (const buyer of offer.buyers) {
        addRow(offer.offer, buyer.buyer, buyer)
      }
    }
  }

  const buyerSet = new Set<string>()
  const offers: OfferPayoutRow[] = Array.from(offerMap.entries())
    .map(([offer, o]) => {
      const buyers: BuyerPayoutRow[] = Array.from(o.buyers.entries())
        .map(([buyer, bAgg]) => {
          buyerSet.add(buyer)
          return {
            buyer,
            conversions: bAgg.conversions,
            totalPayout: round2(bAgg.totalPayout),
            totalRevenue: round2(bAgg.totalRevenue),
            avgPayout: bAgg.conversions > 0 ? round2(bAgg.totalPayout / bAgg.conversions) : 0,
            minPayout: bAgg.minPayout === Infinity ? 0 : round2(bAgg.minPayout),
            maxPayout: round2(bAgg.maxPayout),
          }
        })
        .sort((x, y) => y.conversions - x.conversions)
      return {
        offer,
        conversions: o.conversions,
        totalPayout: round2(o.totalPayout),
        totalRevenue: round2(o.totalRevenue),
        avgPayout: o.conversions > 0 ? round2(o.totalPayout / o.conversions) : 0,
        minPayout: o.minPayout === Infinity ? 0 : round2(o.minPayout),
        maxPayout: round2(o.maxPayout),
        buyers,
      }
    })
    .sort((x, y) => y.conversions - x.conversions)

  const grand = offers.reduce(
    (acc, o) => {
      acc.conversions += o.conversions
      acc.totalPayout += o.totalPayout
      acc.totalRevenue += o.totalRevenue
      if (o.minPayout > 0 && o.minPayout < acc.minPayout) acc.minPayout = o.minPayout
      if (o.maxPayout > acc.maxPayout) acc.maxPayout = o.maxPayout
      return acc
    },
    { conversions: 0, totalPayout: 0, totalRevenue: 0, minPayout: Infinity, maxPayout: 0 },
  )

  return {
    offers,
    totals: {
      offers: offers.length,
      buyers: buyerSet.size,
      conversions: grand.conversions,
      totalPayout: round2(grand.totalPayout),
      totalRevenue: round2(grand.totalRevenue),
      avgPayout: grand.conversions > 0 ? round2(grand.totalPayout / grand.conversions) : 0,
      minPayout: grand.minPayout === Infinity ? 0 : round2(grand.minPayout),
      maxPayout: round2(grand.maxPayout),
    },
  }
}

// Buyers tab: payout performance per campaign/offer (and the buyers under each),
// so BSBW can tell prospective vendors the average / lowest / highest payout to
// expect when onboarding onto a campaign. Data is live from TrackDrive, so each
// load reflects the selected window (default = the current month).
export async function GET(request: Request) {
  const session = await getServerSession(authOptions)
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { searchParams } = new URL(request.url)
    const fromStr = searchParams.get('from') // YYYY-MM-DD
    const toStr = searchParams.get('to')     // YYYY-MM-DD

    // Default window: the current calendar month.
    const now = new Date()
    const defFrom = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`
    const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate()
    const defTo = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

    const f = fromStr || defFrom
    const t = toStr || defTo
    const [fy, fm, fd] = f.split('-').map(Number)
    const [ty, tm, td] = t.split('-').map(Number)
    const from = new Date(Date.UTC(fy, fm - 1, fd, 0, 0, 0))
    const to = new Date(Date.UTC(ty, tm - 1, td, 23, 59, 59, 999))

    // TrackDrive is retired (no new data post-cutover) but left in place so
    // historical periods still compute correctly; Moja is the live source.
    const [tdStats, mojaStats] = await Promise.all([
      getTDBuyerPayoutStats(from, to).catch(() => ({ offers: [], totals: { offers: 0, buyers: 0, conversions: 0, totalPayout: 0, totalRevenue: 0, avgPayout: 0, minPayout: 0, maxPayout: 0 } } as BuyerPayoutStats)),
      getMojaBuyerPayoutStats(from, to).catch(() => ({ offers: [], totals: { offers: 0, buyers: 0, conversions: 0, totalPayout: 0, totalRevenue: 0, avgPayout: 0, minPayout: 0, maxPayout: 0 } })),
    ])
    const stats = mergePayoutStats(tdStats, mojaStats)

    return NextResponse.json({ from: f, to: t, ...stats })
  } catch (err) {
    console.error('Buyers report error:', err)
    return NextResponse.json({ error: 'Failed to load buyers report' }, { status: 500 })
  }
}
