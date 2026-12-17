'use client'

import { useEffect, useState, useCallback } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { History, CheckCircle2, AlertTriangle, Search, Clock } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { formatMoney } from '@/lib/billing-utils'
import { TrendLineChart } from './charts/trend-line-chart'

interface VendorOpt { vendorId: string; vendorName: string }
interface BuyerOpt { tdBuyerId: string; buyerName: string }

interface VendorPeriod {
  periodStart: string
  periodEnd: string
  dueDate: string
  current?: boolean
  calls?: number
  totalPayout: number | null
  status: string
  paidAmount: number | null
  paidAt: string | null
  paidMethod: string | null
}

interface BuyerPeriod {
  periodStart: string
  periodEnd: string
  dueDate: string
  current?: boolean
  calls?: number
  totalRevenue: number | null
  status: string
  invoiceAmount: number | null
  sentAt: string | null
  paidAt: string | null
  paidMethod: string | null
}

function formatPeriodLabel(start: string): string {
  const d = new Date(start + 'T00:00:00Z')
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function StatusBadge({ status, hasActivity }: { status: string; hasActivity: boolean }) {
  if (status === 'paid') {
    return <span className="flex items-center gap-1 text-emerald-700 text-xs font-medium"><CheckCircle2 className="h-3.5 w-3.5" /> Paid</span>
  }
  if (!hasActivity) return <span className="text-xs text-muted-foreground">No activity</span>
  if (status === 'in_progress') {
    return <span className="flex items-center gap-1 text-sky-700 text-xs font-medium"><Clock className="h-3.5 w-3.5" /> In progress</span>
  }
  const label = status === 'none' ? 'Unpaid' : status === 'partial' ? 'Partially paid' : status[0].toUpperCase() + status.slice(1)
  return <span className="flex items-center gap-1 text-amber-600 text-xs font-medium"><AlertTriangle className="h-3.5 w-3.5" /> {label}</span>
}

export function BillingHistoryContent() {
  const [mode, setMode] = useState<'vendor' | 'buyer'>('vendor')
  const [vendors, setVendors] = useState<VendorOpt[]>([])
  const [buyers, setBuyers] = useState<BuyerOpt[]>([])
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [vendorPeriods, setVendorPeriods] = useState<VendorPeriod[] | null>(null)
  const [buyerPeriods, setBuyerPeriods] = useState<BuyerPeriod[] | null>(null)
  const [selectedName, setSelectedName] = useState('')
  const [listLoading, setListLoading] = useState(true)
  const [historyLoading, setHistoryLoading] = useState(false)

  useEffect(() => {
    setListLoading(true)
    Promise.all([
      fetch('/api/billing/vendor-terms').then((r) => r.json()).catch(() => ({})),
      fetch('/api/billing/buyer-terms?includeCurrent=1').then((r) => r.json()).catch(() => ({})),
    ]).then(([vendorRes, buyerRes]) => {
      setVendors((vendorRes?.vendors ?? []).map((v: any) => ({ vendorId: v.vendorId, vendorName: v.vendorName })))
      setBuyers((buyerRes?.buyers ?? []).map((b: any) => ({ tdBuyerId: b.tdBuyerId, buyerName: b.buyerName })))
      setListLoading(false)
    })
  }, [])

  const selectVendor = useCallback(async (v: VendorOpt) => {
    setSelectedId(v.vendorId); setSelectedName(v.vendorName); setVendorPeriods(null); setHistoryLoading(true)
    try {
      const res = await fetch(`/api/billing/vendor-history?vendorId=${encodeURIComponent(v.vendorId)}`)
      const data = await res.json()
      if (data?.error) { toast.error(data.error); setHistoryLoading(false); return }
      setVendorPeriods(data.periods ?? [])
    } catch {
      toast.error('Failed to load vendor history')
    }
    setHistoryLoading(false)
  }, [])

  const selectBuyer = useCallback(async (b: BuyerOpt) => {
    setSelectedId(b.tdBuyerId); setSelectedName(b.buyerName); setBuyerPeriods(null); setHistoryLoading(true)
    try {
      const res = await fetch(`/api/billing/buyer-history?tdBuyerId=${encodeURIComponent(b.tdBuyerId)}`)
      const data = await res.json()
      if (data?.error) { toast.error(data.error); setHistoryLoading(false); return }
      setBuyerPeriods(data.periods ?? [])
    } catch {
      toast.error('Failed to load buyer history')
    }
    setHistoryLoading(false)
  }, [])

  const switchMode = (m: 'vendor' | 'buyer') => {
    setMode(m); setSelectedId(null); setSelectedName(''); setVendorPeriods(null); setBuyerPeriods(null); setSearch('')
  }

  const filteredVendors = vendors.filter((v) => v.vendorName.toLowerCase().includes(search.toLowerCase()))
  const filteredBuyers = buyers.filter((b) => b.buyerName.toLowerCase().includes(search.toLowerCase()))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing History"
        description="Each vendor's payouts and each buyer's revenue, period by period from live Moja call data (plus older TrackDrive calls) — the current period to date plus the last 12, with paid/invoice status."
      />

      <div className="flex gap-2">
        <button
          onClick={() => switchMode('vendor')}
          className={cn('px-4 py-2 rounded-lg text-sm font-medium border', mode === 'vendor' ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground')}
        >
          Vendors
        </button>
        <button
          onClick={() => switchMode('buyer')}
          className={cn('px-4 py-2 rounded-lg text-sm font-medium border', mode === 'buyer' ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-muted-foreground')}
        >
          Buyers
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="md:col-span-1">
          <CardContent className="p-4">
            <div className="relative mb-3">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input placeholder={`Search ${mode}s...`} value={search} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)} className="pl-10" />
            </div>
            <div className="max-h-[500px] overflow-y-auto divide-y rounded-lg border">
              {listLoading ? (
                <div className="py-8 text-center text-sm text-muted-foreground">Loading...</div>
              ) : mode === 'vendor' ? (
                filteredVendors.length === 0 ? (
                  <div className="py-8 text-center text-sm text-muted-foreground">No vendors found</div>
                ) : (
                  filteredVendors.map((v) => (
                    <button
                      key={v.vendorId}
                      onClick={() => selectVendor(v)}
                      className={cn('w-full text-left px-3 py-2.5 text-sm hover:bg-muted/60', selectedId === v.vendorId && 'bg-primary/10 font-medium')}
                    >
                      {v.vendorName}
                    </button>
                  ))
                )
              ) : filteredBuyers.length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-foreground">No buyers found</div>
              ) : (
                filteredBuyers.map((b) => (
                  <button
                    key={b.tdBuyerId}
                    onClick={() => selectBuyer(b)}
                    className={cn('w-full text-left px-3 py-2.5 text-sm hover:bg-muted/60', selectedId === b.tdBuyerId && 'bg-primary/10 font-medium')}
                  >
                    {b.buyerName}
                  </button>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardContent className="p-6">
            <div className="flex items-center gap-2 mb-4">
              <History className="h-4 w-4 text-primary" />
              <h3 className="font-medium">{selectedName || 'Select a vendor or buyer'}</h3>
            </div>

            {!selectedId ? (
              <p className="text-sm text-muted-foreground">Pick one from the list to see its full billing history.</p>
            ) : historyLoading ? (
              <p className="text-sm text-muted-foreground">Loading...</p>
            ) : mode === 'vendor' ? (
              <>
              {(vendorPeriods?.length ?? 0) > 1 && (
                <div className="mb-4">
                  <TrendLineChart
                    title="Payout Trend"
                    points={[...(vendorPeriods ?? [])]
                      .sort((a, b) => a.periodStart.localeCompare(b.periodStart))
                      .map((p) => ({ label: formatPeriodLabel(p.periodStart), value: p.totalPayout ?? 0 }))}
                  />
                </div>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead>Calls</TableHead>
                    <TableHead>Owed</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Paid</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(vendorPeriods ?? []).map((p) => (
                    <TableRow key={p.periodStart} className={cn(p.current && 'bg-primary/5')}>
                      <TableCell className="font-medium">{formatPeriodLabel(p.periodStart)}{p.current && <span className="block text-xs font-normal text-muted-foreground">Period to date</span>}</TableCell>
                      <TableCell className="text-sm font-mono">{p.dueDate}</TableCell>
                      <TableCell className="text-sm">{p.calls ?? 0}</TableCell>
                      <TableCell className="font-mono text-sm">{p.totalPayout != null ? formatMoney(p.totalPayout) : '—'}</TableCell>
                      <TableCell><StatusBadge status={p.status} hasActivity={(p.totalPayout ?? 0) > 0.005} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {p.paidAt ? `${formatMoney(p.paidAmount ?? 0)} on ${p.paidAt}${p.paidMethod ? ` (${p.paidMethod})` : ''}` : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </>
            ) : (
              <>
              {(buyerPeriods?.length ?? 0) > 1 && (
                <div className="mb-4">
                  <TrendLineChart
                    title="Revenue Trend"
                    points={[...(buyerPeriods ?? [])]
                      .sort((a, b) => a.periodStart.localeCompare(b.periodStart))
                      .map((p) => ({ label: formatPeriodLabel(p.periodStart), value: p.totalRevenue ?? 0 }))}
                  />
                </div>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead>Calls</TableHead>
                    <TableHead>Revenue</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Sent / Paid</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(buyerPeriods ?? []).map((p) => (
                    <TableRow key={p.periodStart} className={cn(p.current && 'bg-primary/5')}>
                      <TableCell className="font-medium">{formatPeriodLabel(p.periodStart)}{p.current && <span className="block text-xs font-normal text-muted-foreground">Month to date</span>}</TableCell>
                      <TableCell className="text-sm font-mono">{p.dueDate}</TableCell>
                      <TableCell className="text-sm">{p.calls ?? 0}</TableCell>
                      <TableCell className="font-mono text-sm">{p.totalRevenue != null ? formatMoney(p.totalRevenue) : '—'}</TableCell>
                      <TableCell><StatusBadge status={p.status} hasActivity={(p.totalRevenue ?? 0) > 0.005} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {p.paidAt ? `Paid ${p.paidAt}${p.paidMethod ? ` (${p.paidMethod})` : ''}` : p.sentAt ? `Sent ${p.sentAt}` : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
