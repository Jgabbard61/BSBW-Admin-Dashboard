export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { uploadBuffer, getFileUrl } from '@/lib/s3'
import { prisma } from '@/lib/db'
import { formatDate, buildCsvContent, buildInvoiceHtml, BILL_TO_DETAILS, type BillTo, type InvoiceData } from '@/lib/invoice-render'
import { dedupePaidRecords } from '@/lib/billing-utils'

// Payments already recorded for this buyer inside the invoice range: the paid record
// for the exact range plus every paid sub-period record inside it (deduped). Read from
// the database at send time so the invoice never depends on the screen having loaded.
async function resolveAmountPaid(data: InvoiceData): Promise<number | null> {
  const buyerId = (data.tdBuyerId || '').trim()
  if (!buyerId || !data.periodStart || !data.periodEnd) return null
  try {
    const ps = new Date(data.periodStart.slice(0, 10) + 'T00:00:00Z')
    const pe = new Date(data.periodEnd.slice(0, 10) + 'T00:00:00Z')
    const paid = await prisma.buyer_invoice_record.findMany({
      where: { td_buyer_id: buyerId, status: 'paid', period_start: { gte: ps }, period_end: { lte: pe } },
      select: { amount: true, period_start: true, period_end: true },
    })
    const total = dedupePaidRecords(paid).reduce((s, r) => s + Number(r.amount), 0)
    return Math.round(total * 100) / 100
  } catch (err) {
    console.error('resolveAmountPaid: DB lookup failed, using value from the screen', err)
    return null
  }
}

// Resolve the buyer's "Bill To" details. Prefers the staff-editable record
// stored in the database (buyer_billing_profile), and falls back to the
// built-in map for buyers whose details have not been saved in the UI yet.
async function resolveBillTo(data: InvoiceData): Promise<BillTo | undefined> {
  const raw = (data.tdBuyerId || data.buyerName || '').trim()
  if (!raw) return undefined
  const key = raw.split(/\s+/)[0].toUpperCase()

  try {
    const profile = await prisma.buyer_billing_profile.findUnique({
      where: { td_buyer_id: key },
    })
    if (profile && (profile.company_name || profile.bill_to)) {
      const lines = (profile.bill_to || '')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
      return { companyName: profile.company_name || '', lines }
    }
  } catch (err) {
    console.error('resolveBillTo: DB lookup failed, using fallback map', err)
  }

  return BILL_TO_DETAILS[key]
}

