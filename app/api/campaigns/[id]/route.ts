export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// Fields editable from the admin Campaigns tab. Deliberately excludes
// name/payout/moja_campaign_id/moja_live/moja_synced_at — those are either
// structural (the Moja link itself) or kept in sync from Moja directly
// (lib/moja.ts syncMojaLiveness, vendor-portal) and would just get
// overwritten on the next sync if edited here.
const EDITABLE_FIELDS = [
  'industry', 'call_type', 'payout_type', 'billing_cycle', 'description',
  'geographic_focus', 'allowed_traffic', 'restricted_traffic', 'requirements',
  'compliance_notes', 'terms_template', 'min_duration', 'concurrency_cap',
  'hours_of_operation', 'zip_codes', 'payout_display', 'is_active', 'sort_order',
] as const

// PATCH /api/campaigns/[id] — update the admin-owned gap fields on a campaign.
// Vendor-portal reads the same table directly, so this takes effect for
// vendors on their next page load — no separate sync step needed.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json().catch(() => ({}))
    const data: Record<string, unknown> = {}
    for (const field of EDITABLE_FIELDS) {
      if (field in body) data[field] = body[field]
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: 'No editable fields provided' }, { status: 400 })
    }

    const updated = await prisma.campaign.update({ where: { id: params.id }, data })
    return NextResponse.json({ campaign: { ...updated, payout: updated.payout?.toString?.() ?? '0' } })
  } catch (error: any) {
    console.error('Campaign update error:', error)
    if (error?.code === 'P2025') return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
    return NextResponse.json({ error: 'Failed to update campaign' }, { status: 500 })
  }
}
