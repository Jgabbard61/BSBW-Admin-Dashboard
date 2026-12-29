export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

const QA_BACKEND_URL = process.env.QA_BACKEND_URL || ''
const QA_API_KEY = process.env.QA_BACKEND_API_KEY || ''

// POST /api/calls/:id/retry — re-queue a call stuck in 'error' status
// (e.g. the recording wasn't ready yet when it was first processed).
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const res = await fetch(`${QA_BACKEND_URL}/calls/${params.id}/retry`, {
      method: 'POST',
      headers: { 'x-api-key': QA_API_KEY },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return NextResponse.json({ error: data?.message || 'Failed to retry call' }, { status: res.status })
    }
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('Call retry proxy error:', error)
    return NextResponse.json({ error: 'Failed to retry call' }, { status: 500 })
  }
}
