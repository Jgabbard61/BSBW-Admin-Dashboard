export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/billing/buyer-profile?buyerId=IDS
// Returns the saved "Bill To" billing entity details for a buyer (parent key).
export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const buyerId = (searchParams.get('buyerId') || '').trim()
    if (!buyerId) return NextResponse.json({ profile: null })

    const profile = await prisma.buyer_billing_profile.findUnique({
      where: { td_buyer_id: buyerId },
    })
    return NextResponse.json({ profile })
  } catch (error: any) {
    console.error('Get buyer profile error:', error)
    return NextResponse.json({ error: error.message || 'Failed to load billing details' }, { status: 500 })
  }
}

// POST /api/billing/buyer-profile  { buyerId, companyName, billTo }
// Upserts the buyer's billing entity details. Empty companyName + billTo clears
// the entry (deletes the row) so no Bill To block is rendered on the invoice.
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const buyerId = String(body.buyerId || '').trim()
    if (!buyerId) return NextResponse.json({ error: 'buyerId is required' }, { status: 400 })

    const companyName = String(body.companyName ?? '').trim()
    // Normalise line endings and trim trailing blank lines from the details box
    const billTo = String(body.billTo ?? '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l: string) => l.replace(/\s+$/, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()

    // Nothing to store → remove any existing record
    if (!companyName && !billTo) {
      await prisma.buyer_billing_profile.deleteMany({ where: { td_buyer_id: buyerId } })
      return NextResponse.json({ profile: null })
    }

    const profile = await prisma.buyer_billing_profile.upsert({
      where: { td_buyer_id: buyerId },
      update: { company_name: companyName || null, bill_to: billTo || null },
      create: { td_buyer_id: buyerId, company_name: companyName || null, bill_to: billTo || null },
    })
    return NextResponse.json({ profile })
  } catch (error: any) {
    console.error('Save buyer profile error:', error)
    return NextResponse.json({ error: error.message || 'Failed to save billing details' }, { status: 500 })
  }
}
