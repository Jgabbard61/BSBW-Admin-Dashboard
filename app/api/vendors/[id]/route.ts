export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const vendor = await prisma.vendor_profile.findUnique({
      where: { id: params?.id },
      include: {
        applications: { include: { campaign: true }, orderBy: { created_at: 'desc' } },
        insertion_orders: {
          include: {
            campaign: true,
            lead_purchase_agreements: {
              select: { id: true, status: true, vendor_signed_at: true, vendor_sign_name: true, counter_signed_at: true, counter_sign_by: true, created_at: true },
              orderBy: { created_at: 'desc' as const },
              take: 1,
            },
          },
          orderBy: { created_at: 'desc' },
        },
      },
    })
    if (!vendor) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json(vendor)
  } catch (error: any) {
    console.error('Vendor detail error:', error)
    return NextResponse.json({ error: 'Failed to load vendor' }, { status: 500 })
  }
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const { company_name, contact_name, email, phone, website, status, td_source_id, moja_publisher_id } = body ?? {}

    const data: any = {}
    if (company_name !== undefined) data.company_name = company_name
    if (contact_name !== undefined) data.contact_name = contact_name
    if (email !== undefined) data.email = email
    if (phone !== undefined) data.phone = phone
    if (website !== undefined) data.website = website
    if (status !== undefined) data.status = status

    // td_source_id/moja_publisher_id are what let Billing and Notifications match
    // this vendor to real call data at all — a vendor with neither set never shows
    // up in either regardless of anything else on file. moja_publisher_id is DB-
    // unique, so guard against accidentally claiming one already linked elsewhere.
    if (td_source_id !== undefined) data.td_source_id = td_source_id || null
    if (moja_publisher_id !== undefined) {
      const next = moja_publisher_id || null
      if (next && !String(next).startsWith('publisher_')) {
        return NextResponse.json({ error: `"${next}" is not a Moja publisher ID (it should start with "publisher_"; org_ IDs are the shared Moja account ID)` }, { status: 400 })
      }
      if (next) {
        const clash = await prisma.vendor_profile.findUnique({ where: { moja_publisher_id: next } })
        if (clash && clash.id !== params?.id) {
          return NextResponse.json({ error: `moja_publisher_id ${next} is already linked to ${clash.company_name}` }, { status: 409 })
        }
      }
      data.moja_publisher_id = next
    }

    const vendor = await prisma.vendor_profile.update({
      where: { id: params?.id },
      data,
    })
    return NextResponse.json(vendor)
  } catch (error: any) {
    console.error('Vendor update error:', error)
    return NextResponse.json({ error: 'Failed to update vendor' }, { status: 500 })
  }
}
