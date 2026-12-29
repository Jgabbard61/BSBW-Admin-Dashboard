export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

const QA_BACKEND_URL = process.env.QA_BACKEND_URL || ''
const QA_API_KEY = process.env.QA_BACKEND_API_KEY || ''

// GET /api/ops-agent/conversations/[id] — full message history
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const res = await fetch(`${QA_BACKEND_URL}/ops-agent/conversations/${params.id}`, {
      cache: 'no-store',
      headers: { 'x-api-key': QA_API_KEY },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return NextResponse.json({ error: 'Failed to load conversation' }, { status: res.status })
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('Ops agent get proxy error:', error)
    return NextResponse.json({ error: 'Failed to load conversation' }, { status: 500 })
  }
}
