// Billing dues tracker — surfaces buyer invoices and vendor payouts that are
// approaching or past their due date so staff don't have to remember to check
// manually (the CEO's own stated problem: "I can't do it all in my head").
//
// Deliberately does NOT re-derive revenue/payout dollar amounts itself — the
// existing all-buyers-report/all-vendors-report computations (the same ones the
// Billing tab itself shows) are the source of truth for that. This module only adds
// a due-date/notification layer on top, matched against whichever of those two
// buyers/vendors actually have real activity — not just ones with a buyer_profile or
// signed insertion_order on file (see computeBuyerDues/computeVendorDues below for
// why that distinction matters: most buyers and some vendors have no such record).
// That keeps zero risk of this feature ever showing a wrong dollar figure, while
// still covering real money the Billing tab itself would show as owed.
import { prisma } from './db'

export const DEFAULT_NET_TERMS_DAYS = 30
// How many days before the due date a buyer's invoice/vendor payout gets flagged.
// Was 7 (matching the CEO's original "invoicing like 7 days before its due"); tightened
// to 3 on 2026-10-20 at the CEO's explicit request, for both buyers and vendors.
export const INVOICE_LEAD_DAYS = 3

/** The most recently ENDED full calendar month, in UTC — same convention as
 * getBillingPeriods()/getPaymentDueDate() in billing-utils.ts (periods are always
 * full calendar months, payment terms are Net-X from the period end). */
export function getMostRecentEndedMonth(asOf: Date = new Date()): { start: Date; end: Date } {
  const y = asOf.getUTCFullYear()
  const m = asOf.getUTCMonth()
  // Last millisecond of the previous month = first of this month, minus 1ms.
  const end = new Date(Date.UTC(y, m, 1) - 1)
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1))
  return { start, end }
}

export function computeDueDate(periodEnd: Date, netTermsDays: number | null | undefined): Date {
  const days = netTermsDays ?? DEFAULT_NET_TERMS_DAYS
  return new Date(periodEnd.getTime() + days * 24 * 60 * 60 * 1000)
}

export interface BuyerCampaignBreakdown {
  campaign: string
  calls: number
  revenue: number
  payout: number
  margin: number
}

export interface BuyerDueItem {
  buyerId: string | null
  tdBuyerId: string
  buyerName: string
  buyerEmail: string | null
  periodStart: string
  periodEnd: string
  dueDate: string
  daysUntilDue: number // negative = overdue
  /** 'no_invoice_yet'/'unsent' come from the profile-only (no report) path below.
   * 'unpaid'/'partial' come from the report-based path and mirror the Billing tab's
   * own status for that buyer exactly. */
  status: 'no_invoice_yet' | 'unsent' | 'unpaid' | 'partial'
  amount: number | null
  netTermsDays: number
  /** Per-campaign call counts and $ for this buyer in this period, straight from
   * all-buyers-report. Empty on the profile-only (no report) path, since there's no
   * report pulled there to get a breakdown from. */
  campaigns: BuyerCampaignBreakdown[]
  /** The underlying numeric TrackDrive/Moja buyer ids rolled up under tdBuyerId's
   * parent key — needed to call /api/billing/buyer-report (which takes child ids,
   * not the parent key) when sending an invoice. Empty on the profile-only path. */
  childBuyerIds: string[]
}

/** Buyers whose invoice for the most recently ended month is within the lead window
 * or overdue, and hasn't been sent/marked paid yet.
 *
 * Two modes:
 * - `fetchBuyerReport` provided (dashboard, session-authenticated): pulls the real
 *   buyer list straight from all-buyers-report — the same source Billing itself
 *   shows — so EVERY buyer with real call activity is covered, not just ones with a
 *   buyer_profile row. buyer_profile is only consulted for email/custom net terms
 *   when one happens to exist.
 * - `fetchBuyerReport` omitted (scheduler/shared-key path, no session to call the
 *   report endpoint with): falls back to the old buyer_profile + buyer_invoice_record
 *   check. This only covers buyers that have been onboarded with a profile row —
 *   a real, known limitation (same shape as the vendor-dues scheduler gap documented
 *   in app/api/billing/dues/route.ts), not a bug in this fallback itself. */
