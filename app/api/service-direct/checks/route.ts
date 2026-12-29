export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

const DEFAULT_STATUSES = ['mismatch_pending', 'ambiguous']

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = new URL(request.url)
  const statusParam = url.searchParams.get('status')
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '100', 10) || 100, 5000)

  const where =
    statusParam === 'all'
      ? {}
      : statusParam
        ? { status: statusParam }
        : { status: { in: DEFAULT_STATUSES } }

  const [rows, counts] = await Promise.all([
    prisma.service_direct_call_check.findMany({
      where,
      orderBy: { call_time: 'desc' },
      take: limit,
    }),
    prisma.service_direct_call_check.groupBy({
      by: ['status'],
      _count: { status: true },
    }),
  ])

  const data = rows.map((r) => ({
    id: r.id,
    moja_call_id: r.moja_call_id,
    moja_campaign_name: r.moja_campaign_name,
    phone_number: r.phone_number,
    call_time: r.call_time,
    moja_duration_sec: r.moja_duration_sec,
    moja_revenue_paid_out: Number(r.moja_revenue_paid_out),
    moja_publisher_paid_out: Number(r.moja_publisher_paid_out),
    sd_lead_id: r.sd_lead_id,
    sd_duration_sec: r.sd_duration_sec,
    sd_payout_outcome: r.sd_payout_outcome,
    sd_reason_short: r.sd_reason_short,
    sd_reason_detail: r.sd_reason_detail,
    status: r.status,
    proposed_revenue_paid_out: r.proposed_revenue_paid_out != null ? Number(r.proposed_revenue_paid_out) : null,
    proposed_publisher_paid_out: r.proposed_publisher_paid_out != null ? Number(r.proposed_publisher_paid_out) : null,
    note: r.note,
    last_checked_at: r.last_checked_at,
  }))

  const statusCounts: Record<string, number> = {}
  for (const c of counts) statusCounts[c.status] = c._count.status

  return NextResponse.json({ data, statusCounts })
}
