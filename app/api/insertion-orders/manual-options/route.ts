export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/insertion-orders/manual-options — vendor + campaign picker data for
// recording a HISTORICAL/already-existing IO (see /api/insertion-orders/manual).
// Deliberately NOT filtered to vendors with a Lead Purchase Agreement on file (unlike
// /api/vendors/add-campaign-options) — the whole point of this tool is vendors that
// were onboarded before this system existed and have no digital paperwork here at
// all, so requiring one would exclude exactly the vendors it's for.
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const [vendorRows, campaigns] = await Promise.all([
      prisma.vendor_profile.findMany({
        where: { status: 'active' },
        select: {
          id: true,
          company_name: true,
          contact_name: true,
          email: true,
          td_source_id: true,
          moja_publisher_id: true,
          insertion_orders: { select: { campaign_id: true, campaign_ids: true, status: true } },
        },
        orderBy: { company_name: 'asc' },
      }),
      prisma.campaign.findMany({
        where: { is_active: true },
        select: { id: true, name: true, industry: true, payout: true, payout_type: true, payout_display: true },
        orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      }),
    ])

    const vendors = (vendorRows ?? []).map((v) => {
      const existing = new Set<string>()
      for (const io of v.insertion_orders ?? []) {
        if (io.status === 'terminated' || io.status === 'voided') continue
        if (io.campaign_id) existing.add(io.campaign_id)
        if (io.campaign_ids) {
          for (const cid of io.campaign_ids.split(',').map((s) => s.trim()).filter(Boolean)) existing.add(cid)
        }
      }
      return {
        id: v.id,
        company_name: v.company_name,
        contact_name: v.contact_name,
        email: v.email,
        isLinked: !!(v.td_source_id || v.moja_publisher_id),
        existingCampaignIds: Array.from(existing),
      }
    })

    const campaignList = (campaigns ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      industry: c.industry,
      payout: c.payout != null ? Number(c.payout) : null,
      payout_type: c.payout_type,
      payout_display: c.payout_display,
    }))

    return NextResponse.json({ vendors, campaigns: campaignList })
  } catch (error: any) {
    console.error('Manual IO options error:', error)
    return NextResponse.json({ error: 'Failed to load options' }, { status: 500 })
  }
}
