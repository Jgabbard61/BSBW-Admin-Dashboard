export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

// POST /api/insertion-orders/[id]/countersign
// Proxies to the QA backend's IO countersign action. Until this route existed,
// the only way to countersign an IO itself (as opposed to its Lead Purchase
// Agreement) was a Telegram bot button — the web dashboard had a Countersign
// button for the LPA but none for the IO, so every IO sat stuck at
// "Pending Counter" forever unless staff happened to also use Telegram.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const res = await fetch(
      `${process.env.QA_BACKEND_URL}/onboarding/admin/io/${params.id}/countersign`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.QA_BACKEND_API_KEY ?? '' },
        body: JSON.stringify({ signed_by: session.user?.name || session.user?.email }),
      }
    )
    const data = await res.json().catch(() => ({} as any))
    if (!res.ok) {
      return NextResponse.json({ error: data?.error || data?.message || 'Failed to countersign IO' }, { status: res.status })
    }
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('IO countersign proxy error:', error)
    return NextResponse.json({ error: 'Failed to countersign IO' }, { status: 500 })
  }
}
