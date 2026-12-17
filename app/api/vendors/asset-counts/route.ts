export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/vendors/asset-counts
// Returns a per-vendor tally of marketing assets so the vendor list can show a
// preview: { counts: { [vendorId]: { urls: number, files: number } } }
// urls = landing pages, files = creatives/documents.
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const grouped = await prisma.vendor_asset.groupBy({
      by: ['vendor_id', 'asset_type'],
      _count: { _all: true },
    })

    const counts: Record<string, { urls: number; files: number }> = {}
    for (const g of grouped) {
      const entry = counts[g.vendor_id] || { urls: 0, files: 0 }
      if (g.asset_type === 'url') entry.urls += g._count._all
      else entry.files += g._count._all
      counts[g.vendor_id] = entry
    }

    return NextResponse.json({ counts })
  } catch (error: any) {
    console.error('Vendor asset-counts error:', error)
    return NextResponse.json({ error: 'Failed to load asset counts' }, { status: 500 })
  }
}
