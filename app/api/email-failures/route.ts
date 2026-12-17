export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1)
  const limit = Math.min(100, Number(searchParams.get('limit') ?? '25') || 25)
  const resolvedParam = searchParams.get('resolved')

  const where = resolvedParam === 'true' ? { resolved: true } : resolvedParam === 'false' ? { resolved: false } : {}

  const [data, total, unresolvedCount] = await Promise.all([
    prisma.email_failure_log.findMany({
      where,
      orderBy: { last_attempt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.email_failure_log.count({ where }),
    prisma.email_failure_log.count({ where: { resolved: false } }),
  ])

  return NextResponse.json({
    data,
    unresolvedCount,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  })
}