export async function computeBuyerDues(
  asOf: Date = new Date(),
  fetchBuyerReport?: (
    periodStart: string,
    periodEnd: string,
  ) => Promise<{
    buyers: Array<{
      td_buyer_id: string
      buyer_name: string
      owed: number
      status: string
      childBuyerIds: string[]
      campaigns: Array<{ campaign: string; calls: number; revenue: number; payout: number; margin: number }>
    }>
  }>,
): Promise<BuyerDueItem[]> {
  const { start, end } = getMostRecentEndedMonth(asOf)
  const now = asOf.getTime()
  const periodStartStr = start.toISOString().split('T')[0]
  const periodEndStr = end.toISOString().split('T')[0]

  const profiles = await prisma.buyer_profile.findMany({
    where: { status: 'active' },
    select: { id: true, td_buyer_id: true, company_name: true, email: true, net_terms_days: true },
  })
  const profileByTdBuyerId = new Map(profiles.filter((p) => p.td_buyer_id).map((p) => [p.td_buyer_id as string, p]))

  if (!fetchBuyerReport) {
    const items: BuyerDueItem[] = []
    for (const buyer of profiles) {
      if (!buyer.td_buyer_id) continue
      const tdBuyerId = buyer.td_buyer_id
      const record = await prisma.buyer_invoice_record.findUnique({
        where: { td_buyer_id_period_start_period_end: { td_buyer_id: tdBuyerId, period_start: start, period_end: end } },
      })
      if (record?.sent_at || record?.status === 'paid') continue

      const dueDate = computeDueDate(end, buyer.net_terms_days)
      const daysUntilDue = Math.ceil((dueDate.getTime() - now) / 86400000)
      if (daysUntilDue > INVOICE_LEAD_DAYS) continue

      items.push({
        buyerId: buyer.id,
        tdBuyerId,
        buyerName: buyer.company_name,
        buyerEmail: buyer.email,
        periodStart: periodStartStr,
        periodEnd: periodEndStr,
        dueDate: dueDate.toISOString().split('T')[0],
        daysUntilDue,
        status: record ? 'unsent' : 'no_invoice_yet',
        amount: record ? Number(record.amount) : null,
        netTermsDays: buyer.net_terms_days ?? DEFAULT_NET_TERMS_DAYS,
        campaigns: [],
        childBuyerIds: [],
      })
    }
    return items.sort((a, b) => a.daysUntilDue - b.daysUntilDue)
  }

  let report: Awaited<ReturnType<typeof fetchBuyerReport>>
  try {
    report = await fetchBuyerReport(periodStartStr, periodEndStr)
  } catch {
    return []
  }

  const items: BuyerDueItem[] = []
  for (const row of report.buyers) {
    if (row.status === 'paid' || row.status === 'none' || row.owed <= 0.005) continue

    const profile = profileByTdBuyerId.get(row.td_buyer_id)
    const dueDate = computeDueDate(end, profile?.net_terms_days)
    const daysUntilDue = Math.ceil((dueDate.getTime() - now) / 86400000)
    if (daysUntilDue > INVOICE_LEAD_DAYS) continue

    items.push({
      buyerId: profile?.id ?? null,
      tdBuyerId: row.td_buyer_id,
      buyerName: profile?.company_name ?? row.buyer_name,
      buyerEmail: profile?.email ?? null,
      periodStart: periodStartStr,
      periodEnd: periodEndStr,
      dueDate: dueDate.toISOString().split('T')[0],
      daysUntilDue,
      status: row.status === 'partial' ? 'partial' : 'unpaid',
      amount: row.owed,
      netTermsDays: profile?.net_terms_days ?? DEFAULT_NET_TERMS_DAYS,
      campaigns: (row.campaigns ?? []).map((c) => ({
        campaign: c.campaign,
        calls: c.calls,
        revenue: c.revenue,
        payout: c.payout,
        margin: c.margin,
      })),
      childBuyerIds: row.childBuyerIds ?? [],
    })
  }

  return items.sort((a, b) => a.daysUntilDue - b.daysUntilDue)
}

