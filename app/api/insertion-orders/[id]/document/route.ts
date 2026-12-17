export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getFileUrl } from '@/lib/s3'

function guessContentType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase()
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  }
  return (ext && map[ext]) || 'application/octet-stream'
}

// GET /api/insertion-orders/[id]/document — redirects to a short-lived signed URL
// for the document attached via /api/insertion-orders/manual (io_pdf_path). The file
// is private (uploaded with isPublic: false), so this endpoint is the only way to it.
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const io = await prisma.insertion_order.findUnique({ where: { id: params?.id }, select: { io_pdf_path: true } })
  if (!io?.io_pdf_path) return NextResponse.json({ error: 'No document attached to this IO' }, { status: 404 })

  const url = await getFileUrl(io.io_pdf_path, guessContentType(io.io_pdf_path), false)
  return NextResponse.redirect(url)
}
