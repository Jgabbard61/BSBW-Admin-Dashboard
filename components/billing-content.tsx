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
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import {
  AllVendorRow,
  AllVendorsReport,
  formatMoney,
  formatDate,
  getBillingPeriods,
} from '@/lib/billing-utils'
import { VendorBillingPanel } from './vendor-billing-panel'
import { RevenueBarChart } from './charts/revenue-bar-chart'

export function BillingContent() {
  const [periodStart, setPeriodStart] = useState(() => getBillingPeriods()[0].start)
  const [periodEnd, setPeriodEnd] = useState(() => getBillingPeriods()[0].end)
  const [allReport, setAllReport] = useState<AllVendorsReport | null>(null)
  const [loadingAll, setLoadingAll] = useState(false)
  const [expandedVendors, setExpandedVendors] = useState<Set<string>>(new Set())
  const [detailVendorId, setDetailVendorId] = useState<string | null>(null)
  const [sortKey, setSortKey] = useState<'payout' | 'revenue' | 'margin' | 'calls' | 'owed' | 'name'>('payout')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'owing'>('active')

  // Load the all-vendors overview for the selected date range
  const generateAllReport = useCallback(() => {
    if (!periodStart || !periodEnd) return
    setLoadingAll(true)
    setAllReport(null)
    setExpandedVendors(new Set())
    setDetailVendorId(null)
    const params = new URLSearchParams({ periodStart, periodEnd })
    fetch(`/api/billing/all-vendors-report?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) toast.error(data.error)
        else setAllReport(data)
        setLoadingAll(false)
      })
      .catch(() => {
        toast.error('Failed to load vendor billing overview')
        setLoadingAll(false)
      })
  }, [periodStart, periodEnd])

  const toggleVendorExpand = (tdId: string) => {
    setExpandedVendors((prev) => {
      const next = new Set(prev)
      if (next.has(tdId)) {
        next.delete(tdId)
        if (detailVendorId === tdId) setDetailVendorId(null)
      } else {
        next.add(tdId)
      }
      return next
    })
  }

  const toggleDetail = (tdId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setDetailVendorId((prev) => (prev === tdId ? null : tdId))
  }

  const applyQuickRange = (start: string, end: string) => {
    setPeriodStart(start)
    setPeriodEnd(end)
  }

  const periodLabel = periodStart && periodEnd ? `${formatDate(periodStart)} – ${formatDate(periodEnd)}` : ''

  // Derived: filtered + sorted vendor rows
  const vendorRows = (allReport?.vendors || [])
    .filter((v) => {
      if (statusFilter === 'active') return v.totalPayout > 0
      if (statusFilter === 'owing') return v.owed > 0.005
      return true
    })
    .slice()
    .sort((a, b) => {
      switch (sortKey) {
        case 'revenue': return b.totalRevenue - a.totalRevenue
        case 'margin': return b.margin - a.margin
        case 'calls': return b.totalCalls - a.totalCalls
        case 'owed': return b.owed - a.owed
        case 'name': return a.company_name.localeCompare(b.company_name)
        default: return b.totalPayout - a.totalPayout
      }
    })

  const statusMeta = (status: AllVendorRow['status']): { label: string; cls: string } => {
    switch (status) {
      case 'paid': return { label: 'Paid', cls: 'bg-emerald-500 text-white hover:bg-emerald-500' }
      case 'partial': return { label: 'Partial', cls: 'bg-blue-500 text-white hover:bg-blue-500' }
      case 'unpaid': return { label: 'Unpaid', cls: 'bg-amber-500 text-white hover:bg-amber-500' }
      default: return { label: 'No payout', cls: 'bg-muted text-muted-foreground hover:bg-muted' }
    }
  }

  return (
    <div className="space-y-6">
      {/* Controls: date range → view all vendors */}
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
                <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading vendors…</>
              ) : (
                <><Users className="h-4 w-4 mr-2" /> View All Vendors</>
              )}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-3">
            Pick a billing period and see every vendor's payout, revenue and margin in one view. Click any vendor to expand their offers, payment status and statement.
          </p>
        </CardContent>
      </Card>

      {/* All-Vendors Summary */}
      {allReport && (
        <Card id="all-vendors-anchor">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Users className="h-5 w-5 text-primary" /> All Vendors
                  <span className="text-sm font-normal text-muted-foreground">{periodLabel}</span>
                </CardTitle>
                <p className="text-sm text-muted-foreground mt-1">
                  {allReport.activeVendorCount} vendor{allReport.activeVendorCount !== 1 ? 's' : ''} with payouts · {allReport.vendorCount} total in system
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex rounded-lg border p-0.5 text-xs">
                  {([['active', 'With payouts'], ['owing', 'Still owed'], ['all', 'All']] as const).map(([k, label]) => (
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
                  <option value="payout">Sort: Payout</option>
                  <option value="revenue">Sort: Revenue</option>
                  <option value="margin">Sort: Margin</option>
                  <option value="calls">Sort: Calls</option>
                  <option value="owed">Sort: Owed</option>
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
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Payout</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-blue-600">${formatMoney(allReport.totals.totalPayout)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Margin</p>
                <p className={cn('text-lg font-semibold font-mono tabular-nums', allReport.totals.margin >= 0 ? 'text-emerald-600' : 'text-red-600')}>${formatMoney(allReport.totals.margin)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Paid</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-emerald-600">${formatMoney(allReport.totals.paid)}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Owed</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-red-600">${formatMoney(allReport.totals.owed)}</p>
              </div>
            </div>

            {vendorRows.length > 0 && (
              <div className="mb-4">
                <RevenueBarChart
                  title="Payout by Vendor"
                  rows={vendorRows.map((v) => ({
                    id: v.td_source_id, name: v.company_name, revenue: v.totalRevenue, payout: v.totalPayout, conversions: v.totalCalls,
                  }))}
                />
              </div>
            )}

            {vendorRows.length === 0 ? (
              <div className="text-center py-10 rounded-lg border border-dashed">
                <Users className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">No vendors match this filter for the selected period.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[820px]">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground border-b">
                      <th className="pb-2 pl-2 font-medium">Vendor</th>
                      <th className="pb-2 font-medium text-right">Calls</th>
                      <th className="pb-2 font-medium text-right">Revenue</th>
                      <th className="pb-2 font-medium text-right">Payout</th>
                      <th className="pb-2 font-medium text-right">Margin</th>
                      <th className="pb-2 font-medium text-right">Paid</th>
                      <th className="pb-2 font-medium text-right">Owed</th>
                      <th className="pb-2 pr-2 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vendorRows.map((v) => {
                      const rk = v.rowKey || v.td_source_id
                      const open = expandedVendors.has(rk)
                      const sm = statusMeta(v.status)
                      const detailOpen = detailVendorId === rk
                      return (
                        <Fragment key={rk}>
                          <tr
                            className={cn('border-b hover:bg-muted/40 transition-colors cursor-pointer', open && 'bg-muted/30')}
                            onClick={() => toggleVendorExpand(rk)}
                          >
                            <td className="py-2.5 pl-2">
                              <div className="flex items-center gap-2">
                                {open ? <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" /> : <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />}
                                <div className="min-w-0">
                                  <div className="font-medium truncate flex items-center gap-1.5">
                                    {v.company_name}
                                    {!v.hasLocalProfile && (
                                      <span className="text-[10px] rounded bg-muted px-1 py-0.5 text-muted-foreground" title="No saved profile — add one to store payment methods & record payments">No profile</span>
                                    )}
                                  </div>
                                  {v.contact_name && <div className="text-xs text-muted-foreground truncate">{v.contact_name}</div>}
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 text-right font-mono tabular-nums">{v.totalCalls}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(v.totalRevenue)}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-blue-600">${formatMoney(v.totalPayout)}</td>
                            <td className={cn('py-2.5 text-right font-mono tabular-nums', v.margin >= 0 ? 'text-emerald-600' : 'text-red-600')}>${formatMoney(v.margin)}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">{v.paid > 0 ? `$${formatMoney(v.paid)}` : '—'}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-red-600">{v.owed > 0.005 ? `$${formatMoney(v.owed)}` : '—'}</td>
                            <td className="py-2.5 pr-2 text-right"><Badge className={sm.cls}>{sm.label}</Badge></td>
                          </tr>
                          {open && (
                            <tr className="bg-muted/20">
                              <td colSpan={8} className="px-3 pb-4 pt-1">
                                {/* Quick offer summary from the aggregate data */}
                                <div className="rounded-lg border bg-background p-3">
                                  <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
                                    <p className="text-sm font-medium flex items-center gap-1.5"><FileText className="h-4 w-4 text-primary" /> Payouts by offer</p>
                                    <Button
                                      size="sm"
                                      variant={detailOpen ? 'outline' : 'default'}
                                      onClick={(e) => toggleDetail(rk, e)}
                                    >
                                      {detailOpen ? (
                                        <><X className="h-4 w-4 mr-1.5" /> Close details</>
                                      ) : (
                                        <><Receipt className="h-4 w-4 mr-1.5" /> Full details & statement</>
                                      )}
                                    </Button>
                                  </div>
                                  {v.offerBreakdown.length === 0 ? (
                                    <p className="text-sm text-muted-foreground py-2">No converted calls in this period.</p>
                                  ) : (
                                    <table className="w-full text-sm">
                                      <thead>
                                        <tr className="text-left text-xs text-muted-foreground border-b">
                                          <th className="pb-1.5 font-medium">Offer</th>
                                          <th className="pb-1.5 font-medium text-right">Calls</th>
                                          <th className="pb-1.5 font-medium text-right">Revenue</th>
                                          <th className="pb-1.5 font-medium text-right">Payout</th>
                                          <th className="pb-1.5 font-medium text-right">Margin</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {v.offerBreakdown.map((o) => (
                                          <tr key={`${o.offer}-${o.offerId}`} className="border-b border-dashed last:border-0">
                                            <td className="py-1.5">{o.offer}</td>
                                            <td className="py-1.5 text-right font-mono tabular-nums">{o.calls}</td>
                                            <td className="py-1.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(o.revenue)}</td>
                                            <td className="py-1.5 text-right font-mono tabular-nums text-blue-600">${formatMoney(o.payout)}</td>
                                            <td className={cn('py-1.5 text-right font-mono tabular-nums', o.margin >= 0 ? 'text-emerald-600' : 'text-red-600')}>${formatMoney(o.margin)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  )}
                                  <div className="flex items-center gap-4 flex-wrap mt-3 pt-3 border-t text-sm">
                                    <span className="text-muted-foreground">Payout: <span className="font-mono tabular-nums text-blue-600 font-medium">${formatMoney(v.totalPayout)}</span></span>
                                    <span className="text-muted-foreground">Paid: <span className="font-mono tabular-nums text-emerald-600 font-medium">${formatMoney(v.paid)}</span></span>
                                    <span className="text-muted-foreground">Owed: <span className="font-mono tabular-nums text-red-600 font-medium">${formatMoney(v.owed)}</span></span>
                                    {!v.hasLocalProfile && v.totalPayout > 0 && (
                                      <span className="text-xs text-amber-600">Open full details to add a vendor profile so you can record payments & store payout methods.</span>
                                    )}
                                  </div>
                                </div>

                                {/* Inline vendor detail panel */}
                                {detailOpen && (
                                  <VendorBillingPanel
                                    vendorId={v.vendorId}
                                    tdSourceId={v.td_source_id}
                                    companyName={v.company_name}
                                    contactName={v.contact_name}
                                    email={v.email}
                                    tdSourceName={v.td_source_name}
                                    hasLocalProfile={v.hasLocalProfile}
                                    periodStart={periodStart}
                                    periodEnd={periodEnd}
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
                      <td className="py-2.5 pl-2">Total ({vendorRows.length})</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{vendorRows.reduce((s, v) => s + v.totalCalls, 0)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(vendorRows.reduce((s, v) => s + v.totalRevenue, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-blue-600">${formatMoney(vendorRows.reduce((s, v) => s + v.totalPayout, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">${formatMoney(vendorRows.reduce((s, v) => s + v.margin, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600">${formatMoney(vendorRows.reduce((s, v) => s + v.paid, 0))}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-red-600">${formatMoney(vendorRows.reduce((s, v) => s + v.owed, 0))}</td>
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
            <h3 className="text-lg font-semibold text-muted-foreground">See all your vendors at a glance</h3>
            <p className="text-sm text-muted-foreground mt-2 max-w-md mx-auto">
              Pick a date range above and click <strong>View All Vendors</strong> to see every vendor as a line item
              with revenue, payout, margin, and payment status. Expand any vendor for their payouts by offer,
              or open the full detail to manage payments and email a billing statement.
            </p>
            <div className="mt-6 text-xs text-muted-foreground">
              <p><strong>Payment Terms:</strong> Monthly, Net 30</p>
              <p className="mt-1">Billed per calendar month &nbsp;·&nbsp; payable 30 days after the month ends</p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