// ---------------------------------------------------------------------------
// Vendor payout dues — confirmed real convention (2026-10-20): each insertion_order
// has its own billing_cycle like "monthly_net30", "bi-weekly_net15", "weekly" (same
// format already parsed for display by formatBillingCycle() in billing-utils.ts — this
// is the same source of truth, not a separate invented one). "Monthly Net 30" means
// the period is a calendar month (~30 days) and payment is due 30 more days after that
// period ends — i.e. ~60 days after the period started, confirmed by the user.
// ---------------------------------------------------------------------------

export function parseBillingCycle(value: string | null | undefined): { periodDays: number; netDays: number } {
  const v = (value || '').trim().toLowerCase()
  const netMatch = v.match(/net\s*-?\s*(\d+)/)
  const explicitNet = netMatch ? parseInt(netMatch[1], 10) : null

  if (v.includes('month')) return { periodDays: 30, netDays: explicitNet ?? 30 }
  if (v.includes('bi-week') || v.includes('biweek') || v.includes('bi_week')) {
    return { periodDays: 14, netDays: explicitNet ?? 15 }
  }
  if (v.includes('week')) return { periodDays: 7, netDays: explicitNet ?? 0 }

  // Unset/unrecognized — fall back to the codebase's own documented baseline
  // ("Payment terms are Monthly, Net 30" — see getPaymentDueDate in billing-utils.ts).
  return { periodDays: 30, netDays: 30 }
}

/** The most recently ended period for a given period length. Calendar months (30) use
 * real calendar-month boundaries (not a flat 30 days, so short/long months are exact)
 * regardless of anchor — invoicing by calendar month is standard even for a vendor who
 * started mid-month, since there's simply no call activity before they started.
 * Weekly/bi-weekly use flat N-day windows anchored to `anchor` (the actual date we
 * started working with this vendor under these terms — their IO's effective_date) when
 * one is known, so "every other Tuesday" actually lines up with when that pay-period
 * plan began; falling back to a fixed stable epoch only when no anchor is available
 * (e.g. this vendor has no signed IO at all, so there's no real start date to anchor to)
 * so "the current period" still doesn't drift run to run. */
export function getMostRecentEndedPeriodForCycle(
  periodDays: number,
  asOf: Date = new Date(),
  anchor?: Date | null,
): { start: Date; end: Date } {
  if (periodDays === 30) return getMostRecentEndedMonth(asOf)

  const epoch = anchor ? anchor.getTime() : Date.UTC(2020, 0, 5) // arbitrary stable Sunday anchor
  const msPerPeriod = periodDays * 86400000
  const periodsElapsed = Math.floor((asOf.getTime() - epoch) / msPerPeriod)
  const currentPeriodStart = epoch + periodsElapsed * msPerPeriod
  const end = new Date(currentPeriodStart - 1)
  const start = new Date(currentPeriodStart - msPerPeriod)
  return { start, end }
}

export interface VendorOfferBreakdown {
  offer: string
  calls: number
  payout: number
  revenue: number
  margin: number
}

export interface VendorDueItem {
  vendorId: string
  tdSourceId: string
  vendorName: string
  /** The campaign whose signed IO determined these billing terms, or a fallback
   * label when the vendor has no signed IO at all (so default Net 30 was used) —
   * NOT a per-campaign amount breakdown; `amount` is this vendor's total owed for
   * the period, same as the Billing tab shows for them. */
  campaignName: string
  billingCycleRaw: string | null
  periodStart: string
  periodEnd: string
  dueDate: string
  daysUntilDue: number
  amount: number
  /** Per-offer/campaign call counts and $ for this vendor in this period, straight
   * from all-vendors-report — lets the UI expand a row into "which campaigns, how
   * many calls" without re-deriving anything. */
  offerBreakdown: VendorOfferBreakdown[]
}