// ---------------------------------------------------------------------------
// PDF generation via the Abacus HTML2PDF API. Invoice PDFs are small, single
// documents that render in a few seconds, so we poll (bounded well under the
// gateway timeout) and return the PDF buffer. Returns null on any failure so
// the email still sends (just without the PDF link).
// ---------------------------------------------------------------------------
async function generateInvoicePdf(html: string): Promise<Buffer | null> {
  try {
    const apiKey = process.env.ABACUSAI_API_KEY
    if (!apiKey) return null
    const createResp = await fetch('https://apps.abacus.ai/api/createConvertHtmlToPdfRequest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        html_content: html,
        pdf_options: {
          format: 'A4',
          print_background: true,
          margin: { top: '18px', right: '18px', bottom: '18px', left: '18px' },
        },
      }),
    })
    if (!createResp.ok) return null
    const created = await createResp.json().catch(() => null)
    const requestId = created?.request_id
    if (!requestId) return null

    const deadline = Date.now() + 85000
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000))
      const stResp = await fetch('https://apps.abacus.ai/api/getConvertHtmlToPdfStatus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ request_id: requestId }),
      })
      const st = await stResp.json().catch(() => null)
      const status = st?.status
      if (status === 'SUCCESS') {
        const b64 = st?.result?.result
        return b64 ? Buffer.from(b64, 'base64') : null
      }
      if (status === 'FAILED') return null
    }
    return null
  } catch (err) {
    console.error('Invoice PDF generation failed', err)
    return null
  }
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const data: InvoiceData = await req.json()

    if (!data.buyerEmail) {
      return NextResponse.json({ error: 'Buyer email is required' }, { status: 400 })
    }

    // Support multiple recipients: split a comma- (or semicolon-) separated
    // string into individual addresses. The email gateway only accepts ONE
    // address per send, so we send the invoice to each recipient in a loop.
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const recipients = Array.from(
      new Set(
        String(data.buyerEmail)
          .split(/[,;]/)
          .map((e) => e.trim())
          .filter((e) => e.length > 0)
      )
    )

    if (recipients.length === 0) {
      return NextResponse.json({ error: 'Buyer email is required' }, { status: 400 })
    }

    const invalid = recipients.filter((e) => !emailRegex.test(e))
    if (invalid.length > 0) {
      return NextResponse.json(
        { error: `Invalid email address${invalid.length > 1 ? 'es' : ''}: ${invalid.join(', ')}` },
        { status: 400 }
      )
    }

    const serverPaid = await resolveAmountPaid(data)
    if (serverPaid !== null) data.amountPaid = serverPaid

    const periodLabel = `${formatDate(data.periodStart)} - ${formatDate(data.periodEnd)}`

    // Resolve any per-buyer legal billing entity ("Bill To") details
    const billTo = await resolveBillTo(data)
    const safeName = (data.buyerName || 'buyer').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '')

    // 1. Generate CSV and upload to cloud storage (public URL so buyer can download)
    const csvContent = buildCsvContent(data)
    const csvFileName = `invoice_${safeName}_${data.periodStart}_${data.periodEnd}.csv`
    const cloud_storage_path = await uploadBuffer(csvFileName, csvContent, 'text/csv', true)
    const csvDownloadUrl = await getFileUrl(cloud_storage_path, 'text/csv', true)

    // 2. Generate a printable PDF copy of the invoice and upload it (public URL).
    //    The PDF document itself omits the download buttons. If generation fails
    //    for any reason, the invoice still sends with just the CSV link.
    let pdfDownloadUrl: string | undefined
    try {
      const pdfHtml = buildInvoiceHtml(data, { billTo })
      const pdfBuffer = await generateInvoicePdf(pdfHtml)
      if (pdfBuffer) {
        const pdfFileName = `invoice_${safeName}_${data.periodStart}_${data.periodEnd}.pdf`
        const pdfPath = await uploadBuffer(pdfFileName, pdfBuffer, 'application/pdf', true)
        pdfDownloadUrl = await getFileUrl(pdfPath, 'application/pdf', true)
      }
    } catch (err) {
      console.error('Send invoice: PDF generation/upload failed, sending without PDF link', err)
    }

    // 3. Build email HTML with campaign summary + PDF + CSV download links
    const htmlBody = buildInvoiceHtml(data, { csvUrl: csvDownloadUrl, pdfUrl: pdfDownloadUrl, billTo })

    const appUrl = process.env.NEXTAUTH_URL || ''
    const senderDomain = appUrl ? new URL(appUrl).hostname : 'mail.abacusai.app'

    // 3. Send the invoice to each recipient (the gateway accepts one address
    //    per request, so we loop and aggregate the results).
    const sent: string[] = []
    const failed: { email: string; reason: string }[] = []
    let notificationsDisabled = false

    for (const recipient of recipients) {
      try {
        const response = await fetch('https://apps.abacus.ai/api/sendNotificationEmail', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deployment_token: process.env.ABACUSAI_API_KEY,
            app_id: process.env.WEB_APP_ID,
            notification_id: process.env.NOTIF_ID_BUYER_INVOICE,
            subject: `Invoice - ${data.buyerName} - ${periodLabel}`,
            body: htmlBody,
            is_html: true,
            recipient_email: recipient,
            reply_to: 'Jake@bsbwinc.com',
            sender_email: `noreply@${senderDomain}`,
            sender_alias: 'BSBW Inc.',
          }),
        })

        const raw = await response.text()
        let result: any = null
        try {
          result = JSON.parse(raw)
        } catch {
          console.error('Send invoice: non-JSON response from email gateway', recipient, response.status, raw.slice(0, 300))
          failed.push({ email: recipient, reason: `gateway status ${response.status}` })
          continue
        }

        if (!response.ok || !result?.success) {
          if (result?.notification_disabled) {
            notificationsDisabled = true
            continue
          }
          console.error('Send invoice: email gateway error', recipient, response.status, JSON.stringify(result).slice(0, 300))
          failed.push({ email: recipient, reason: result?.message || `gateway status ${response.status}` })
          continue
        }

        sent.push(recipient)
      } catch (err: any) {
        console.error('Send invoice: send failed', recipient, err)
        failed.push({ email: recipient, reason: err?.message || 'send failed' })
      }
    }

    // All recipients failed
    if (sent.length === 0 && failed.length > 0) {
      return NextResponse.json(
        { error: `The invoice could not be sent. ${failed.map((f) => `${f.email} (${f.reason})`).join('; ')}` },
        { status: 502 }
      )
    }

    // None sent but notifications disabled
    if (sent.length === 0 && notificationsDisabled) {
      return NextResponse.json({ success: true, message: 'Invoice skipped (notifications disabled)' })
    }

    // Success (possibly partial)
    const recipientLabel = sent.length === 1 ? sent[0] : `${sent.length} recipients`
    let message = `Invoice sent to ${recipientLabel}`
    if (failed.length > 0) {
      message += ` — but failed for ${failed.map((f) => f.email).join(', ')}`
    }

    return NextResponse.json({ success: true, message, sent, failed: failed.map((f) => f.email) })
  } catch (error: any) {
    console.error('Send invoice error:', error)
    return NextResponse.json({ error: error.message || 'Failed to send invoice' }, { status: 500 })
  }
}
