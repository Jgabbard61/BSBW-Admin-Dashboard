export function formatMoney(amount: number): string {
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function formatDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00Z')
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
}

export interface CallDetail {
  id: number
  date: string
  callerNumber: string
  city: string
  duration: number
  revenue: number
}

export interface CampaignBreakdown {
  campaign: string
  calls: number
  revenue: number
  callDetails: CallDetail[]
}

export interface InvoiceData {
  buyerName: string
  buyerEmail: string
  periodStart: string
  periodEnd: string
  dueDate?: string
  totalCalls: number
  totalRevenue: number
  campaignBreakdown: CampaignBreakdown[]
  invoiceNumber?: string
  tdBuyerId?: string
  // Payments already received for this period. When > 0 the invoice shows the
  // full total, the payments received and the remaining balance due.
  amountPaid?: number
}

export function paidAndBalance(data: InvoiceData) {
  const paid = Math.round((Number(data.amountPaid) || 0) * 100) / 100
  const balance = Math.max(0, Math.round((data.totalRevenue - paid) * 100) / 100)
  return { paid, balance }
}

// ---------------------------------------------------------------------------
// Per-buyer "Bill To" billing entity details.
// Keyed by the parent-buyer key (leading name token, upper-cased). Only buyers
// that require a specific legal billing entity on their invoice appear here;
// all other buyers are unaffected (no Bill To block is rendered).
// ---------------------------------------------------------------------------
export interface BillTo {
  companyName: string
  lines: string[]
}

export const BILL_TO_DETAILS: Record<string, BillTo> = {
  IDS: {
    companyName: 'IDSR B.V.',
    lines: [
      'VAT nr: NL863252734B01',
      'COC nr: 84543531',
      'Steenweg 76',
      '6131BH Sittard',
      'The Netherlands',
    ],
  },
}

