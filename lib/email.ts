import { Resend } from 'resend'

const resend = new Resend(process.env.RESEND_API_KEY)

export type SendEmailParams = {
  subject: string
  body: string // HTML
  recipientEmail: string // may be comma-separated for multiple recipients
  replyTo?: string
  /** Defaults to 'BSBW Inc' — e.g. 'BSBW Loss Monitor' for an automated alert sender. */
  fromName?: string
}

export type SendEmailResult = { success: boolean; message?: string; error?: string; raw?: any }

export async function sendNotificationEmail(params: SendEmailParams): Promise<SendEmailResult> {
  // A recipient list can be comma-separated (multiple admin/vendor contacts) —
  // the mail API only accepts one address per call, so fan out individually.
  const recipients = params.recipientEmail.split(',').map((r) => r.trim()).filter(Boolean)
  if (recipients.length > 1) {
    const results = await Promise.all(recipients.map((r) => sendNotificationEmail({ ...params, recipientEmail: r })))
    const allSent = results.every((r) => r.success)
    return { success: allSent, message: allSent ? undefined : results.find((r) => !r.success)?.message }
  }

  try {
    const { data, error } = await resend.emails.send({
      from: `${params.fromName ?? 'BSBW Inc'} <noreply@bsbwinc.com>`,
      to: params.recipientEmail,
      subject: params.subject,
      html: params.body,
      replyTo: params.replyTo,
    })

    if (error) {
      return { success: false, message: error.message, error: error.message, raw: error }
    }
    return { success: true, message: data?.id, raw: data }
  } catch (error: any) {
    return { success: false, error: error?.message ?? 'Unknown error' }
  }
}
