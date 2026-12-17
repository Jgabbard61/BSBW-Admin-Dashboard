export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/insertion-orders/missing — active vendors that are linked to real
// call/revenue data (td_source_id or moja_publisher_id set — the same requirement
// Billing itself has) but have NO currently-effective, counter-signed insertion_order
// on file. These are exactly the vendors billing-dues.ts falls back to default
// (Monthly, Net 30) terms for, and the ones worth recording a historical IO for via
// POST /api/insertion-orders/manual if their real terms are something else, or if you
// just want their actual start date on record instead of relying on the default.
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const now = new Date()

    const vendors = await prisma.vendor_profile.findMany({
      where: {
        status: 'active',
        OR: [{ td_source_id: { not: null } }, { moja_publisher_id: { not: null } }],
      },
      select: {
        id: true,
        company_name: true,
        contact_name: true,
        email: true,
        td_source_id: true,
        moja_publisher_id: true,
        created_at: true,
        insertion_orders: {
          where: { counter_signed_at: { not: null } },
          select: { effective_date: true, expiry_date: true },
        },
      },
      orderBy: { company_name: 'asc' },
    })

    const missing = vendors
      .filter((v) => {
        const hasCurrentIO = v.insertion_orders.some(
          (io) =>
            (!io.effective_date || io.effective_date.getTime() <= now.getTime()) &&
            (!io.expiry_date || io.expiry_date.getTime() > now.getTime()),
        )
        return !hasCurrentIO
      })
      .map((v) => ({
        vendorId: v.id,
        companyName: v.company_name,
        contactName: v.contact_name,
        email: v.email,
        linkedVia: v.td_source_id ? 'td_source_id' : 'moja_publisher_id',
        onboardedAt: v.created_at.toISOString().split('T')[0],
      }))

    return NextResponse.json({ vendors: missing, count: missing.length })
  } catch (error: any) {
    console.error('Missing IOs check error:', error)
    return NextResponse.json({ error: 'Failed to run check' }, { status: 500 })
  }
}
