export const dynamic = 'force-dynamic'

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { parse } from 'csv-parse/sync'
import { adCheckerPrisma } from '@/lib/ad-checker/db'

/**
 * CSV import. Accepts either a multipart form upload (field name "file") or a
 * raw text/csv body. Expected columns (case-insensitive, all optional except
 * "name" / "publisher name"):
 *   name | publisher name, company name, website, domain,
 *   facebook page url, instagram url, facebook page id, google advertiser id, notes
 */

const HEADER_MAP: Record<string, string> = {
  name: 'name',
  'publisher name': 'name',
  'company name': 'companyName',
  company: 'companyName',
  website: 'website',
  domain: 'domain',
  'facebook page url': 'facebookPageUrl',
  'facebook page': 'facebookPageUrl',
  'instagram url': 'instagramUrl',
  instagram: 'instagramUrl',
  'facebook page id': 'facebookPageId',
  'google advertiser id': 'googleAdvertiserId',
  notes: 'notes',
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase()
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const contentType = req.headers.get('content-type') ?? ''
  let csvText: string

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing 'file' field in form data" }, { status: 400 })
    }
    csvText = await file.text()
  } else {
    csvText = await req.text()
  }

  if (!csvText.trim()) {
    return NextResponse.json({ error: 'Empty CSV body' }, { status: 400 })
  }

  let rows: Record<string, string>[]
  try {
    rows = parse(csvText, { columns: true, skip_empty_lines: true, trim: true })
  } catch (err) {
    return NextResponse.json(
      { error: `Failed to parse CSV: ${err instanceof Error ? err.message : String(err)}` },
      { status: 400 },
    )
  }

  const results = { created: 0, updated: 0, skipped: [] as { row: number; reason: string }[] }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const mapped: Record<string, string> = {}
    for (const [rawKey, value] of Object.entries(row)) {
      const key = HEADER_MAP[normalizeHeader(rawKey)]
      if (key && value) mapped[key] = value
    }

    if (!mapped.name) {
      results.skipped.push({ row: i + 2, reason: 'Missing publisher name' })
      continue
    }

    const existing = await adCheckerPrisma.publisher.findFirst({ where: { name: mapped.name } })
    if (existing) {
      await adCheckerPrisma.publisher.update({ where: { id: existing.id }, data: mapped })
      results.updated++
    } else {
      await adCheckerPrisma.publisher.create({ data: mapped as { name: string } })
      results.created++
    }
  }

  return NextResponse.json({ results })
}
