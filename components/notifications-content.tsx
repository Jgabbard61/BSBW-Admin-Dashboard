'use client'

import { Fragment, useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Bell, AlertTriangle, Clock, ArrowRight, ChevronDown, ChevronRight, Send, CheckCircle2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { formatMoney, formatBillingCycle } from '@/lib/billing-utils'

interface BuyerCampaignBreakdown {
  campaign: string
  calls: number
  revenue: number
  payout: number
  margin: number
}

interface BuyerDueItem {
  buyerId: string | null
  tdBuyerId: string
  buyerName: string
  buyerEmail: string | null
  periodStart: string
  periodEnd: string
  dueDate: string
  daysUntilDue: number
  status: 'no_invoice_yet' | 'unsent' | 'unpaid' | 'partial'
  amount: number | null
  netTermsDays: number
  campaigns: BuyerCampaignBreakdown[]
  childBuyerIds: string[]
}

interface VendorOfferBreakdown {
  offer: string
  calls: number
  payout: number
  revenue: number
  margin: number
}

interface VendorDueItem {
  vendorId: string
  tdSourceId: string
  vendorName: string
  campaignName: string
  billingCycleRaw: string | null
  periodStart: string
  periodEnd: string
  dueDate: string
  daysUntilDue: number
  amount: number
  offerBreakdown: VendorOfferBreakdown[]
}

function formatPeriodLabel(start: string): string {
  const d = new Date(start + 'T00:00:00Z')
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function DueBadge({ daysUntilDue }: { daysUntilDue: number }) {
  if (daysUntilDue < 0) {
    return (
      <span className="flex items-center gap-1 text-red-600 text-xs font-medium">
        <AlertTriangle className="h-3 w-3" /> {Math.abs(daysUntilDue)} day{Math.abs(daysUntilDue) === 1 ? '' : 's'} overdue
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1 text-amber-600 text-xs font-medium">
      <Clock className="h-3 w-3" /> Due in {daysUntilDue} day{daysUntilDue === 1 ? '' : 's'}
    </span>
  )
}

function ExpandToggle({ expanded, onToggle, disabled }: { expanded: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      className="text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed"
      aria-label={expanded ? 'Collapse details' : 'Expand details'}
    >
      {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
    </button>
  )
}

const totalCalls = (rows: Array<{ calls: number }>) => rows.reduce((sum, r) => sum + r.calls, 0)
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Pure date math, duplicated from lib/billing-dues.ts's parseBillingCycle — safe to
// duplicate client-side since it's small and has no DB dependency, unlike the rest
// of that module (which imports prisma and can't be bundled into the browser).
function parseBillingCycleLite(value: string | null | undefined): { periodDays: number; netDays: number } {
  const v = (value || '').trim().toLowerCase()
  const netMatch = v.match(/net\s*-?\s*(\d+)/)
  const explicitNet = netMatch ? parseInt(netMatch[1], 10) : null
  if (v.includes('month')) return { periodDays: 30, netDays: explicitNet ?? 30 }
  if (v.includes('bi-week') || v.includes('biweek') || v.includes('bi_week')) return { periodDays: 14, netDays: explicitNet ?? 15 }
  if (v.includes('week')) return { periodDays: 7, netDays: explicitNet ?? 0 }
  return { periodDays: 30, netDays: 30 }
}

/** The period right after the one just paid — contiguous from periodEnd, so no
 * anchor/epoch math is needed (unlike computing "the current period" from scratch). */
function nextPeriodAfter(periodEnd: string, periodDays: number, netDays: number): { label: string; dueDate: string } {
  const endDate = new Date(periodEnd + 'T00:00:00Z')
  const nextStart = new Date(endDate.getTime() + 86400000)
  const nextEnd =
    periodDays === 30
      ? new Date(Date.UTC(nextStart.getUTCFullYear(), nextStart.getUTCMonth() + 1, 0))
      : new Date(nextStart.getTime() + (periodDays - 1) * 86400000)
  const dueDate = new Date(nextEnd.getTime() + netDays * 86400000)
  const label = periodDays === 30
    ? nextStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : `${nextStart.toISOString().split('T')[0]} – ${nextEnd.toISOString().split('T')[0]}`
  return { label, dueDate: dueDate.toISOString().split('T')[0] }
}

export function NotificationsContent() {
  const [buyerDues, setBuyerDues] = useState<BuyerDueItem[]>([])
  const [vendorDues, setVendorDues] = useState<VendorDueItem[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedBuyers, setExpandedBuyers] = useState<Set<string>>(new Set())
  const [expandedVendors, setExpandedVendors] = useState<Set<string>>(new Set())
  const [buyerEmailDrafts, setBuyerEmailDrafts] = useState<Record<string, string>>({})
  const [busyRows, setBusyRows] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/billing/dues')
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data?.error || `Failed to load notifications (${res.status})`)
        setBuyerDues([])
        setVendorDues([])
        setLoading(false)
        return
      }
      setBuyerDues(data?.buyerDues ?? [])
      setVendorDues(data?.vendorDues ?? [])
    } catch {
      toast.error('Failed to load notifications')
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const totalOwedToVendors = vendorDues.reduce((sum, v) => sum + v.amount, 0)

  const toggleBuyer = (key: string) => {
    setExpandedBuyers((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }
  const toggleVendor = (key: string) => {
    setExpandedVendors((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }

  const setBusy = (key: string, busy: boolean) => {
    setBusyRows((prev) => {
      const next = new Set(prev)
      if (busy) next.add(key); else next.delete(key)
      return next
    })
  }

  // ── Buyer actions ──────────────────────────────────────────────────────────
  const sendBuyerInvoice = async (item: BuyerDueItem, rowKey: string) => {
    const email = (buyerEmailDrafts[rowKey] ?? item.buyerEmail ?? '').trim()
    const recipients = email.split(/[,;]+/).map((e) => e.trim()).filter(Boolean)
    if (recipients.length === 0) { toast.error('Enter an email address first.'); return }
    const bad = recipients.filter((e) => !emailRegex.test(e))
    if (bad.length > 0) { toast.error(`Invalid email address: ${bad.join(', ')}`); return }
    if (item.childBuyerIds.length === 0) { toast.error('No underlying buyer IDs on file for this period — open Billing instead.'); return }

    setBusy(rowKey, true)
    try {
      const params = new URLSearchParams({ buyerIds: item.childBuyerIds.join(','), periodStart: item.periodStart, periodEnd: item.periodEnd })
      const reportRes = await fetch(`/api/billing/buyer-report?${params.toString()}`)
      const report = await reportRes.json()
      if (report?.error) { toast.error(report.error); return }

      const sendRes = await fetch('/api/billing/send-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerName: item.buyerName,
          tdBuyerId: item.tdBuyerId,
          buyerEmail: recipients.join(','),
          periodStart: item.periodStart,
          periodEnd: item.periodEnd,
          dueDate: item.dueDate,
          totalCalls: report.totalCalls,
          totalRevenue: report.totalRevenue,
          campaignBreakdown: report.campaignBreakdown,
        }),
      })
      const sendData = await sendRes.json()
      if (sendData?.error) { toast.error(sendData.error); return }

      await fetch('/api/billing/buyer-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerId: item.tdBuyerId, periodStart: item.periodStart, periodEnd: item.periodEnd,
          fullAmount: report.totalRevenue, markSent: true,
        }),
      })

      toast.success(`${formatPeriodLabel(item.periodStart)} invoice sent to ${recipients.length === 1 ? recipients[0] : `${recipients.length} recipients`}`)
      load()
    } catch {
      toast.error('Failed to send invoice')
    } finally {
      setBusy(rowKey, false)
    }
  }

  const markBuyerPaid = async (item: BuyerDueItem, rowKey: string) => {
    if (item.childBuyerIds.length === 0) {
      toast.error('No TrackDrive/Moja IDs on file to confirm the real total due — use Billing instead.')
      return
    }
    setBusy(rowKey, true)
    try {
      // fullAmount must be the GROSS total for the period (buyer-invoices nets out
      // any already-paid sub-periods itself) — item.amount is already net (owed),
      // so it must never be used here even as a fallback, or a partial payment
      // would get subtracted twice.
      const params = new URLSearchParams({ buyerIds: item.childBuyerIds.join(','), periodStart: item.periodStart, periodEnd: item.periodEnd })
      const report = await fetch(`/api/billing/buyer-report?${params.toString()}`).then((r) => r.json())
      if (report?.error) { toast.error(report.error); return }
      const fullAmount = report.totalRevenue ?? 0

      const res = await fetch('/api/billing/buyer-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerId: item.tdBuyerId, periodStart: item.periodStart, periodEnd: item.periodEnd,
          fullAmount, status: 'paid', paidMethod: 'wire', paidAt: new Date().toISOString().split('T')[0],
        }),
      })
      const data = await res.json()
      if (data?.error) { toast.error(data.error); return }
      const next = nextPeriodAfter(item.periodEnd, 30, item.netTermsDays)
      toast.success(`${item.buyerName} marked as paid for ${formatPeriodLabel(item.periodStart)}. Next: ${next.label}, due ${next.dueDate}.`)
      load()
    } catch {
      toast.error('Failed to mark as paid')
    } finally {
      setBusy(rowKey, false)
    }
  }

  // ── Vendor actions ─────────────────────────────────────────────────────────
  const sendVendorStatement = async (item: VendorDueItem, rowKey: string) => {
    setBusy(rowKey, true)
    try {
      const reportParams = new URLSearchParams({ vendorId: item.vendorId, periodStart: item.periodStart, periodEnd: item.periodEnd })
      const [report, ledger] = await Promise.all([
        fetch(`/api/billing/report?${reportParams.toString()}`).then((r) => r.json()),
        fetch(`/api/vendors/${item.vendorId}/payments?periodStart=${item.periodStart}&periodEnd=${item.periodEnd}`).then((r) => r.json()),
      ])
      if (report?.error) { toast.error(report.error); return }
      if (!report?.vendor?.email) { toast.error(`${item.vendorName} has no email on file — add one on the vendor's profile first.`); return }

      // alreadyPaid = sub-period payments already made (ledger.alreadyPaid) PLUS
      // anything already recorded against this EXACT period (a 'partial' row means
      // this period's own record exists with status 'paid' but less than the full
      // total) — matches vendor-billing-panel's totalPaid calc exactly.
      const exactPaid = ledger?.record?.status === 'paid' ? Number(ledger.record.amount) || 0 : 0
      const alreadyPaid = (Number(ledger?.alreadyPaid) || 0) + exactPaid
      const balanceDue = Math.max(0, Math.round((report.totalPayout - alreadyPaid) * 100) / 100)

      const res = await fetch('/api/billing/send-statement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendorName: report.vendor.company_name || item.vendorName,
          vendorEmail: report.vendor.email,
          periodStart: item.periodStart,
          periodEnd: item.periodEnd,
          paymentDueDate: item.dueDate,
          totalCalls: report.totalCalls,
          totalPayout: report.totalPayout,
          totalRevenue: report.totalRevenue,
          margin: report.margin,
          offerBreakdown: report.offerBreakdown,
          alreadyPaid,
          balanceDue,
          paidPeriods: (ledger?.paidPeriods ?? []).map((p: any) => ({
            periodStart: p.period_start, periodEnd: p.period_end, amount: Number(p.amount) || 0, paidAt: p.paid_at,
          })),
        }),
      })
      const data = await res.json()
      if (data?.error) { toast.error(data.error); return }
      toast.success(`${formatPeriodLabel(item.periodStart)} statement sent to ${report.vendor.email}`)
      load()
    } catch {
      toast.error('Failed to send statement')
    } finally {
      setBusy(rowKey, false)
    }
  }

  const markVendorPaid = async (item: VendorDueItem, rowKey: string) => {
    setBusy(rowKey, true)
    try {
      const reportParams = new URLSearchParams({ vendorId: item.vendorId, periodStart: item.periodStart, periodEnd: item.periodEnd })
      const report = await fetch(`/api/billing/report?${reportParams.toString()}`).then((r) => r.json())
      if (report?.error) { toast.error(report.error); return }

      const res = await fetch(`/api/vendors/${item.vendorId}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodStart: item.periodStart, periodEnd: item.periodEnd,
          fullAmount: report.totalPayout, status: 'paid', paidMethod: 'wire', paidAt: new Date().toISOString().split('T')[0],
        }),
      })
      const data = await res.json()
      if (data?.error) { toast.error(data.error); return }
      const { periodDays, netDays } = parseBillingCycleLite(item.billingCycleRaw)
      const next = nextPeriodAfter(item.periodEnd, periodDays, netDays)
      toast.success(`${item.vendorName} marked as paid for ${formatPeriodLabel(item.periodStart)}. Next: ${next.label}, due ${next.dueDate}.`)
      load()
    } catch {
      toast.error('Failed to mark as paid')
    } finally {
      setBusy(rowKey, false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="Buyer invoices due soon, and vendor payouts due soon — each respects its own billing terms (Net 30, Net 15, weekly, etc.), so nothing depends on remembering it. Expand a row to see the breakdown and act on it directly."
      />

      <Card>
        <CardContent className="p-6">
          <div className="flex items-center gap-2 mb-4">
            <Bell className="h-4 w-4 text-primary" />
            <h3 className="font-medium">Buyer Invoices Due or Overdue</h3>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[24px]"></TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>Period</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead className="w-[140px]">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">Loading...</TableCell></TableRow>
              ) : buyerDues.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">Nothing due right now — all caught up.</TableCell></TableRow>
              ) : (
                buyerDues.map((item) => {
                  const rowKey = `${item.tdBuyerId}-${item.periodStart}`
                  const hasDetail = item.campaigns.length > 0
                  const expanded = expandedBuyers.has(rowKey)
                  const busy = busyRows.has(rowKey)
                  const canSend = item.childBuyerIds.length > 0
                  return (
                    <Fragment key={rowKey}>
                      <TableRow className={cn(item.daysUntilDue < 0 && 'bg-red-50/50')}>
                        <TableCell>
                          <ExpandToggle expanded={expanded} onToggle={() => toggleBuyer(rowKey)} disabled={!hasDetail} />
                        </TableCell>
                        <TableCell className="font-medium">{item.buyerName}</TableCell>
                        <TableCell className="text-sm">{formatPeriodLabel(item.periodStart)}</TableCell>
                        <TableCell className="text-sm font-mono">{item.dueDate}</TableCell>
                        <TableCell>
                          <div className="space-y-0.5">
                            <DueBadge daysUntilDue={item.daysUntilDue} />
                            {item.status === 'no_invoice_yet' && (
                              <div className="text-xs text-muted-foreground">Invoice not created yet</div>
                            )}
                            {item.status === 'partial' && (
                              <div className="text-xs text-muted-foreground">Partially paid</div>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          {item.amount !== null ? formatMoney(item.amount) : <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell>
                          <Link href="/billing">
                            <Button variant="outline" size="sm" className="gap-1">
                              Go to Billing <ArrowRight className="h-3 w-3" />
                            </Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                      {expanded && hasDetail && (
                        <TableRow className="bg-muted/30">
                          <TableCell colSpan={7} className="py-3">
                            <div className="text-xs text-muted-foreground mb-2">
                              {totalCalls(item.campaigns)} call{totalCalls(item.campaigns) === 1 ? '' : 's'} across {item.campaigns.length} campaign{item.campaigns.length === 1 ? '' : 's'} this period · due {item.dueDate} ({item.daysUntilDue < 0 ? `${Math.abs(item.daysUntilDue)}d overdue` : `in ${item.daysUntilDue}d`})
                            </div>
                            <table className="w-full text-xs mb-3">
                              <thead>
                                <tr className="text-muted-foreground text-left">
                                  <th className="py-1 pr-4 font-medium">Campaign</th>
                                  <th className="py-1 pr-4 font-medium text-right">Calls</th>
                                  <th className="py-1 pr-4 font-medium text-right">Revenue</th>
                                  <th className="py-1 font-medium text-right">Payout</th>
                                </tr>
                              </thead>
                              <tbody>
                                {item.campaigns.map((c) => (
                                  <tr key={c.campaign} className="border-t border-border/50">
                                    <td className="py-1 pr-4">{c.campaign}</td>
                                    <td className="py-1 pr-4 text-right font-mono">{c.calls}</td>
                                    <td className="py-1 pr-4 text-right font-mono">{formatMoney(c.revenue)}</td>
                                    <td className="py-1 text-right font-mono">{formatMoney(c.payout)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t">
                              <Input
                                placeholder="buyer email..."
                                value={buyerEmailDrafts[rowKey] ?? item.buyerEmail ?? ''}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBuyerEmailDrafts((prev) => ({ ...prev, [rowKey]: e.target.value }))}
                                className="h-8 text-xs max-w-[220px]"
                                disabled={busy}
                              />
                              <Button size="sm" className="h-8 gap-1.5" disabled={busy || !canSend} onClick={() => sendBuyerInvoice(item, rowKey)}>
                                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Send Invoice
                              </Button>
                              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy || !canSend} onClick={() => markBuyerPaid(item, rowKey)}>
                                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Mark Paid
                              </Button>
                              {!canSend && <span className="text-xs text-muted-foreground">No TrackDrive/Moja IDs on file to confirm the total — use Billing instead.</span>}
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  )
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              <h3 className="font-medium">Vendor Payouts Due or Overdue</h3>
            </div>
            {vendorDues.length > 0 && (
              <Badge variant="outline" className="font-mono">{formatMoney(totalOwedToVendors)} total</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mb-4">
            Each vendor's own billing terms apply (e.g. Monthly Net 30 means due ~60 days after the period starts) — not one blanket date for everyone. Vendors with no signed IO on file use the default (Monthly, Net 30).
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[24px]"></TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Campaign</TableHead>
                <TableHead>Terms</TableHead>
                <TableHead>Period</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead className="w-[140px]">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">Loading...</TableCell></TableRow>
              ) : vendorDues.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">Nothing due right now — all caught up.</TableCell></TableRow>
              ) : (
                vendorDues.map((item) => {
                  const rowKey = `${item.tdSourceId || item.vendorId}-${item.campaignName}-${item.periodStart}`
                  const hasDetail = item.offerBreakdown.length > 0
                  const expanded = expandedVendors.has(rowKey)
                  const busy = busyRows.has(rowKey)
                  return (
                    <Fragment key={rowKey}>
                      <TableRow className={cn(item.daysUntilDue < 0 && 'bg-red-50/50')}>
                        <TableCell>
                          <ExpandToggle expanded={expanded} onToggle={() => toggleVendor(rowKey)} disabled={!hasDetail} />
                        </TableCell>
                        <TableCell className="font-medium">{item.vendorName}</TableCell>
                        <TableCell className="text-sm">{item.campaignName}</TableCell>
                        <TableCell className="text-sm">
                          {item.billingCycleRaw ? formatBillingCycle(item.billingCycleRaw) : <span className="text-muted-foreground">Net 30 (default)</span>}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{item.periodStart} – {item.periodEnd}</TableCell>
                        <TableCell className="text-sm font-mono">{item.dueDate}</TableCell>
                        <TableCell><DueBadge daysUntilDue={item.daysUntilDue} /></TableCell>
                        <TableCell className="font-mono text-sm">{formatMoney(item.amount)}</TableCell>
                        <TableCell>
                          <Link href="/billing">
                            <Button variant="outline" size="sm" className="gap-1">
                              Go to Billing <ArrowRight className="h-3 w-3" />
                            </Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                      {expanded && hasDetail && (
                        <TableRow className="bg-muted/30">
                          <TableCell colSpan={9} className="py-3">
                            <div className="text-xs text-muted-foreground mb-2">
                              {totalCalls(item.offerBreakdown)} call{totalCalls(item.offerBreakdown) === 1 ? '' : 's'} across {item.offerBreakdown.length} offer{item.offerBreakdown.length === 1 ? '' : 's'} this period · due {item.dueDate} ({item.daysUntilDue < 0 ? `${Math.abs(item.daysUntilDue)}d overdue` : `in ${item.daysUntilDue}d`})
                            </div>
                            <table className="w-full text-xs mb-3">
                              <thead>
                                <tr className="text-muted-foreground text-left">
                                  <th className="py-1 pr-4 font-medium">Offer / Campaign</th>
                                  <th className="py-1 pr-4 font-medium text-right">Calls</th>
                                  <th className="py-1 pr-4 font-medium text-right">Revenue</th>
                                  <th className="py-1 font-medium text-right">Payout</th>
                                </tr>
                              </thead>
                              <tbody>
                                {item.offerBreakdown.map((o) => (
                                  <tr key={o.offer} className="border-t border-border/50">
                                    <td className="py-1 pr-4">{o.offer}</td>
                                    <td className="py-1 pr-4 text-right font-mono">{o.calls}</td>
                                    <td className="py-1 pr-4 text-right font-mono">{formatMoney(o.revenue)}</td>
                                    <td className="py-1 text-right font-mono">{formatMoney(o.payout)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t">
                              <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={() => sendVendorStatement(item, rowKey)}>
                                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Send Statement
                              </Button>
                              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy} onClick={() => markVendorPaid(item, rowKey)}>
                                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Mark Paid
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  )
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
