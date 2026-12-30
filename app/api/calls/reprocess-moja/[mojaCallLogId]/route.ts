export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

const QA_BACKEND_URL = process.env.QA_BACKEND_URL || ''
const QA_API_KEY = process.env.QA_BACKEND_API_KEY || ''

// POST /api/calls/reprocess-moja/:mojaCallLogId — backfill a call that never
// reached our DB at all (missed during migration, webhook timed out while
// Render was asleep, etc.) by fetching it straight from Moja by id.
export async function POST(_req: Request, { params }: { params: { mojaCallLogId: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const res = await fetch(`${QA_BACKEND_URL}/calls/reprocess-moja/${params.mojaCallLogId}`, {
      method: 'POST',
      headers: { 'x-api-key': QA_API_KEY },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return NextResponse.json({ error: data?.message || 'Failed to reprocess call' }, { status: res.status })
    }
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('Reprocess-by-Moja-id proxy error:', error)
    return NextResponse.json({ error: 'Failed to reprocess call' }, { status: 500 })
  }
}
