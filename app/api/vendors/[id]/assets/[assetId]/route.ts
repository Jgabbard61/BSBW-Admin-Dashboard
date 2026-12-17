export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { deleteFile } from '@/lib/s3'

// PATCH /api/vendors/[id]/assets/[assetId] — edit title, campaign_label or note.
export async function PATCH(
  req: Request,
  { params }: { params: { id: string; assetId: string } }
) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const data: any = {}
    if (typeof body.title === 'string') data.title = body.title.trim()
    if (typeof body.campaign_label === 'string') data.campaign_label = body.campaign_label.trim() || 'General'
    if (typeof body.note === 'string') data.note = body.note

    const updated = await prisma.vendor_asset.update({
      where: { id: params.assetId },
      data,
    })
    return NextResponse.json({ asset: updated })
  } catch (error: any) {
    console.error('Update vendor asset error:', error)
    return NextResponse.json({ error: 'Failed to update asset' }, { status: 500 })
  }
}

// DELETE /api/vendors/[id]/assets/[assetId] — remove record and any stored file.
export async function DELETE(
  _req: Request,
  { params }: { params: { id: string; assetId: string } }
) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const asset = await prisma.vendor_asset.findUnique({ where: { id: params.assetId } })
    if (!asset) return NextResponse.json({ error: 'Asset not found' }, { status: 404 })

    if (asset.asset_type === 'file' && asset.cloud_storage_path) {
      try {
        await deleteFile(asset.cloud_storage_path)
      } catch (e) {
        console.error('deleteFile failed (continuing to remove record):', e)
      }
    }

    await prisma.vendor_asset.delete({ where: { id: params.assetId } })
    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('Delete vendor asset error:', error)
    return NextResponse.json({ error: 'Failed to delete asset' }, { status: 500 })
  }
}
