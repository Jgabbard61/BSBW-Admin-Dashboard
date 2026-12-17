export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { sendNotificationEmail } from '@/lib/email'

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const log = await prisma.email_failure_log.findUnique({ where: { id: params.id } })
  if (!log) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  try {
    const result = await sendNotificationEmail({
      subject: log.subject,
      body: log.body,
      recipientEmail: log.recipient ?? '',
    })

    if (!result.success) {
      await prisma.email_failure_log.update({
        where: { id: log.id },
        data: {
          attempts: { increment: 1 },
          last_attempt: new Date(),
          error_message: result.message || result.error || 'Email was not sent',
        },
      })
      return NextResponse.json({ success: false, error: result.message || result.error || 'Email was not sent' }, { status: 502 })
    }

    const updated = await prisma.email_failure_log.update({
      where: { id: log.id },
      data: {
        attempts: { increment: 1 },
        last_attempt: new Date(),
        resolved: true,
        resolved_at: new Date(),
        error_message: null,
        throttled: false,
      },
    })

    return NextResponse.json({ success: true, data: updated })
  } catch (error: any) {
    await prisma.email_failure_log.update({
      where: { id: log.id },
      data: { attempts: { increment: 1 }, last_attempt: new Date(), error_message: error?.message ?? 'Unknown error' },
    })
    return NextResponse.json({ success: false, error: error?.message ?? 'Unknown error' }, { status: 500 })
  }
}
