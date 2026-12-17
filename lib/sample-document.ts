// Generates a downloadable .docx of a BLANK/SAMPLE Insertion Order or Lead
// Purchase Agreement — a stand-in vendor name and a couple of real campaigns,
// so staff have something to hand a prospective buyer/vendor as "this is what
// our IO/LPA format looks like" without pulling an actual signed deal's file.
//
// This deliberately re-derives the same text a real IO/LPA gets (mirroring
// bsbw-qa-backend's io.service.ts buildTerms/buildMultiCampaignTerms/
// buildLeadPurchaseAgreement) rather than calling it — qa-backend is a
// separately-deployed app, so there's nothing in this repo to import. Reads the
// same document_template rows (with the same hardcoded-default fallback) so a
// sample always reflects whatever text is actually live right now.
import { Document, Packer, Paragraph, TextRun } from 'docx'
import { prisma } from '@/lib/db'
import { DEFAULT_IO_TEMPLATE, DEFAULT_LPA_TEMPLATE } from '@/lib/document-template-defaults'

const SAMPLE_VENDOR_NAME = 'XYZ Marketing LLC'

async function getTemplateText(key: 'io_terms' | 'lpa_terms'): Promise<string> {
  const row = await prisma.document_template.findUnique({ where: { key } })
  if (row?.content) return row.content
  return key === 'io_terms' ? DEFAULT_IO_TEMPLATE : DEFAULT_LPA_TEMPLATE
}

function isRTBCampaign(name: string | null | undefined): boolean {
  return (name || '').toLowerCase().includes('rtb')
}

const PAYOUT_TYPE_LABEL: Record<string, string> = {
  per_conversion: 'per conversion',
  per_call: 'per call',
  per_qualified_call: 'per qualified call',
}

function formatPayoutLine(campaign: { name: string; payout: any; payout_type: string | null }): string {
  if (isRTBCampaign(campaign.name)) {
    return 'Variable — determined by real-time bidding (no guaranteed minimum)'
  }
  const type = campaign.payout_type ? (PAYOUT_TYPE_LABEL[campaign.payout_type] || campaign.payout_type) : ''
  return `$${Number(campaign.payout).toFixed(2)}${type ? ' ' + type : ''}`
}

function fillIOTemplate(template: string, allowedTraffic: string, restrictedTraffic: string): string {
  return template
    .replace(/\{\{ALLOWED_TRAFFIC\}\}/g, allowedTraffic)
    .replace(/\{\{RESTRICTED_TRAFFIC\}\}/g, restrictedTraffic)
}

// Picks up to 2 real, currently-active campaigns to show in Section 1 — real
// text reads far better as a sample than lorem-ipsum placeholders, and this is
// never attached to an actual deal so there's no confidentiality concern.
async function pickSampleCampaigns() {
  const active = await prisma.campaign.findMany({
    where: { is_active: true },
    orderBy: { sort_order: 'asc' },
    take: 2,
  })
  if (active.length > 0) return active
  return prisma.campaign.findMany({ orderBy: { created_at: 'desc' }, take: 2 })
}

export async function buildSampleIoText(): Promise<string> {
  const campaigns = await pickSampleCampaigns()

  const specs: (string | null)[] = []
  campaigns.forEach((c, i) => {
    if (i > 0) specs.push('')
    specs.push(`   Campaign ${i + 1}: ${c.name}`)
    specs.push(`   Industry:          ${c.industry ?? '—'}`)
    specs.push(`   Call Type:          ${c.call_type ?? '—'}`)
    specs.push(`   Payout:            ${formatPayoutLine(c)}`)
    if (c.min_duration) specs.push(`   Min Duration:       ${c.min_duration} seconds`)
    if (c.geographic_focus) specs.push(`   Geographic Focus:   ${c.geographic_focus}`)
    if (c.requirements) specs.push(`   Requirements:       ${c.requirements}`)
    if (c.compliance_notes) specs.push(`   Caps/Notes:         ${c.compliance_notes}`)
  })

  const allowed = campaigns.map((c) => c.allowed_traffic || 'All compliant traffic sources').join('; ')
  const restricted = campaigns
    .map((c) => c.restricted_traffic || 'Robocalls, Cold Transfers, Auto-dialers, Pre-recorded messages, Incentivized traffic')
    .join('; ')

  const lines: (string | null)[] = [
    'AFFILIATE INSERTION ORDER',
    '',
    '(SAMPLE — for format reference only, not a real agreement)',
    '',
    `This Insertion Order ("IO") is entered into between BSBW Inc ("Company") and ${SAMPLE_VENDOR_NAME} ("Affiliate"), and is subject to the terms below. This IO is effective as of the date of last signature and governs the Affiliate's participation in the Campaign(s) described herein.`,
    '',
    campaigns.length > 1 ? `This IO covers ${campaigns.length} campaign(s).` : null,
    '',
    '1. CAMPAIGN SPECIFICATIONS',
    '',
    ...specs,
    '',
    '   For RTB (Real Time Bidding) campaigns: payout is fully determined by',
    '   real-time buyer bidding, with no fixed rate and no guaranteed minimum.',
    '   BSBW retains 15% of the winning bid amount on RTB campaigns.',
    '',
    '',
  ]

  const template = await getTemplateText('io_terms')
  lines.push(fillIOTemplate(template, allowed, restricted))

  return lines.filter((l) => l !== null).join('\n')
}

export async function buildSampleLpaText(): Promise<string> {
  const header = `LEAD PURCHASE AGREEMENT

(SAMPLE — for format reference only, not a real agreement)

This Lead Purchase Agreement ("Agreement") is entered into by and between BSBW Inc, an Arizona corporation located at Maricopa County, AZ ("BSBW" or "Buyer") and ${SAMPLE_VENDOR_NAME}, a Delaware limited liability company located at 123 Sample St, Wilmington, DE ("Seller" or "Publisher"). This Agreement will be effective as of the date of the last recorded signature below (the "Effective Date"). BSBW and Seller may each be individually referred to herein as a "Party" and collectively as the "Parties."

`
  const template = await getTemplateText('lpa_terms')
  return header + template
}

// Renders plain text (one logical line per array entry, already \n-joined) into
// a .docx buffer — the first line is styled as a title, everything else is a
// plain paragraph. No rich formatting beyond that: this mirrors the plain-text
// legal body used everywhere else in the real signing flow.
export async function textToDocxBuffer(text: string): Promise<Buffer> {
  const rawLines = text.split('\n')
  const paragraphs: Paragraph[] = rawLines.map((line, i) => {
    if (line.trim() === '') return new Paragraph({ text: '' })
    if (i === 0) return new Paragraph({ children: [new TextRun({ text: line, bold: true, size: 32 })] })
    return new Paragraph({ children: [new TextRun(line)] })
  })

  const doc = new Document({ sections: [{ children: paragraphs }] })
  return Packer.toBuffer(doc)
}
