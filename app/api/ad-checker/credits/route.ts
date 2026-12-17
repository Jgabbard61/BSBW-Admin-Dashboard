export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getScrapeCreatorsCredits, getSerpApiCredits } from '@/lib/ad-checker/credits'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const [scrapeCreators, serpApi] = await Promise.all([getScrapeCreatorsCredits(), getSerpApiCredits()])
  return NextResponse.json({ scrapeCreators, serpApi })
}
