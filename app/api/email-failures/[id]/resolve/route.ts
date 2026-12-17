export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const log = await prisma.email_failure_log.findUnique({ where: { id: params.id } })
  if (!log) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const updated = await prisma.email_failure_log.update({
    where: { id: log.id },
    data: { resolved: true, resolved_at: new Date() },
  })

  return NextResponse.json({ success: true, data: updated })
}