/** Vendor payouts due soon/overdue. Checks EVERY active vendor_profile row — not
 * just ones with a signed, counter-signed insertion_order — because Billing itself
 * (all-vendors-report) only requires a vendor_profile linked by td_source_id or
 * moja_publisher_id to show real owed money; several real vendors (e.g. ones created
 * directly in Moja, bypassing onboarding/IO entirely — see
 * moja-vendor-reconciliation.service.ts's known-vendor backfill) have no
 * insertion_order at all and were previously invisible here regardless of amount
 * owed. A signed IO's billing_cycle is used when one exists (for the correct
 * period/terms); vendors with none fall back to the global default (monthly, Net 30).
 * Amounts come from the existing, already-correct all-vendors-report computation —
 * this never re-derives revenue/payout math itself, only adds due-date awareness
 * on top, matching the same safety principle as computeBuyerDues above. */
export async function computeVendorDues(
  asOf: Date = new Date(),
  fetchVendorReport: (
    periodStart: string,
    periodEnd: string,
  ) => Promise<{
    vendors: Array<{
      td_source_id: string
      vendorId: string | null
      company_name: string
      owed: number
      status: string
      offerBreakdown: Array<{ offer: string; calls: number; payout: number; revenue: number; margin: number }>
    }>
  }>,
): Promise<VendorDueItem[]> {
  const nowMs = asOf.getTime()

  const ios = await prisma.insertion_order.findMany({
    where: { counter_signed_at: { not: null } },
    select: {
      billing_cycle: true,
      effective_date: true,
      expiry_date: true,
      vendor: { select: { id: true } },
      campaign: { select: { name: true } },
    },
  })
  // Only a contract that's actually in effect right now should decide a vendor's
  // terms — a signed-but-not-yet-effective IO (effective_date in the future) or an
  // expired one (past expiry_date) must not override the real current terms.
  const currentlyEffective = ios.filter(
    (io) =>
      (!io.effective_date || io.effective_date.getTime() <= nowMs) &&
      (!io.expiry_date || io.expiry_date.getTime() > nowMs),
  )
  // Prefer the most recently-effective contract per vendor (a renewal supersedes an
  // older one); IOs with no effective_date are treated as always-on but ranked below
  // ones with an explicit date, since an explicit date is the more deliberate signal
  // of "this is the current contract."
  currentlyEffective.sort((a, b) => (b.effective_date?.getTime() ?? -Infinity) - (a.effective_date?.getTime() ?? -Infinity))

  const contractByVendorId = new Map<
    string,
    { periodDays: number; netDays: number; billingCycleRaw: string; campaignName: string; anchorDate: Date | null }
  >()
  for (const io of currentlyEffective) {
    if (contractByVendorId.has(io.vendor.id)) continue
    contractByVendorId.set(io.vendor.id, {
      ...parseBillingCycle(io.billing_cycle),
      billingCycleRaw: io.billing_cycle,
      campaignName: io.campaign.name,
      anchorDate: io.effective_date,
    })
  }

  const vendors = await prisma.vendor_profile.findMany({
    where: { status: 'active' },
    select: { id: true },
  })

  // Group vendors by the (periodDays, netDays, anchor) combo they should be checked
  // under, so the report is fetched once per distinct cycle, not once per vendor.
  // The anchor only matters for weekly/bi-weekly (monthly always uses calendar-month
  // boundaries regardless), and only differentiates vendors whose contracts actually
  // started on different dates.
  const groups = new Map<string, { periodDays: number; netDays: number; anchorDate: Date | null; vendorIds: string[] }>()
  for (const v of vendors) {
    const contract = contractByVendorId.get(v.id)
    const periodDays = contract?.periodDays ?? 30
    const netDays = contract?.netDays ?? DEFAULT_NET_TERMS_DAYS
    const anchorDate = periodDays !== 30 ? contract?.anchorDate ?? null : null
    const key = `${periodDays}:${netDays}:${anchorDate ? anchorDate.toISOString() : ''}`
    if (!groups.has(key)) groups.set(key, { periodDays, netDays, anchorDate, vendorIds: [] })
    groups.get(key)!.vendorIds.push(v.id)
  }

  // One full report computation per distinct billing-cycle group (not per vendor —
  // already deduped above), but there's no reason to run them one after another:
  // each is an independent fetch against a different period window. A small
  // concurrency cap keeps this from firing an unbounded burst at Moja/TrackDrive
  // if a lot of vendors somehow end up on distinct anchor dates.
  const dueGroups = [...groups.values()]
    .map((g) => {
      const { start, end } = getMostRecentEndedPeriodForCycle(g.periodDays, asOf, g.anchorDate)
      const dueDate = new Date(end.getTime() + g.netDays * 24 * 60 * 60 * 1000)
      const daysUntilDue = Math.ceil((dueDate.getTime() - nowMs) / 86400000)
      return { ...g, start, end, dueDate, daysUntilDue }
    })
    .filter((g) => g.daysUntilDue <= INVOICE_LEAD_DAYS) // not due soon enough for this cycle

  const CONCURRENCY = 4
  const groupResults: Array<{ group: (typeof dueGroups)[number]; report: Awaited<ReturnType<typeof fetchVendorReport>> | null }> = []
  for (let i = 0; i < dueGroups.length; i += CONCURRENCY) {
    const batch = dueGroups.slice(i, i + CONCURRENCY)
    const batchResults = await Promise.all(
      batch.map(async (group) => {
        const periodStartStr = group.start.toISOString().split('T')[0]
        const periodEndStr = group.end.toISOString().split('T')[0]
        try {
          return { group, report: await fetchVendorReport(periodStartStr, periodEndStr) }
        } catch {
          return { group, report: null } // report fetch failing for one cycle must not block the others
        }
      }),
    )
    groupResults.push(...batchResults)
  }

  const items: VendorDueItem[] = []
  for (const { group, report } of groupResults) {
    if (!report) continue
    const periodStartStr = group.start.toISOString().split('T')[0]
    const periodEndStr = group.end.toISOString().split('T')[0]
    const vendorIdSet = new Set(group.vendorIds)

    for (const row of report.vendors) {
      // vendorId is set for every row linked to a local vendor_profile (via either
      // td_source_id or moja_publisher_id) — orphan rows with no local profile at
      // all have no net-terms source to check against and are out of scope here.
      if (!row.vendorId || !vendorIdSet.has(row.vendorId)) continue
      if (row.status === 'paid' || row.status === 'none' || row.owed <= 0.005) continue

      const contract = contractByVendorId.get(row.vendorId)
      items.push({
        vendorId: row.vendorId,
        tdSourceId: row.td_source_id,
        vendorName: row.company_name,
        campaignName: contract?.campaignName ?? 'No signed IO on file (default terms)',
        billingCycleRaw: contract?.billingCycleRaw ?? null,
        periodStart: periodStartStr,
        periodEnd: periodEndStr,
        dueDate: group.dueDate.toISOString().split('T')[0],
        daysUntilDue: group.daysUntilDue,
        amount: row.owed,
        offerBreakdown: (row.offerBreakdown ?? []).map((o) => ({
          offer: o.offer,
          calls: o.calls,
          payout: o.payout,
          revenue: o.revenue,
          margin: o.margin,
        })),
      })
    }
  }

  return items.sort((a, b) => a.daysUntilDue - b.daysUntilDue)
}
