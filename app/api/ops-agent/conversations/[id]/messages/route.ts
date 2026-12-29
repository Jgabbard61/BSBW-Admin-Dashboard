export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

const QA_BACKEND_URL = process.env.QA_BACKEND_URL || ''
const QA_API_KEY = process.env.QA_BACKEND_API_KEY || ''

// POST /api/ops-agent/conversations/[id]/messages — send a message, get the agent's reply
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json().catch(() => ({}))
    const message = typeof body?.message === 'string' ? body.message.trim() : ''
    if (!message) return NextResponse.json({ error: 'message is required' }, { status: 400 })

    const res = await fetch(`${QA_BACKEND_URL}/ops-agent/conversations/${params.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': QA_API_KEY },
      body: JSON.stringify({ message }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return NextResponse.json({ error: data?.message || 'Failed to send message' }, { status: res.status })
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('Ops agent message proxy error:', error)
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 })
  }
}
