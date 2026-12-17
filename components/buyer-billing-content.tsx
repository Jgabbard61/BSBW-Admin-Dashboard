'use client'

import { useState, useCallback, Fragment } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DollarSign,
  FileText,
  ChevronDown,
  ChevronRight,
  Calendar,
  Loader2,
  Users,
  Receipt,
  Send,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import {
  AllBuyerRow,
  AllBuyersReport,
  formatMoney,
  formatDate,
  getBillingPeriods,
} from '@/lib/billing-utils'
import { BuyerInvoicePanel } from './buyer-invoice-panel'
import { RevenueBarChart } from './charts/revenue-bar-chart'

export function BuyerBillingContent() {
  const [periodStart, setPeriodStart] = useState(() => getBillingPeriods()[0].start)
  const [periodEnd, setPeriodEnd] = useState(() => getBillingPeriods()[0].end)
  const [allReport, setAllReport] = useState<AllBuyersReport | null>(null)
  const [loadingAll, setLoadingAll] = useState(false)
  const [expandedBuyers, setExpandedBuyers] = useState<Set<string>>(new Set())
  const [detailBuyerId, setDetailBuyerId] = useState<string | null>(null)
  const [sortKey, setSortKey] = useState<'revenue' | 'margin' | 'calls' | 'owed' | 'cost' | 'name'>('revenue')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'owing'>('active')

  // Load the all-buyers overview for the selected date range
  const generateAllReport = useCallback(() => {
    if (!periodStart || !periodEnd) return
    setLoadingAll(true)
    setAllReport(null)
    setExpandedBuyers(new Set())
    setDetailBuyerId(null)
    const params = new URLSearchParams({ periodStart, periodEnd })
    fetch(`/api/billing/all-buyers-report?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) toast.error(data.error)
        else setAllReport(data)
        setLoadingAll(false)
      })
      .catch(() => {
        toast.error('Failed to load buyer billing overview')
        setLoadingAll(false)
      })
  }, [periodStart, periodEnd])

  const toggleBuyerExpand = (id: string) => {
    setExpandedBuyers((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
        if (detailBuyerId === id) setDetailBuyerId(null)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const toggleDetail = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setDetailBuyerId((prev) => (prev === id ? null : id))
  }

  const applyQuickRange = (start: string, end: string) => {
    setPeriodStart(start)
    setPeriodEnd(end)
  }

  const periodLabel = periodStart && periodEnd ? `${formatDate(periodStart)} – ${formatDate(periodEnd)}` : ''

  // Derived: filtered + sorted buyer rows
  const buyerRows = (allReport?.buyers || [])
    .filter((b) => {
      if (statusFilter === 'active') return b.totalRevenue > 0
      if (statusFilter === 'owing') return b.owed > 0.005
      return true
    })
    .slice()
    .sort((a, b) => {
      switch (sortKey) {
        case 'margin': return b.margin - a.margin
        case 'calls': return b.totalCalls - a.totalCalls
        case 'owed': return b.owed - a.owed
        case 'cost': return b.totalPayout - a.totalPayout
        case 'name': return a.buyer_name.localeCompare(b.buyer_name)
        default: return b.totalRevenue - a.totalRevenue
      }
    })

  const statusMeta = (status: AllBuyerRow['status']): { label: string; cls: string } => {
    switch (status) {
      case 'paid': return { label: 'Paid', cls: 'bg-emerald-500 text-white hover:bg-emerald-500' }
      case 'partial': return { label: 'Partial', cls: 'bg-blue-500 text-white hover:bg-blue-500' }
      case 'unpaid': return { label: 'Unpaid', cls: 'bg-amber-500 text-white hover:bg-amber-500' }
      default: return { label: 'No calls', cls: 'bg-muted text-muted-foreground hover:bg-muted' }
    }
  }

  return (
    <div className="space-y-6">
      {/* Controls: date range → view all buyers */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-col lg:flex-row gap-4 lg:items-end">
            <div className="flex-1 min-w-[240px]">
              <label className="text-sm font-medium text-muted-foreground mb-2 block">Billing Period</label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Calendar className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input
                    type="date"
                    aria-label="Start date"
                    value={periodStart}
                    max={periodEnd || undefined}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    className="w-full h-10 rounded-lg border bg-background pl-8 pr-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
                <span className="text-muted-foreground text-sm">to</span>
                <div className="relative flex-1">
                  <Calendar className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input
                    type="date"
                    aria-label="End date"
                    value={periodEnd}
                    min={periodStart || undefined}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    className="w-full h-10 rounded-lg border bg-background pl-8 pr-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {getBillingPeriods().slice(0, 4).map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => applyQuickRange(p.start, p.end)}
                    className={cn(
                      'text-xs px-2 py-1 rounded-md border transition-colors hover:bg-muted/50',
                      periodStart === p.start && periodEnd === p.end
                        ? 'bg-primary/10 text-primary border-primary/30 font-medium'
                        : 'text-muted-foreground'
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <Button onClick={generateAllReport} disabled={!periodStart || !periodEnd || loadingAll} className="h-10">
              {loadingAll ? (
                <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading buyers…</>
              ) : (
                <><Users className="h-4 w-4 mr-2" /> View All Buyers</>
              )}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-3">
            Pick a billing period and see every buyer's revenue, cost and margin in one view. Buyers are grouped by company (e.g. all CHM campaigns roll up under CHM). Click any buyer to expand their campaigns, invoice status and to email one invoice covering all billable calls.
          </p>
        </CardContent>
      </Card>

      {/* All-Buyers Summary */}
      {allReport && (
        <Card id="all-buyers-anchor">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Users className="h-5 w-5 text-primary" /> All Buyers
                  <span className="text-sm font-normal text-muted-foreground">{periodLabel}</span>
                </CardTitle>
                <p className="text-sm text-muted-foreground mt-1">
                  {allReport.activeBuyerCount} buyer{allReport.activeBuyerCount !== 1 ? 's' : ''} with billable calls · {allReport.buyerCount} shown
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex rounded-lg border p-0.5 text-xs">
                  {([['active', 'With calls'], ['owing', 'Still owed'], ['all', 'All']] as const).map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setStatusFilter(k)}
                      className={cn(
                        'px-2.5 py-1 rounded-md transition-colors',
                        statusFilter === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted/50'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <select
                  value={sortKey}
                  onChange={(e) => setSortKey(e.target.value as any)}
                  className="h-8 rounded-lg border bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-violet-500"
                >
                  <option value="revenue">Sort: Revenue</option>
                  <option value="margin">Sort: Margin</option>
                  <option value="calls">Sort: Calls</option>
                  <option value="owed">Sort: Owed</option>
                  <option value="cost">Sort: Cost</option>
                  <option value="name">Sort: Name</option>
                </select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {/* Totals strip */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Revenue</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-emerald-600">${formatMoney(allReport.totals.totalRevenue)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Cost</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-blue-600">${formatMoney(allReport.totals.totalPayout)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Margin</p>
                <p className={cn('text-lg font-semibold font-mono tabular-nums', allReport.totals.margin >= 0 ? 'text-emerald-600' : 'text-red-600')}>${formatMoney(allReport.totals.margin)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Collected</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-emerald-600">${formatMoney(allReport.totals.paid)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Owed</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-red-600">${formatMoney(allReport.totals.owed)}</p>
              </div>
            </div>

            {buyerRows.length > 0 && (
              <div className="mb-4">
                <RevenueBarChart
                  title="Revenue by Buyer"
                  rows={buyerRows.map((b) => ({
                    id: b.td_buyer_id, name: b.buyer_name, revenue: b.totalRevenue, payout: b.totalPayout, conversions: b.totalCalls,
                  }))}
                />
              </div>
            )}

            {buyerRows.length === 0 ? (
              <div className="text-center py-10 rounded-lg border border-dashed">
                <Users className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">No buyers match this filter for the selected period.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[820px]">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground border-b">
                      <th className="pb-2 pl-2 font-medium">Buyer</th>
                      <th className="pb-2 font-medium text-right">Calls</th>
                      <th className="pb-2 font-medium text-right">Revenue</th>
                      <th className="pb-2 font-medium text-right">Cost</th>
                      <th className="pb-2 font-medium text-right">Margin</th>
                      <th className="pb-2 font-medium text-right">Collected</th>
                      <th className="pb-2 font-medium text-right">Owed</th>
                      <th className="pb-2 pr-2 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buyerRows.map((b) => {
                      const open = expandedBuyers.has(b.td_buyer_id)
                      const sm = statusMeta(b.status)
                      const detailOpen = detailBuyerId === b.td_buyer_id
                      return (
                        <Fragment key={b.td_buyer_id}>
                          <tr
                            className={cn('border-b hover:bg-muted/40 transition-colors cursor-pointer', open && 'bg-muted/30')}
                            onClick={() => toggleBuyerExpand(b.td_buyer_id)}
                          >
                            <td className="py-2.5 pl-2">
                              <div className="flex items-center gap-2">
                                {open ? <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" /> : <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />}
                                <div className="min-w-0">
                                  <div className="font-medium truncate flex items-center gap-1.5">
                                    {b.buyer_name}
                                    {b.invoiceSent && (
                                      <span title="Invoice sent for this period" className="inline-flex items-center gap-0.5 text-[10px] rounded bg-emerald-50 text-emerald-600 border border-emerald-200 px-1 py-0.5">
                                        <Send className="h-2.5 w-2.5" /> Sent
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums">{b.totalCalls}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(b.totalRevenue)}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-blue-600">${formatMoney(b.totalPayout)}</td>
                            <td className={cn('py-2.5 text-right font-mono tabular-nums', b.margin >= 0 ? 'text-emerald-600' : 'text-red-600')}>${formatMoney(b.margin)}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">{b.paid > 0 ? `$${formatMoney(b.paid)}` : '—'}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-red-600">{b.owed > 0.005 ? `$${formatMoney(b.owed)}` : '—'}</td>
                            <td className="py-2.5 pr-2 text-right"><Badge className={sm.cls}>{sm.label}</Badge></td>
                          </tr>
                          {open && (
                            <tr className="bg-muted/20">
                              <td colSpan={8} className="px-3 pb-4 pt-1">
                                {/* Quick offer summary from the aggregate data */}
                                <div className="rounded-lg border bg-background p-3">
                                  <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
                                    <p className="text-sm font-medium flex items-center gap-1.5"><FileText className="h-4 w-4 text-primary" /> Revenue by campaign</p>
                                    <Button
                                      size="sm"
                                      variant={detailOpen ? 'outline' : 'default'}
                                      onClick={(e) => toggleDetail(b.td_buyer_id, e)}
                                    >
                                      {detailOpen ? (
                                        <><X className="h-4 w-4 mr-1.5" /> Close details</>
                                      ) : (
                                        <><Receipt className="h-4 w-4 mr-1.5" /> Full invoice & email</>
                                      )}
                                    </Button>
                                  </div>
                                  {b.campaigns.length === 0 ? (
                                    <p className="text-sm text-muted-foreground py-2">No billable calls in this period.</p>
                                  ) : (
                                    <table className="w-full text-sm">
                                      <thead>
                                        <tr className="text-left text-xs text-muted-foreground border-b">
                                          <th className="pb-1.5 font-medium">Campaign</th>
                                          <th className="pb-1.5 font-medium text-right">Calls</th>
                                          <th className="pb-1.5 font-medium text-right">Revenue</th>
                                          <th className="pb-1.5 font-medium text-right">Cost</th>
                                          <th className="pb-1.5 font-medium text-right">Margin</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {b.campaigns.map((c) => (
                                          <tr key={c.td_buyer_id} className="border-b border-dashed last:border-0">
                                            <td className="py-1.5">{c.campaign}</td>
                                            <td className="py-1.5 text-right font-mono tabular-nums">{c.calls}</td>
                                            <td className="py-1.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(c.revenue)}</td>
                                            <td className="py-1.5 text-right font-mono tabular-nums text-blue-600">${formatMoney(c.payout)}</td>
                                            <td className={cn('py-1.5 text-right font-mono tabular-nums', c.margin >= 0 ? 'text-emerald-600' : 'text-red-600')}>${formatMoney(c.margin)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  )}
                                  <div className="flex items-center gap-4 flex-wrap mt-3 pt-3 border-t text-sm">
                                    <span className="text-muted-foreground">Revenue: <span className="font-mono tabular-nums text-emerald-600 font-medium">${formatMoney(b.totalRevenue)}</span></span>
                                    <span className="text-muted-foreground">Collected: <span className="font-mono tabular-nums text-emerald-600 font-medium">${formatMoney(b.paid)}</span></span>
                                    <span className="text-muted-foreground">Owed: <span className="font-mono tabular-nums text-red-600 font-medium">${formatMoney(b.owed)}</span></span>
                                  </div>
                                </div>

                                {/* Inline buyer invoice panel */}
                                {detailOpen && (
                                  <BuyerInvoicePanel
                                    tdBuyerId={b.parentKey}
                                    childBuyerIds={b.childBuyerIds}
                                    buyerName={b.buyer_name}
                                    periodStart={periodStart}
                                    periodEnd={periodEnd}
                                    paymentDueDate={allReport.paymentDueDate}
                                    onDataChange={generateAllReport}
                                  />
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 font-semibold">
                      <td className="py-2.5 pl-2">Total ({buyerRows.length})</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{buyerRows.reduce((s, b) => s + b.totalCalls, 0)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(buyerRows.reduce((s, b) => s + b.totalRevenue, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-blue-600">${formatMoney(buyerRows.reduce((s, b) => s + b.totalPayout, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">${formatMoney(buyerRows.reduce((s, b) => s + b.margin, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(buyerRows.reduce((s, b) => s + b.paid, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-red-600">${formatMoney(buyerRows.reduce((s, b) => s + b.owed, 0))}</td>
                      <td className="py-2.5 pr-2"></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Empty state */}
      {!allReport && !loadingAll && (
        <Card>
          <CardContent className="pt-12 pb-12 text-center">
            <DollarSign className="h-12 w-12 text-muted-foreground/30 mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-muted-foreground">See all your buyers at a glance</h3>
            <p className="text-sm text-muted-foreground mt-2 max-w-md mx-auto">
              Pick a date range above and click <strong>View All Buyers</strong> to see every buyer as a line item
              with revenue, cost, margin, and invoice status. Buyers are grouped by company, so all of a
              buyer's campaigns roll up together. Expand any buyer for their revenue by campaign, or open the
              full detail to email one invoice covering all billable calls and record payment.
            </p>
            <div className="mt-6 text-xs text-muted-foreground">
              <p><strong>Payment Terms:</strong> Monthly, Net 30</p>
              <p className="mt-1">Billed per calendar month &nbsp;·&nbsp; invoice due 30 days after the month ends</p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
