export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

const QA_BACKEND_URL = process.env.QA_BACKEND_URL || ''
// Must match qa-backend's MONITOR_API_KEY — that service enforces this itself
// (not just this proxy's NextAuth session check), since ops-agent can create
// buyers, change payouts, and pause/resume vendors.
const QA_API_KEY = process.env.QA_BACKEND_API_KEY || ''

// GET /api/ops-agent/conversations — list recent conversations
// POST /api/ops-agent/conversations — start a new one
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const res = await fetch(`${QA_BACKEND_URL}/ops-agent/conversations`, {
      cache: 'no-store',
      headers: { 'x-api-key': QA_API_KEY },
    })
    const data = await res.json().catch(() => [])
    if (!res.ok) return NextResponse.json({ error: 'Failed to load conversations' }, { status: res.status })
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('Ops agent list proxy error:', error)
    return NextResponse.json({ error: 'Failed to load conversations' }, { status: 500 })
  }
}

export async function POST() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const res = await fetch(`${QA_BACKEND_URL}/ops-agent/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': QA_API_KEY },
      body: JSON.stringify({ created_by: session.user?.name || session.user?.email || undefined }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return NextResponse.json({ error: 'Failed to start conversation' }, { status: res.status })
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('Ops agent create proxy error:', error)
    return NextResponse.json({ error: 'Failed to start conversation' }, { status: 500 })
  }
}
