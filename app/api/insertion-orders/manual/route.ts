export const dynamic = "force-dynamic";

import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { uploadBuffer } from '@/lib/s3'
import { randomBytes } from 'crypto'

// POST /api/insertion-orders/manual — records an insertion_order for an agreement
// that ALREADY EXISTS outside this system (a vendor onboarded before this tool was
// built, or one whose paperwork was handled some other way) instead of running the
// normal apply -> sign -> countersign flow for something that's already in effect.
// Writes it in directly as fully-executed/active, with the real historical dates, so
// billing-dues.ts picks up its real billing_cycle/effective_date immediately instead
// of silently defaulting to Monthly/Net 30 for a vendor that actually has different
// terms.
//
// NOTE: none of this — nor a Lead Purchase Agreement — is what makes a vendor show up
// in Billing/all-vendors-report or Notifications at all. That's gated purely by
// vendor_profile.td_source_id/moja_publisher_id (see /api/vendors/unlinked and the
// PATCH handler on /api/vendors/[id]). This endpoint only gets the vendor's real
// terms/start-date on record for a vendor that's ALREADY linked; it can't make an
// unlinked vendor appear anywhere.
//
// Optionally also creates a matching lead_purchase_agreement (checked via
// create_lpa=true) when the vendor has none yet — needed for flows elsewhere (like
// /api/vendors/add-campaign-options) that check for an active LPA before allowing
// more campaigns to be added, NOT needed for billing/Notifications itself. Its text
// is deliberately short and references the attached document (if any) as the real
// agreement, rather than reproducing BSBW's full legal LPA template here — that
// template lives once, in qa-backend's io.service.ts, and duplicating it into a
// second codebase would risk the two drifting out of sync over time.
async function nextIONumber(): Promise<string> {
  const year = new Date().getFullYear()
  const counter = await prisma.io_counter.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton', year, count: 1 },
    update: { count: { increment: 1 }, year },
  })
  if (counter.year !== year) {
    await prisma.io_counter.update({ where: { id: 'singleton' }, data: { year, count: 1 } })
    return `BSBW-IO-${year}-0001`
  }
  return `BSBW-IO-${year}-${String(counter.count).padStart(4, '0')}`
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const form = await req.formData()
    const vendorId = String(form.get('vendor_id') ?? '')
    // Accepts either a single campaign_id or a comma-separated campaign_ids list —
    // one historical IO can cover multiple campaigns, same as the normal sign flow's
    // "Add Campaign" dialog (createMultiCampaignIO), which this mirrors.
    const campaignIdsRaw = String(form.get('campaign_ids') ?? form.get('campaign_id') ?? '')
    const campaignIds = Array.from(new Set(campaignIdsRaw.split(',').map((s) => s.trim()).filter(Boolean)))
    const payoutRaw = String(form.get('payout') ?? '')
    const payoutType = String(form.get('payout_type') ?? '')
    const billingCycle = String(form.get('billing_cycle') ?? '')
    const effectiveDateRaw = String(form.get('effective_date') ?? '')
    const specialTerms = String(form.get('special_terms') ?? '').trim() || null
    const createLpa = String(form.get('create_lpa') ?? '') === 'true'
    const file = form.get('file')

    if (!vendorId || campaignIds.length === 0) return NextResponse.json({ error: 'vendor_id and at least one campaign are required' }, { status: 400 })
    if (!payoutRaw || Number.isNaN(Number(payoutRaw))) return NextResponse.json({ error: 'A valid payout amount is required' }, { status: 400 })
    if (!payoutType) return NextResponse.json({ error: 'payout_type is required' }, { status: 400 })
    if (!billingCycle) return NextResponse.json({ error: 'billing_cycle is required' }, { status: 400 })
    if (!effectiveDateRaw) return NextResponse.json({ error: 'effective_date is required — the real date this vendor started under these terms' }, { status: 400 })

    const effectiveDate = new Date(`${effectiveDateRaw}T00:00:00Z`)
    if (Number.isNaN(effectiveDate.getTime())) return NextResponse.json({ error: 'Invalid effective_date' }, { status: 400 })
    if (effectiveDate.getTime() > Date.now()) return NextResponse.json({ error: 'effective_date cannot be in the future for a historical IO' }, { status: 400 })

    const [vendor, campaigns] = await Promise.all([
      prisma.vendor_profile.findUnique({ where: { id: vendorId } }),
      prisma.campaign.findMany({ where: { id: { in: campaignIds } }, orderBy: { name: 'asc' } }),
    ])
    if (!vendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 })
    if (campaigns.length === 0) return NextResponse.json({ error: 'No matching campaigns found' }, { status: 404 })
    if (campaigns.length !== campaignIds.length) {
      return NextResponse.json({ error: `${campaignIds.length - campaigns.length} selected campaign(s) no longer exist` }, { status: 404 })
    }
    const campaign = campaigns[0] // primary — alphabetically first, same convention as createMultiCampaignIO
    if (!vendor.td_source_id && !vendor.moja_publisher_id) {
      return NextResponse.json(
        { error: `${vendor.company_name} has no td_source_id or moja_publisher_id set — it can't be matched to any real call data regardless of an IO on file. Link it first.` },
        { status: 400 },
      )
    }

    let ioPdfPath: string | null = null
    if (file instanceof File && file.size > 0) {
      const buffer = Buffer.from(await file.arrayBuffer())
      ioPdfPath = await uploadBuffer(file.name || 'insertion-order.pdf', buffer, file.type || 'application/pdf', false)
    }

    const ioNumber = await nextIONumber()
    const campaignNames = campaigns.map((c) => c.name).join(', ')
    const terms = [
      `HISTORICAL INSERTION ORDER — recorded manually on ${new Date().toISOString().split('T')[0]} by ${session.user?.email ?? session.user?.name ?? 'an admin'}.`,
      `This record documents an agreement with ${vendor.company_name} for ${campaignNames} that was already in effect outside this system; it was not generated or signed through this tool's normal sign flow.`,
      ioPdfPath ? 'A copy of the original signed agreement is attached to this record.' : 'No document was attached to this record at the time it was created.',
      specialTerms ? `\nSPECIAL TERMS\n\n${specialTerms}` : null,
    ].filter(Boolean).join('\n\n')

    const io = await prisma.insertion_order.create({
      data: {
        io_number: ioNumber,
        vendor_id: vendorId,
        campaign_id: campaign.id,
        campaign_ids: JSON.stringify(campaigns.map((c) => c.id)),
        payout: Number(payoutRaw),
        payout_type: payoutType,
        billing_cycle: billingCycle,
        terms,
        special_terms: specialTerms,
        sign_token: `historical-${randomBytes(16).toString('hex')}`,
        status: 'active',
        vendor_signed_at: effectiveDate,
        vendor_sign_name: vendor.contact_name,
        counter_signed_at: effectiveDate,
        counter_sign_by: session.user?.email ?? session.user?.name ?? 'admin',
        effective_date: effectiveDate,
        io_pdf_path: ioPdfPath,
      },
      include: { vendor: true, campaign: true },
    })

    let lpaCreated = false
    if (createLpa) {
      const existingActiveLpa = await prisma.lead_purchase_agreement.findFirst({
        where: { vendor_id: vendorId, status: 'active' },
      })
      if (!existingActiveLpa) {
        const agreementText = [
          `HISTORICAL LEAD PURCHASE AGREEMENT — recorded manually on ${new Date().toISOString().split('T')[0]} by ${session.user?.email ?? session.user?.name ?? 'an admin'}.`,
          `This record documents that BSBW Inc and ${vendor.company_name} already have a Lead Purchase Agreement in effect outside this system, associated with insertion order ${ioNumber}; it was not generated or signed through this tool's normal sign flow.`,
          ioPdfPath
            ? 'The real, governing agreement text is the attached document, not this record.'
            : 'No document was attached to this record at the time it was created — the real, governing agreement text lives outside this system.',
        ].join('\n\n')

        await prisma.lead_purchase_agreement.create({
          data: {
            io_id: io.id,
            vendor_id: vendorId,
            agreement_text: agreementText,
            status: 'active',
            sign_token: `historical-${randomBytes(16).toString('hex')}`,
            vendor_signed_at: effectiveDate,
            vendor_sign_name: vendor.contact_name,
            counter_signed_at: effectiveDate,
            counter_sign_by: session.user?.email ?? session.user?.name ?? 'admin',
            agreement_pdf_path: ioPdfPath,
          },
        })
        lpaCreated = true
      }
    }

    return NextResponse.json({ io, lpaCreated })
  } catch (error: any) {
    console.error('Manual IO creation error:', error)
    return NextResponse.json({ error: 'Failed to create insertion order' }, { status: 500 })
  }
}
