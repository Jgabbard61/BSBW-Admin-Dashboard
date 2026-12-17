export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getFileUrl } from '@/lib/s3'

// GET /api/vendors/[id]/assets — list all marketing assets for a vendor,
// with a viewable (signed) URL resolved for each uploaded file.
export async function GET(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const assets = await prisma.vendor_asset.findMany({
      where: { vendor_id: params.id },
      orderBy: [{ campaign_label: 'asc' }, { created_at: 'desc' }],
    })

    const withUrls = await Promise.all(
      (assets ?? []).map(async (a) => {
        let viewUrl: string | null = a.url ?? null
        if (a.asset_type === 'file' && a.cloud_storage_path) {
          try {
            viewUrl = await getFileUrl(a.cloud_storage_path, a.content_type || 'application/octet-stream', false)
          } catch (e) {
            console.error('getFileUrl failed for asset', a.id, e)
            viewUrl = null
          }
        }
        return { ...a, viewUrl }
      })
    )

    return NextResponse.json({ assets: withUrls })
  } catch (error: any) {
    console.error('List vendor assets error:', error)
    return NextResponse.json({ error: 'Failed to load assets' }, { status: 500 })
  }
}

// POST /api/vendors/[id]/assets — create an asset record.
// Body for a URL:  { asset_type:'url', title, url, campaign_label?, note? }
// Body for a file: { asset_type:'file', title, cloud_storage_path, file_name, content_type, file_size, campaign_label?, note? }
export async function POST(
  req: Request,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const vendor = await prisma.vendor_profile.findUnique({ where: { id: params.id } })
    if (!vendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 })

    const body = await req.json()
    const asset_type = body.asset_type === 'file' ? 'file' : 'url'
    const campaign_label = (body.campaign_label || 'General').toString().trim() || 'General'
    const title = (body.title || '').toString().trim()
    const note = body.note ? body.note.toString() : null

    if (asset_type === 'url') {
      let url = (body.url || '').toString().trim()
      if (!url) return NextResponse.json({ error: 'URL is required' }, { status: 400 })
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url
      const created = await prisma.vendor_asset.create({
        data: {
          vendor_id: params.id,
          asset_type: 'url',
          campaign_label,
          title: title || url,
          url,
          note,
        },
      })
      return NextResponse.json({ asset: created })
    }

    // file
    const cloud_storage_path = (body.cloud_storage_path || '').toString()
    if (!cloud_storage_path) return NextResponse.json({ error: 'cloud_storage_path is required' }, { status: 400 })
    const created = await prisma.vendor_asset.create({
      data: {
        vendor_id: params.id,
        asset_type: 'file',
        campaign_label,
        title: title || (body.file_name || 'File').toString(),
        note,
        cloud_storage_path,
        file_name: body.file_name ? body.file_name.toString() : null,
        content_type: body.content_type ? body.content_type.toString() : null,
        file_size: typeof body.file_size === 'number' ? body.file_size : null,
      },
    })
    return NextResponse.json({ asset: created })
  } catch (error: any) {
    console.error('Create vendor asset error:', error)
    return NextResponse.json({ error: 'Failed to save asset' }, { status: 500 })
  }
}
