export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { computeAllBuyersReport } from '@/lib/billing-reports'

export async function GET(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { searchParams } = new URL(req.url)
    const periodStart = searchParams.get('periodStart') // YYYY-MM-DD
    const periodEnd = searchParams.get('periodEnd') // YYYY-MM-DD

    if (!periodStart || !periodEnd) {
      return NextResponse.json({ error: 'periodStart and periodEnd required' }, { status: 400 })
    }

    const report = await computeAllBuyersReport(periodStart, periodEnd)
    return NextResponse.json(report)
  } catch (error: any) {
    console.error('All-buyers billing report error:', error)
    return NextResponse.json({ error: 'Failed to generate all-buyers report' }, { status: 500 })
  }
}
