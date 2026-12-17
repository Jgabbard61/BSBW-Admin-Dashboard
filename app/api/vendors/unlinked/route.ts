export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/vendors/unlinked — active vendors with NEITHER td_source_id nor
// moja_publisher_id set. These can't show up in Billing (all-vendors-report) or
// Notifications regardless of any insertion_order on file — the IO/LPA paperwork and
// the billing-data link are two independent things, and this is the one that
// actually gates whether real money ever gets matched to this vendor at all. Most
// likely to happen for a vendor_profile row created by hand (direct DB edit) rather
// than through onboarding or the Moja-only-vendor backfill, both of which always set
// one of these two fields.
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const vendors = await prisma.vendor_profile.findMany({
      where: { status: 'active', td_source_id: null, moja_publisher_id: null },
      select: { id: true, company_name: true, contact_name: true, email: true, created_at: true },
      orderBy: { created_at: 'desc' },
    })

    return NextResponse.json({
      vendors: vendors.map((v) => ({
        vendorId: v.id,
        companyName: v.company_name,
        contactName: v.contact_name,
        email: v.email,
        createdAt: v.created_at.toISOString().split('T')[0],
      })),
      count: vendors.length,
    })
  } catch (error: any) {
    console.error('Unlinked vendors check error:', error)
    return NextResponse.json({ error: 'Failed to run check' }, { status: 500 })
  }
}
