export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildSampleIoText, buildSampleLpaText, textToDocxBuffer } from '@/lib/sample-document'

// GET /api/document-templates/sample?key=io_terms|lpa_terms — a downloadable
// .docx built from the current live template + a stand-in vendor name + a
// couple of real campaigns, for sending someone "this is our IO/LPA format"
// without touching any real deal.
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const key = request.nextUrl.searchParams.get('key')
  if (key !== 'io_terms' && key !== 'lpa_terms') {
    return NextResponse.json({ error: "key must be 'io_terms' or 'lpa_terms'" }, { status: 400 })
  }

  try {
    const text = key === 'io_terms' ? await buildSampleIoText() : await buildSampleLpaText()
    const buffer = await textToDocxBuffer(text)
    const filename = key === 'io_terms' ? 'BSBW-Sample-Insertion-Order.docx' : 'BSBW-Sample-Lead-Purchase-Agreement.docx'

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    })
  } catch (error: any) {
    return NextResponse.json({ error: error?.message ?? 'Failed to generate sample document' }, { status: 500 })
  }
}
