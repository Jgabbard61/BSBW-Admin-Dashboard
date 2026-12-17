export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { adCheckerPrisma } from '@/lib/ad-checker/db'
import { z } from 'zod'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const publisher = await adCheckerPrisma.publisher.findUnique({
    where: { id },
    include: {
      activitySnapshot: true,
      adChecks: { orderBy: { checkedAt: 'desc' }, take: 52 },
      detectedAds: { orderBy: { createdAt: 'desc' }, take: 100 },
    },
  })
  if (!publisher) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ publisher })
}

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  companyName: z.string().nullable().optional(),
  website: z.string().nullable().optional(),
  domain: z.string().nullable().optional(),
  facebookPageUrl: z.string().nullable().optional(),
  facebookPageId: z.string().nullable().optional(),
  instagramUrl: z.string().nullable().optional(),
  googleAdvertiserId: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const body = await req.json()
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const publisher = await adCheckerPrisma.publisher.update({ where: { id }, data: parsed.data })
  return NextResponse.json({ publisher })
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  // Soft delete - preserves history instead of destroying check/ad records.
  const publisher = await adCheckerPrisma.publisher.update({ where: { id }, data: { isActive: false } })
  return NextResponse.json({ publisher })
}
