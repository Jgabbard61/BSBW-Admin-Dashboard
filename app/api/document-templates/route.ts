export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { DEFAULT_IO_TEMPLATE, DEFAULT_LPA_TEMPLATE } from '@/lib/document-template-defaults'

const KEYS = ['io_terms', 'lpa_terms'] as const
type TemplateKey = (typeof KEYS)[number]

const DEFAULTS: Record<TemplateKey, string> = {
  io_terms: DEFAULT_IO_TEMPLATE,
  lpa_terms: DEFAULT_LPA_TEMPLATE,
}

// GET /api/document-templates — the editable master boilerplate for IO/LPA
// documents (bsbw-qa-backend's io.service.ts reads the SAME `document_template`
// rows when it builds a new or still-unsigned IO/LPA). Returns the saved content
// for each key, or the hardcoded default (what's live today) if nothing has ever
// been saved — so the editor always shows real, current text, never a blank box.
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rows = await prisma.document_template.findMany({ where: { key: { in: [...KEYS] } } })
  const byKey = new Map(rows.map((r) => [r.key, r]))

  const templates = KEYS.map((key) => {
    const row = byKey.get(key)
    return {
      key,
      content: row?.content ?? DEFAULTS[key],
      isDefault: !row,
      updatedAt: row?.updated_at ?? null,
      updatedBy: row?.updated_by ?? null,
    }
  })

  return NextResponse.json({ templates })
}

// PUT /api/document-templates — save one template. Only affects IOs/LPAs created
// from now on, plus any still-unsigned (pending) one, which re-renders live from
// whatever is currently saved here — never an already-signed document, which is
// permanently frozen to the text that vendor actually signed.
export async function PUT(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const key = body?.key
  const content = body?.content

  if (!KEYS.includes(key)) {
    return NextResponse.json({ error: `key must be one of: ${KEYS.join(', ')}` }, { status: 400 })
  }
  if (typeof content !== 'string' || content.trim().length === 0) {
    return NextResponse.json({ error: 'content is required' }, { status: 400 })
  }

  const updatedBy = session.user?.email ?? session.user?.name ?? null

  const saved = await prisma.document_template.upsert({
    where: { key },
    create: { key, content, updated_by: updatedBy },
    update: { content, updated_by: updatedBy },
  })

  return NextResponse.json({
    key: saved.key,
    content: saved.content,
    isDefault: false,
    updatedAt: saved.updated_at,
    updatedBy: saved.updated_by,
  })
}
