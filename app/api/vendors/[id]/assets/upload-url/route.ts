export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { generatePresignedUploadUrl } from '@/lib/s3'

const ALLOWED = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'application/pdf',
  'video/mp4',
])

// POST /api/vendors/[id]/assets/upload-url — returns a presigned URL for a
// private upload. Body: { fileName, contentType }
export async function POST(
  req: Request,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { fileName, contentType } = await req.json()
    if (!fileName || !contentType) {
      return NextResponse.json({ error: 'fileName and contentType are required' }, { status: 400 })
    }
    if (!ALLOWED.has(String(contentType).toLowerCase())) {
      return NextResponse.json({ error: 'Unsupported file type. Allowed: JPG, PNG, PDF, MP4.' }, { status: 400 })
    }

    const safeName = String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_')
    const keyName = `vendor-assets/${params.id}/${safeName}`
    const { uploadUrl, cloud_storage_path } = await generatePresignedUploadUrl(
      keyName,
      contentType,
      false // private
    )
    return NextResponse.json({ uploadUrl, cloud_storage_path })
  } catch (error: any) {
    console.error('Presign upload error:', error)
    return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 })
  }
}
