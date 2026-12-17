export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { sendNotificationEmail } from '@/lib/email'

// POST /api/vendors/:id/send-portal-credentials
// body: { force?: boolean } — force is required to regenerate/resend for a vendor
// who already has portal access, since that invalidates their current password.
// This is the manual, admin-triggered counterpart to the automatic provisioning
// that fires on IO+LPA countersign (see bsbw-vendor-portal's io-countersigned
// webhook) — for vendors who signed before that existed, or who need a reset.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json().catch(() => ({}))
    const force = Boolean(body?.force)
    const skipEmail = Boolean(body?.skipEmail)

    const vendor = await prisma.vendor_profile.findUnique({
      where: { id: params.id },
      select: { id: true, company_name: true, contact_name: true, email: true, password_hash: true },
    })
    if (!vendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 })
    if (vendor.password_hash && !force) {
      return NextResponse.json(
        { error: 'This vendor already has portal access. Pass force to regenerate and resend.' },
        { status: 409 },
      )
    }

    const plainPassword = crypto.randomBytes(9).toString('base64url')
    const passwordHash = await bcrypt.hash(plainPassword, 10)
    await prisma.vendor_profile.update({
      where: { id: vendor.id },
      data: { password_hash: passwordHash, portal_invited_at: new Date() },
    })

    const portalUrl = process.env.VENDOR_PORTAL_URL || ''
    let sent = false
    let sendError: string | null = null

    if (skipEmail) {
      sendError = 'Email skipped by request — password generated only.'
    } else if (portalUrl) {
      const htmlBody = `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto;">
          <p style="color: #374151;">Hi ${vendor.contact_name || vendor.company_name},</p>
          <p style="color: #374151;">You now have access to the BSBW Inc vendor portal, where you can see all your calls, their payout status, and your billing history any time.</p>
          <div style="background: #f9fafb; padding: 20px; border-radius: 8px; margin: 16px 0; border: 1px solid #e5e7eb;">
            <p style="margin: 6px 0; color: #374151;"><strong>Portal:</strong> <a href="${portalUrl}/login">${portalUrl}/login</a></p>
            <p style="margin: 6px 0; color: #374151;"><strong>Email:</strong> ${vendor.email}</p>
            <p style="margin: 6px 0; color: #374151;"><strong>Password:</strong> ${plainPassword}</p>
          </div>
          <p style="color: #6b7280; font-size: 12px;">We'd recommend keeping this password somewhere safe. If you ever lose access, just reach out and we'll issue a new one.</p>
        </div>
      `
      const result = await sendNotificationEmail({
        subject: 'Your BSBW Inc Vendor Portal Login',
        body: htmlBody,
        recipientEmail: vendor.email,
        replyTo: 'Jake@bsbwinc.com',
      })
      sent = result.success
      if (!sent) sendError = result.message || result.error || 'send failed'
    } else {
      sendError = 'VENDOR_PORTAL_URL is not configured'
    }

    // The password is only returned here so the admin can manually relay it if
    // the email send failed — it is never logged.
    return NextResponse.json({ success: true, email: vendor.email, password: plainPassword, sent, sendError })
  } catch (error: any) {
    console.error('Send portal credentials error:', error)
    return NextResponse.json({ error: error.message || 'Failed to send portal credentials' }, { status: 500 })
  }
}
