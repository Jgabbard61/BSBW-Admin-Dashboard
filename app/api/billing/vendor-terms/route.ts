export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/billing/vendor-terms — the resolved billing terms for every vendor
// actually linked to real call data, so staff can VERIFY what the system thinks
// each vendor's terms are, not just trust it silently. Same "currently effective IO"
// selection logic as computeVendorDues in lib/billing-dues.ts (duplicated here
// rather than imported since this is a read-only admin diagnostic, not the dues
// computation itself — same precedent as /api/insertion-orders/missing).
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const nowMs = Date.now()

    const vendors = await prisma.vendor_profile.findMany({
      where: { status: 'active', OR: [{ td_source_id: { not: null } }, { moja_publisher_id: { not: null } }] },
      select: { id: true, company_name: true, td_source_id: true, moja_publisher_id: true },
      orderBy: { company_name: 'asc' },
    })

    const ios = await prisma.insertion_order.findMany({
      where: { counter_signed_at: { not: null } },
      select: {
        billing_cycle: true,
        effective_date: true,
        expiry_date: true,
        vendor_id: true,
        campaign: { select: { name: true } },
      },
    })
    const currentlyEffective = ios.filter(
      (io) =>
        (!io.effective_date || io.effective_date.getTime() <= nowMs) &&
        (!io.expiry_date || io.expiry_date.getTime() > nowMs),
    )
    currentlyEffective.sort((a, b) => (b.effective_date?.getTime() ?? -Infinity) - (a.effective_date?.getTime() ?? -Infinity))
    const contractByVendorId = new Map<string, { billingCycle: string; effectiveDate: string | null; campaignName: string }>()
    for (const io of currentlyEffective) {
      if (contractByVendorId.has(io.vendor_id)) continue
      contractByVendorId.set(io.vendor_id, {
        billingCycle: io.billing_cycle,
        effectiveDate: io.effective_date ? io.effective_date.toISOString().split('T')[0] : null,
        campaignName: io.campaign.name,
      })
    }

    const result = vendors.map((v) => {
      const contract = contractByVendorId.get(v.id)
      return {
        vendorId: v.id,
        vendorName: v.company_name,
        linkedVia: v.td_source_id ? 'td_source_id' : 'moja_publisher_id',
        source: contract ? 'signed_io' : 'default',
        billingCycleRaw: contract?.billingCycle ?? null,
        effectiveDate: contract?.effectiveDate ?? null,
        campaignName: contract?.campaignName ?? null,
      }
    })

    return NextResponse.json({ vendors: result })
  } catch (error: any) {
    console.error('Vendor terms error:', error)
    return NextResponse.json({ error: 'Failed to load vendor terms' }, { status: 500 })
  }
}
