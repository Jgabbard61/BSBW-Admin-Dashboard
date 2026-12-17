export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { adCheckerPrisma } from '@/lib/ad-checker/db'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const runs = await adCheckerPrisma.checkRun.findMany({
    orderBy: { startedAt: 'desc' },
    take: 20,
  })
  return NextResponse.json({ runs })
}
