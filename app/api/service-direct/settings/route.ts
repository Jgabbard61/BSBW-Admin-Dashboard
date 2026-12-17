export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getServiceDirectToken, setServiceDirectToken } from '@/lib/service-direct'
import { getAutoApplyEnabled, setAutoApplyEnabled, getLastRunInfo } from '@/lib/service-direct-reconcile'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const [token, autoApply, lastRun] = await Promise.all([
    getServiceDirectToken(),
    getAutoApplyEnabled(),
    getLastRunInfo(),
  ])

  return NextResponse.json({
    hasToken: !!token,
    tokenPreview: token ? `...${token.slice(-6)}` : null,
    autoApply,
    lastRun,
  })
}

export async function POST(request: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))

  if (typeof body.token === 'string' && body.token.trim()) {
    await setServiceDirectToken(body.token.trim())
  }
  if (typeof body.autoApply === 'boolean') {
    await setAutoApplyEnabled(body.autoApply)
  }

  return NextResponse.json({ success: true })
}
