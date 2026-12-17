export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { adCheckerPrisma } from '@/lib/ad-checker/db'
import { z } from 'zod'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const publishers = await adCheckerPrisma.publisher.findMany({
    orderBy: { name: 'asc' },
    include: {
      activitySnapshot: true,
      adChecks: {
        orderBy: { checkedAt: 'desc' },
        take: 2, // latest META + latest GOOGLE
      },
    },
  })

  return NextResponse.json({ publishers })
}

const createSchema = z.object({
  name: z.string().min(1),
  companyName: z.string().optional(),
  website: z.string().optional(),
  domain: z.string().optional(),
  facebookPageUrl: z.string().optional(),
  facebookPageId: z.string().optional(),
  instagramUrl: z.string().optional(),
  googleAdvertiserId: z.string().optional(),
  notes: z.string().optional(),
})

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const publisher = await adCheckerPrisma.publisher.create({ data: parsed.data })
  return NextResponse.json({ publisher }, { status: 201 })
}
