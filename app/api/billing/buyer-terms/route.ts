export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getMostRecentEndedMonth, DEFAULT_NET_TERMS_DAYS } from '@/lib/billing-dues'
import { computeAllBuyersReport } from '@/lib/billing-reports'

// GET /api/billing/buyer-terms — every buyer with real activity in the most recently
// ended month, and whether their Net-X terms are an explicit, confirmed value
// (buyer_profile.net_terms_days) or just the unconfirmed global default (Net 30).
// Buyers have no IO/contract construct at all (unlike vendors) — net_terms_days is
// the only thing to verify here, and most buyers have no buyer_profile row at all,
// so "confirmed" really means "someone has explicitly looked at this and set it."
export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { start, end } = getMostRecentEndedMonth()
    const periodStart = start.toISOString().split('T')[0]
    const periodEnd = end.toISOString().split('T')[0]

    // Calls the same report logic in-process (no self-HTTP-call) — a server-side
    // fetch from this app back to its own public URL has been observed to fail
    // unreliably on Abacus hosting, so this avoids that round-trip entirely.
    const fetchReport = (from: string, to: string) => computeAllBuyersReport(from, to)
    const report = await fetchReport(periodStart, periodEnd)

    // ?includeCurrent=1 (Billing History) also lists buyers active only in the current
    // month-to-date, so brand-new Moja buyers show up before their first month closes.
    let reportBuyers: any[] = report.buyers ?? []
    if (new URL(req.url).searchParams.get('includeCurrent') === '1') {
      const curStart = new Date(end.getTime() + 1).toISOString().split('T')[0]
      const today = new Date().toISOString().split('T')[0]
      const current = await fetchReport(curStart, today).catch(() => null)
      const known = new Set(reportBuyers.filter((b) => b.totalRevenue > 0).map((b) => b.td_buyer_id))
      for (const b of current?.buyers ?? []) {
        if (b.totalRevenue > 0 && !known.has(b.td_buyer_id)) reportBuyers = [...reportBuyers, b]
      }
    }

    const profiles = await prisma.buyer_profile.findMany({
      select: { td_buyer_id: true, net_terms_days: true, email: true },
    })
    const profileByTdBuyerId = new Map(profiles.filter((p) => p.td_buyer_id).map((p) => [p.td_buyer_id as string, p]))

    const buyers = reportBuyers
      .filter((b: any) => b.totalRevenue > 0)
      .map((b: any) => {
        const profile = profileByTdBuyerId.get(b.td_buyer_id)
        return {
          tdBuyerId: b.td_buyer_id,
          buyerName: b.buyer_name,
          totalRevenue: b.totalRevenue,
          hasProfile: !!profile,
          netTermsDays: profile?.net_terms_days ?? null,
          confirmed: profile?.net_terms_days != null,
          email: profile?.email ?? null,
        }
      })
      .sort((a: any, b: any) => b.totalRevenue - a.totalRevenue)

    return NextResponse.json({ periodStart, periodEnd, defaultNetTermsDays: DEFAULT_NET_TERMS_DAYS, buyers })
  } catch (error: any) {
    console.error('Buyer terms error:', error)
    return NextResponse.json({ error: error?.message || 'Failed to load buyer terms' }, { status: 500 })
  }
}

// POST /api/billing/buyer-terms — confirm/set a buyer's Net-X terms. Upserts by
// td_buyer_id (the parent-key string, same identifier all-buyers-report and
// buyer_invoice_record already use). Creates a minimal placeholder buyer_profile if
// none exists yet — same pattern as the Moja-only vendor backfill: real contact info
// was never collected for a buyer with no profile, so email/phone are obvious
// placeholders, not real data, until someone fills them in via the normal buyer edit flow.
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const tdBuyerId = String(body.tdBuyerId || '').trim()
    const buyerName = String(body.buyerName || '').trim()
    const netTermsDays = Number(body.netTermsDays)
    if (!tdBuyerId) return NextResponse.json({ error: 'tdBuyerId is required' }, { status: 400 })
    if (!Number.isFinite(netTermsDays) || netTermsDays < 0) {
      return NextResponse.json({ error: 'netTermsDays must be a non-negative number' }, { status: 400 })
    }

    const existing = await prisma.buyer_profile.findUnique({ where: { td_buyer_id: tdBuyerId } })
    if (existing) {
      const updated = await prisma.buyer_profile.update({
        where: { id: existing.id },
        data: { net_terms_days: netTermsDays },
      })
      return NextResponse.json({ profile: updated, created: false })
    }

    const slug = (buyerName || tdBuyerId).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || tdBuyerId.toLowerCase()
    const created = await prisma.buyer_profile.create({
      data: {
        company_name: buyerName || tdBuyerId,
        contact_name: 'Unknown — created via Billing Terms page',
        email: `buyer-placeholder+${slug}@placeholder.bsbwinc.com`,
        phone: 'N/A',
        status: 'active',
        td_buyer_id: tdBuyerId,
        net_terms_days: netTermsDays,
      },
    })
    return NextResponse.json({ profile: created, created: true })
  } catch (error: any) {
    console.error('Set buyer terms error:', error)
    return NextResponse.json({ error: error.message || 'Failed to set buyer terms' }, { status: 500 })
  }
}
