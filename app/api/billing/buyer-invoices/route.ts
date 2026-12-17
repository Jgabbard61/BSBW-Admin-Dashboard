export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { dedupePaidRecords } from '@/lib/billing-utils'

// Parse a YYYY-MM-DD (or ISO) date string to a UTC-anchored Date
function parseDate(v: string): Date {
  return new Date(v.length <= 10 ? v + 'T00:00:00Z' : v)
}

// GET /api/billing/buyer-invoices
//   ?buyerId=&periodStart=&periodEnd=  -> the single record for that period (+ ledger)
//   ?buyerId=                          -> recent invoice history for the buyer
export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const buyerId = (searchParams.get('buyerId') || '').trim()
    const periodStart = searchParams.get('periodStart')
    const periodEnd = searchParams.get('periodEnd')

    if (!buyerId) return NextResponse.json({ error: 'buyerId is required' }, { status: 400 })

    if (periodStart && periodEnd) {
      const ps = parseDate(periodStart)
      const pe = parseDate(periodEnd)

      const record = await prisma.buyer_invoice_record.findUnique({
        where: {
          td_buyer_id_period_start_period_end: { td_buyer_id: buyerId, period_start: ps, period_end: pe },
        },
      })

      // Ledger: any PAID records whose period falls fully inside [ps, pe] but is NOT the exact
      // same range. Their amounts are already-collected sub-period payments.
      const contained = await prisma.buyer_invoice_record.findMany({
        where: {
          td_buyer_id: buyerId,
          status: 'paid',
          period_start: { gte: ps },
          period_end: { lte: pe },
          NOT: { AND: [{ period_start: ps }, { period_end: pe }] },
        },
        orderBy: { period_start: 'asc' },
      })
      const paidPeriods = dedupePaidRecords(contained)
      const alreadyPaid = paidPeriods.reduce((sum, r) => sum + Number(r.amount), 0)
      // Everything collected in range, the exact-range record included, deduped together
      // (a full-month record can repeat a half-month payment inside it).
      const allPaid = record?.status === 'paid' ? [record, ...contained] : contained
      const totalPaid = Math.round(dedupePaidRecords(allPaid).reduce((sum, r) => sum + Number(r.amount), 0) * 100) / 100

      return NextResponse.json({ record, alreadyPaid, totalPaid, paidPeriods })
    }

    const history = await prisma.buyer_invoice_record.findMany({
      where: { td_buyer_id: buyerId },
      orderBy: { period_start: 'desc' },
      take: 24,
    })
    return NextResponse.json({ history })
  } catch (error: any) {
    console.error('Get buyer invoices error:', error)
    return NextResponse.json({ error: error.message || 'Failed to load invoices' }, { status: 500 })
  }
}

// POST /api/billing/buyer-invoices — upsert an invoice record for a billing period
// body: { buyerId, periodStart, periodEnd, fullAmount|amount, status ('paid'|'unpaid'),
//         paidMethod?, paidReference?, notes?, markSent? (bool), paidAt? }
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const buyerId = String(body.buyerId || '').trim()
    const { periodStart, periodEnd } = body
    if (!buyerId) return NextResponse.json({ error: 'buyerId is required' }, { status: 400 })
    if (!periodStart || !periodEnd) {
      return NextResponse.json({ error: 'periodStart and periodEnd are required' }, { status: 400 })
    }

    const ps = parseDate(periodStart)
    const pe = parseDate(periodEnd)

    // Existing record (to preserve fields we are not explicitly changing)
    const existing = await prisma.buyer_invoice_record.findUnique({
      where: {
        td_buyer_id_period_start_period_end: { td_buyer_id: buyerId, period_start: ps, period_end: pe },
      },
    })

    // Status: only change it if a `status` was passed (so a pure "mark sent" call keeps paid state)
    const status = body.status === 'paid' ? 'paid' : body.status === 'unpaid' ? 'unpaid' : existing?.status || 'unpaid'

    // `fullAmount` is the invoice total (amount due) for this period. Store the NET-NEW amount
    // being settled now (full total minus any sub-period payments already collected in range).
    const fullAmount =
      typeof body.fullAmount === 'number'
        ? body.fullAmount
        : parseFloat(body.fullAmount ?? '') || (typeof body.amount === 'number' ? body.amount : parseFloat(body.amount || '0') || 0)

    let netAmount = fullAmount
    if (status === 'paid') {
      const contained = await prisma.buyer_invoice_record.findMany({
        where: {
          td_buyer_id: buyerId,
          status: 'paid',
          period_start: { gte: ps },
          period_end: { lte: pe },
          NOT: { AND: [{ period_start: ps }, { period_end: pe }] },
        },
        select: { amount: true, period_start: true, period_end: true },
      })
      const alreadyPaid = dedupePaidRecords(contained).reduce((sum, r) => sum + Number(r.amount), 0)
      netAmount = Math.max(0, fullAmount - alreadyPaid)
    }

    const amount = status === 'paid' ? netAmount : (existing ? Number(existing.amount) : fullAmount)
    const paidMethod = body.paidMethod !== undefined ? (body.paidMethod ? String(body.paidMethod).trim() : null) : existing?.paid_method ?? null
    const paidReference = body.paidReference !== undefined ? (body.paidReference ? String(body.paidReference).trim() : null) : existing?.paid_reference ?? null
    const notes = body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : existing?.notes ?? null

    // paid_at: stamp when marking paid, clear when unpaid
    const paidAt = status === 'paid' ? (body.paidAt ? parseDate(body.paidAt) : existing?.paid_at || new Date()) : null

    // sent_at: if markSent is explicitly provided, set/clear accordingly; else preserve existing
    let sentAt: Date | null = existing?.sent_at ?? null
    if (body.markSent === true) sentAt = existing?.sent_at || new Date()
    else if (body.markSent === false) sentAt = null

    const record = await prisma.buyer_invoice_record.upsert({
      where: {
        td_buyer_id_period_start_period_end: { td_buyer_id: buyerId, period_start: ps, period_end: pe },
      },
      update: {
        amount,
        status,
        sent_at: sentAt,
        paid_at: paidAt,
        paid_method: paidMethod,
        paid_reference: paidReference,
        notes,
      },
      create: {
        td_buyer_id: buyerId,
        period_start: ps,
        period_end: pe,
        amount,
        status,
        sent_at: sentAt,
        paid_at: paidAt,
        paid_method: paidMethod,
        paid_reference: paidReference,
        notes,
      },
    })

    return NextResponse.json({ record })
  } catch (error: any) {
    console.error('Upsert buyer invoice error:', error)
    return NextResponse.json({ error: error.message || 'Failed to save invoice' }, { status: 500 })
  }
}
