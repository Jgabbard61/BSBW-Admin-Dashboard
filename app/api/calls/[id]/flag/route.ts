export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

// PATCH /api/calls/:id/flag — admin confirms (or un-confirms) this call's AI-detected
// flag as real, before it becomes visible on the vendor portal. The QA system's raw
// flag is a potential issue (e.g. name/word-matching false positives), not a confirmed
// one, so vendor-facing visibility is gated on this human review step.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const confirmed = Boolean(body?.confirmed)

    const result = await prisma.flag.updateMany({
      where: { call_id: params.id },
      data: { vendor_confirmed: confirmed },
    })
    if (result.count === 0) {
      return NextResponse.json({ error: 'No flag found for this call' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, confirmed })
  } catch (error: any) {
    console.error('Flag confirm error:', error)
    return NextResponse.json({ error: 'Failed to update flag' }, { status: 500 })
  }
}
