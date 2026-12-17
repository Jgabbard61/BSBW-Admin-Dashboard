export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// Parse a YYYY-MM-DD (or ISO) date string to a UTC-anchored Date
function parseDate(v: string): Date {
  return new Date(v.length <= 10 ? v + 'T00:00:00Z' : v)
}

// GET /api/billing/buyer-exclusions?buyerId=&periodStart=&periodEnd=
export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const buyerId = (searchParams.get('buyerId') || '').trim()
    const periodStart = searchParams.get('periodStart')
    const periodEnd = searchParams.get('periodEnd')
    if (!buyerId || !periodStart || !periodEnd) {
      return NextResponse.json({ error: 'buyerId, periodStart and periodEnd are required' }, { status: 400 })
    }
    const exclusions = await prisma.buyer_invoice_call_exclusion.findMany({
      where: { td_buyer_id: buyerId, period_start: parseDate(periodStart), period_end: parseDate(periodEnd) },
      orderBy: { created_at: 'asc' },
    })
    return NextResponse.json({ exclusions })
  } catch (error) {
    console.error('Buyer exclusions GET error:', error)
    return NextResponse.json({ error: 'Failed to load exclusions' }, { status: 500 })
  }
}

// POST { buyerId, periodStart, periodEnd, callId, callerNumber?, campaign?, amount?, reason? }
export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const buyerId = String(body?.buyerId || '').trim()
    const callId = String(body?.callId || '').trim()
    const periodStart = String(body?.periodStart || '')
    const periodEnd = String(body?.periodEnd || '')
    if (!buyerId || !callId || !periodStart || !periodEnd) {
      return NextResponse.json({ error: 'buyerId, callId, periodStart and periodEnd are required' }, { status: 400 })
    }
    const ps = parseDate(periodStart)
    const pe = parseDate(periodEnd)
    const amount = body?.amount != null && !isNaN(Number(body.amount)) ? Number(body.amount) : null
    const data = {
      td_buyer_id: buyerId,
      caller_number: body?.callerNumber ? String(body.callerNumber) : null,
      campaign: body?.campaign ? String(body.campaign) : null,
      amount,
      reason: body?.reason ? String(body.reason).slice(0, 500) : null,
    }
    const exclusion = await prisma.buyer_invoice_call_exclusion.upsert({
      where: { td_call_id_period_start_period_end: { td_call_id: callId, period_start: ps, period_end: pe } },
      update: data,
      create: { ...data, td_call_id: callId, period_start: ps, period_end: pe },
    })
    return NextResponse.json({ exclusion })
  } catch (error) {
    console.error('Buyer exclusions POST error:', error)
    return NextResponse.json({ error: 'Failed to exclude call' }, { status: 500 })
  }
}

// DELETE ?id=  -> restore the call to the invoice
export async function DELETE(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const id = (searchParams.get('id') || '').trim()
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
    await prisma.buyer_invoice_call_exclusion.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('Buyer exclusions DELETE error:', error)
    return NextResponse.json({ error: 'Failed to restore call' }, { status: 500 })
  }
}