// ---------------------------------------------------------------------------
// CSV generation – full call detail attached to every invoice email
// ---------------------------------------------------------------------------
export function buildCsvContent(data: InvoiceData): string {
  const escape = (v: string) => {
    if (v.includes(',') || v.includes('"') || v.includes('\n')) {
      return '"' + v.replace(/"/g, '""') + '"'
    }
    return v
  }

  const rows: string[] = ['Date,Campaign,Caller ID,City,Duration (sec),Amount Due']
  for (const c of data.campaignBreakdown) {
    for (const call of c.callDetails || []) {
      rows.push([
        escape(formatDateTime(call.date)),
        escape(c.campaign),
        escape(call.callerNumber || ''),
        escape(call.city || ''),
        String(call.duration || 0),
        call.revenue.toFixed(2),
      ].join(','))
    }
  }
  rows.push('')
  rows.push(`,,,,TOTAL,$${formatMoney(data.totalRevenue)}`)
  const { paid, balance } = paidAndBalance(data)
  if (paid > 0) {
    rows.push(`,,,,PAYMENTS RECEIVED,-$${formatMoney(paid)}`)
    rows.push(`,,,,BALANCE DUE,$${formatMoney(balance)}`)
  }
  return rows.join('\n')
}

// ---------------------------------------------------------------------------
// Email HTML – Summary by Campaign only (no itemized calls), + CSV link
// ---------------------------------------------------------------------------
export function buildInvoiceHtml(
  data: InvoiceData,
  opts: { csvUrl?: string; pdfUrl?: string; billTo?: BillTo } = {}
): string {
  const { csvUrl, pdfUrl, billTo } = opts
  const periodLabel = `${formatDate(data.periodStart)} - ${formatDate(data.periodEnd)}`

  // Optional "Bill To" legal billing entity block (per-buyer)
  const billToBlock = billTo ? `
      <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 20px 24px; margin-bottom: 24px;">
        <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase; color: #7c3aed;">Bill To</p>
        <p style="margin: 0 0 6px; font-size: 15px; font-weight: 700; color: #374151;">${billTo.companyName}</p>
        <p style="margin: 0; font-size: 13px; color: #6b7280; line-height: 1.7;">${billTo.lines.join('<br>')}</p>
      </div>` : ''

  // Download buttons (CSV + optional PDF), rendered only when URLs are present
  const buttons: string[] = []
  if (pdfUrl) {
    buttons.push(`<a href="${pdfUrl}" style="display: inline-block; background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%); color: white; text-decoration: none; padding: 14px 28px; border-radius: 8px; font-weight: 600; font-size: 14px; letter-spacing: 0.3px; margin: 6px;">⬇ Download Invoice (PDF)</a>`)
  }
  if (csvUrl) {
    buttons.push(`<a href="${csvUrl}" style="display: inline-block; background: #ffffff; color: #6d28d9; text-decoration: none; padding: 14px 28px; border-radius: 8px; font-weight: 600; font-size: 14px; letter-spacing: 0.3px; border: 1px solid #ddd6fe; margin: 6px;">⬇ Download Call Detail (CSV)</a>`)
  }
  const downloadSection = buttons.length ? `
      <div style="text-align: center; margin-bottom: 24px;">
        ${buttons.join('\n        ')}
        <p style="font-size: 12px; color: #9ca3af; margin: 10px 0 0;">The PDF is a printable copy of this invoice. The CSV contains the complete call-by-call breakdown for this invoice period.</p>
      </div>` : ''

  // Campaign summary rows
  const campaignRows = data.campaignBreakdown.map(c => `
    <tr>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; font-weight: 500;">${c.campaign}</td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; text-align: center;">${c.calls}</td>
      <td style="padding: 12px 16px; border-bottom: 1px solid #e5e7eb; text-align: right; font-weight: 600; font-family: 'Courier New', monospace;">$${formatMoney(c.revenue)}</td>
    </tr>
  `).join('')

  const dueRow = data.dueDate ? `
          <tr>
            <td style="padding: 8px 0;"><span style="color: #6b7280;">Payment Due:</span></td>
            <td style="padding: 8px 0; text-align: right; font-weight: 600; color: #374151;">${formatDate(data.dueDate)}</td>
          </tr>` : ''

  const { paid, balance } = paidAndBalance(data)
  const totalDueBlock = paid > 0 ? `
          <tr>
            <td style="padding: 4px 0;"><span style="color: #6b7280;">Invoice Total:</span></td>
            <td style="padding: 4px 0; text-align: right; font-weight: 600; color: #374151; font-family: 'Courier New', monospace;">$${formatMoney(data.totalRevenue)}</td>
          </tr>
          <tr>
            <td style="padding: 4px 0 10px;"><span style="color: #6b7280;">Payments Received:</span></td>
            <td style="padding: 4px 0 10px; text-align: right; font-weight: 600; color: #374151; font-family: 'Courier New', monospace;">-$${formatMoney(paid)}</td>
          </tr>
          <tr>
            <td style="padding: 4px 0;"><span style="color: #374151; font-size: 18px; font-weight: 700;">Balance Due:</span></td>
            <td style="padding: 4px 0; text-align: right; font-size: 24px; font-weight: 700; color: #059669; font-family: 'Courier New', monospace;">$${formatMoney(balance)}</td>
          </tr>` : `
          <tr>
            <td style="padding: 4px 0;"><span style="color: #374151; font-size: 18px; font-weight: 700;">Total Due:</span></td>
            <td style="padding: 4px 0; text-align: right; font-size: 24px; font-weight: 700; color: #059669; font-family: 'Courier New', monospace;">$${formatMoney(data.totalRevenue)}</td>
          </tr>`

  const invoiceNumRow = data.invoiceNumber ? `
          <tr>
            <td style="padding: 8px 0;"><span style="color: #6b7280;">Invoice #:</span></td>
            <td style="padding: 8px 0; text-align: right; font-weight: 600; color: #374151;">${data.invoiceNumber}</td>
          </tr>` : ''

  return `
<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <div style="max-width: 680px; margin: 0 auto; padding: 32px 16px;">

    <!-- Header -->
    <div style="background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%); border-radius: 12px 12px 0 0; padding: 32px; text-align: center;">
      <h1 style="margin: 0; color: white; font-size: 24px; font-weight: 700; letter-spacing: -0.5px;">BSBW Inc.</h1>
      <p style="margin: 8px 0 0; color: rgba(255,255,255,0.85); font-size: 14px;">Invoice</p>
    </div>

    <!-- Body -->
    <div style="background: white; border-radius: 0 0 12px 12px; padding: 32px; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">

      <p style="font-size: 16px; color: #374151; margin: 0 0 24px;">Hi ${data.buyerName},</p>
      <p style="font-size: 14px; color: #6b7280; line-height: 1.6; margin: 0 0 24px;">
        Please find your invoice below for converted calls delivered during <strong style="color: #374151;">${periodLabel}</strong>.
        Payment can be remitted per the total shown. Reply to this email or contact
        <a href="mailto:Jake@bsbwinc.com" style="color: #7c3aed; text-decoration: none; font-weight: 600;">Jake@bsbwinc.com</a> with any questions.
      </p>

      ${billToBlock}

      <!-- Summary Box -->
      <div style="background: #f9fafb; border-radius: 8px; padding: 24px; margin-bottom: 24px; border: 1px solid #e5e7eb;">
        <table width="100%" cellpadding="0" cellspacing="0" style="font-size: 14px;">
          ${invoiceNumRow}
          <tr>
            <td style="padding: 8px 0;"><span style="color: #6b7280;">Billing Period:</span></td>
            <td style="padding: 8px 0; text-align: right; font-weight: 600; color: #374151;">${periodLabel}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0;"><span style="color: #6b7280;">Converted Calls:</span></td>
            <td style="padding: 8px 0; text-align: right; font-weight: 600; color: #374151;">${data.totalCalls}</td>
          </tr>
          ${dueRow}
          <tr>
            <td colspan="2" style="padding: 12px 0 0; border-top: 2px solid #e5e7eb;"></td>
          </tr>
          ${totalDueBlock}
        </table>
      </div>

      <!-- Campaign Summary -->
      <h3 style="font-size: 16px; color: #374151; margin: 0 0 12px; font-weight: 600;">Summary by Campaign</h3>
      <div style="overflow-x: auto; margin-bottom: 24px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="font-size: 13px; border: 1px solid #e5e7eb; border-radius: 8px; border-collapse: separate; overflow: hidden;">
          <thead>
            <tr style="background: #f9fafb;">
              <th style="padding: 12px 16px; text-align: left; font-weight: 600; color: #6b7280; border-bottom: 2px solid #e5e7eb;">Campaign</th>
              <th style="padding: 12px 16px; text-align: center; font-weight: 600; color: #6b7280; border-bottom: 2px solid #e5e7eb;">Calls</th>
              <th style="padding: 12px 16px; text-align: right; font-weight: 600; color: #6b7280; border-bottom: 2px solid #e5e7eb;">Amount Due</th>
            </tr>
          </thead>
          <tbody>${campaignRows}</tbody>
          <tfoot>
            <tr style="background: #f0fdf4;">
              <td style="padding: 14px 16px; font-weight: 700; color: #374151;">Total</td>
              <td style="padding: 14px 16px; text-align: center; font-weight: 700; color: #374151;">${data.totalCalls}</td>
              <td style="padding: 14px 16px; text-align: right; font-weight: 700; color: #059669; font-size: 16px; font-family: 'Courier New', monospace;">$${formatMoney(data.totalRevenue)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <!-- Download Buttons (PDF + CSV) -->
      ${downloadSection}

      <!-- Payment Instructions -->
      <h3 style="font-size: 16px; color: #374151; margin: 0 0 12px; font-weight: 600;">Payment Instructions</h3>
      <div style="background: #f9fafb; border-radius: 8px; padding: 24px; margin-bottom: 24px; border: 1px solid #e5e7eb;">
        <table width="100%" cellpadding="0" cellspacing="0" style="font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #6b7280; width: 45%;">Beneficiary:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #374151;">BSBW Inc.</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Bank:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #374151;">Wells Fargo</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Account #:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #374151; font-family: 'Courier New', monospace;">3680796343</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Account Type:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #374151;">Business Checking</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Routing # (ACH):</td>
            <td style="padding: 6px 0; font-weight: 600; color: #374151; font-family: 'Courier New', monospace;">122105278</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Routing # (Wire):</td>
            <td style="padding: 6px 0; font-weight: 600; color: #374151; font-family: 'Courier New', monospace;">121000248</td>
          </tr>
          <tr>
            <td colspan="2" style="padding: 10px 0 0; border-top: 1px solid #e5e7eb;"></td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #6b7280;">Zelle:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #374151; font-family: 'Courier New', monospace;">714-904-4104</td>
          </tr>
        </table>
      </div>

      <!-- Footer -->
      <p style="font-size: 13px; color: #9ca3af; line-height: 1.5; margin: 24px 0 0;">
        Questions about this invoice? Contact <a href="mailto:Jake@bsbwinc.com" style="color: #7c3aed;">Jake@bsbwinc.com</a>.
      </p>
    </div>

    <!-- Bottom Footer -->
    <div style="text-align: center; padding: 24px 0;">
      <p style="font-size: 12px; color: #9ca3af; margin: 0;">BSBW Inc. &bull; Performance Marketing</p>
    </div>
  </div>
</body>
</html>
  `
}

