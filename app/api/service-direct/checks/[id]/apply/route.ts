export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { applyServiceDirectCorrection } from '@/lib/service-direct-reconcile'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const result = await applyServiceDirectCorrection(params.id, session.user?.email ?? 'admin')
  return NextResponse.json(result, { status: result.ok ? 200 : 400 })
}
