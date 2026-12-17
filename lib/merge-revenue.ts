import { RevenueBreakdownRow, VendorRevenueRow, VendorCampaignRevenueRow } from '@/lib/types'

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

// Merge two flat revenue breakdowns (by buyer or by offer) by name, summing
// revenue/payout/conversions. Case-insensitive key so "Home Insurance" from two
// sources collapses into one row. Result is sorted by revenue desc.
export function mergeBreakdown(
  a: RevenueBreakdownRow[] = [],
  b: RevenueBreakdownRow[] = [],
): RevenueBreakdownRow[] {
  const map = new Map<string, RevenueBreakdownRow>()
  for (const row of [...a, ...b]) {
    if (!row?.name) continue
    const key = row.name.trim().toLowerCase()
    const existing = map.get(key)
    if (existing) {
      existing.revenue = round2(existing.revenue + (row.revenue || 0))
      existing.payout = round2(existing.payout + (row.payout || 0))
      existing.conversions += row.conversions || 0
    } else {
      map.set(key, {
        name: row.name,
        revenue: round2(row.revenue || 0),
        payout: round2(row.payout || 0),
        conversions: row.conversions || 0,
      })
    }
  }
  return Array.from(map.values()).sort((x, y) => y.revenue - x.revenue)
}

function mergeCampaigns(
  a: VendorCampaignRevenueRow[] = [],
  b: VendorCampaignRevenueRow[] = [],
): VendorCampaignRevenueRow[] {
  const map = new Map<string, VendorCampaignRevenueRow>()
  for (const row of [...a, ...b]) {
    const key = `${(row.campaign || '').trim().toLowerCase()}|||${(row.buyer || '').trim().toLowerCase()}`
    const existing = map.get(key)
    if (existing) {
      existing.revenue = round2(existing.revenue + (row.revenue || 0))
      existing.payout = round2(existing.payout + (row.payout || 0))
      existing.conversions += row.conversions || 0
    } else {
      map.set(key, {
        campaign: row.campaign,
        buyer: row.buyer,
        revenue: round2(row.revenue || 0),
        payout: round2(row.payout || 0),
        conversions: row.conversions || 0,
      })
    }
  }
  return Array.from(map.values()).sort((x, y) => y.revenue - x.revenue)
}

// Merge two vendor breakdowns by vendor name, merging their nested campaigns.
export function mergeVendors(
  a: VendorRevenueRow[] = [],
  b: VendorRevenueRow[] = [],
): VendorRevenueRow[] {
  const map = new Map<string, VendorRevenueRow>()
  for (const row of [...a, ...b]) {
    if (!row?.name) continue
    const key = row.name.trim().toLowerCase()
    const existing = map.get(key)
    if (existing) {
      existing.revenue = round2(existing.revenue + (row.revenue || 0))
      existing.payout = round2(existing.payout + (row.payout || 0))
      existing.conversions += row.conversions || 0
      existing.campaigns = mergeCampaigns(existing.campaigns, row.campaigns)
    } else {
      map.set(key, {
        name: row.name,
        revenue: round2(row.revenue || 0),
        payout: round2(row.payout || 0),
        conversions: row.conversions || 0,
        campaigns: mergeCampaigns(row.campaigns, []),
      })
    }
  }
  return Array.from(map.values()).sort((x, y) => y.revenue - x.revenue)
}
