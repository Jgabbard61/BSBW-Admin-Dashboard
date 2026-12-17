export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const log = await prisma.email_failure_log.findUnique({ where: { id: params.id } })
  if (!log) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const appUrl = process.env.NEXTAUTH_URL || ''
  let senderDomain = 'mail.abacusai.app'
  try {
    if (appUrl) senderDomain = new URL(appUrl).hostname
  } catch {}

  // A logged recipient can be more than one address joined with a comma (a
  // vendor record with multiple contacts) — the mail API only takes one
  // recipient per call, so send to each separately rather than passing the
  // joined string straight through (that silently reached no one).
  const recipients = (log.recipient ?? '').split(',').map((r) => r.trim()).filter(Boolean)

  try {
    const sendOne = async (recipientEmail: string) => {
      const response = await fetch('https://apps.abacus.ai/api/sendNotificationEmail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deployment_token: process.env.ABACUSAI_API_KEY,
          app_id: process.env.WEB_APP_ID,
          notification_id: log.notification || undefined,
          subject: log.subject,
          body: log.body,
          is_html: true,
          recipient_email: recipientEmail,
          sender_email: `noreply@${senderDomain}`,
          sender_alias: 'BSBW Inc',
        }),
      })

      const raw = await response.text()
      let result: any = null
      try {
        result = JSON.parse(raw)
      } catch {
        return { ok: false, message: `Gateway returned status ${response.status}`, throttled: false }
      }

      const inner = result?.result
      const message: string = inner?.message ?? result?.message ?? ''
      const throttled: boolean =
        inner?.throttled === true || result?.throttled === true || /compute points|throttl|insufficient/i.test(message)
      const actuallySent = result?.success === true && (inner == null || inner?.success === true)
      return { ok: actuallySent, message: message || (actuallySent ? '' : 'Email was not sent'), throttled }
    }

    const outcomes = await Promise.all(recipients.map(sendOne))
    const allSent = outcomes.length > 0 && outcomes.every((o) => o.ok)
    const anyThrottled = outcomes.some((o) => o.throttled)
    const combinedMessage = outcomes
      .map((o, i) => (o.ok ? null : `${recipients[i]}: ${o.message}`))
      .filter(Boolean)
      .join('; ')

    if (!allSent) {
      await prisma.email_failure_log.update({
        where: { id: log.id },
        data: {
          attempts: { increment: 1 },
          last_attempt: new Date(),
          throttled: anyThrottled,
          error_message: combinedMessage || 'Email was not sent',
        },
      })
      return NextResponse.json({ success: false, throttled: anyThrottled, error: combinedMessage || 'Email was not sent' }, { status: 502 })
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
