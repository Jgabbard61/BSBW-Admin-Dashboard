'use client'

import { useEffect, useState, useCallback, Fragment } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  ChevronDown, ChevronRight, ShoppingCart, Users, PhoneCall,
  TrendingUp, TrendingDown, DollarSign, Loader2,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { RevenueBarChart } from './charts/revenue-bar-chart'

interface BuyerRow {
  buyer: string
  conversions: number
  totalPayout: number
  totalRevenue: number
  avgPayout: number
  minPayout: number
  maxPayout: number
}

interface OfferRow {
  offer: string
  conversions: number
  totalPayout: number
  totalRevenue: number
  avgPayout: number
  minPayout: number
  maxPayout: number
  buyers: BuyerRow[]
}

interface Totals {
  offers: number
  buyers: number
  conversions: number
  totalPayout: number
  totalRevenue: number
  avgPayout: number
  minPayout: number
  maxPayout: number
}

function money(n: number | null | undefined): string {
  return `$${(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function pad(n: number): string { return String(n).padStart(2, '0') }

// All ranges expressed as YYYY-MM-DD (UTC calendar), matching the API.
function monthRange(offset = 0): { from: string; to: string } {
  const now = new Date()
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth() + offset
  const first = new Date(Date.UTC(y, m, 1))
  const last = new Date(Date.UTC(y, m + 1, 0))
  const f = `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-01`
  const t = `${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}-${pad(last.getUTCDate())}`
  return { from: f, to: t }
}

function daysAgoRange(days: number): { from: string; to: string } {
  const now = new Date()
  const to = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`
  const past = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  const from = `${past.getUTCFullYear()}-${pad(past.getUTCMonth() + 1)}-${pad(past.getUTCDate())}`
  return { from, to }
}

const PRESETS = [
  { key: 'month', label: 'This month' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'last7', label: 'Last 7 days' },
  { key: 'last30', label: 'Last 30 days' },
  { key: 'custom', label: 'Custom range' },
]

function rangeForPreset(key: string): { from: string; to: string } {
  switch (key) {
    case 'lastMonth': return monthRange(-1)
    case 'last7': return daysAgoRange(7)
    case 'last30': return daysAgoRange(30)
    case 'month':
    default: return monthRange(0)
  }
}

export function BuyersContent() {
  const [ready, setReady] = useState(false)
  const [preset, setPreset] = useState('month')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [offers, setOffers] = useState<OfferRow[]>([])
  const [totals, setTotals] = useState<Totals | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const r = monthRange(0)
    setDateFrom(r.from); setDateTo(r.to); setReady(true)
  }, [])

  const applyPreset = (key: string) => {
    setPreset(key)
    if (key !== 'custom') {
      const r = rangeForPreset(key)
      setDateFrom(r.from); setDateTo(r.to)
    }
  }

  const fetchData = useCallback(async () => {
    if (!ready || !dateFrom || !dateTo) return
    setLoading(true)
    try {
      const params = new URLSearchParams({ from: dateFrom, to: dateTo })
      const res = await fetch(`/api/buyers?${params.toString()}`)
      const data = await res.json()
      setOffers(Array.isArray(data?.offers) ? data.offers : [])
      setTotals(data?.totals ?? null)
      setExpanded({})
    } catch {
      toast.error('Failed to load buyers data')
    }
    setLoading(false)
  }, [ready, dateFrom, dateTo])

  useEffect(() => { fetchData() }, [fetchData])

  const toggle = (offer: string) => setExpanded((p) => ({ ...p, [offer]: !p[offer] }))

  const summaryCards = [
    { label: 'Campaigns / offers', value: totals?.offers ?? 0, icon: ShoppingCart, cls: 'text-primary', bg: 'bg-primary/10' },
    { label: 'Buyers', value: totals?.buyers ?? 0, icon: Users, cls: 'text-primary', bg: 'bg-primary/10' },
    { label: 'Converted calls', value: totals?.conversions ?? 0, icon: PhoneCall, cls: 'text-teal-600', bg: 'bg-teal-100 dark:bg-teal-950' },
    { label: 'Avg payout / call', value: money(totals?.avgPayout), icon: DollarSign, cls: 'text-blue-600', bg: 'bg-blue-100 dark:bg-blue-950' },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Buyers"
        description="Payout performance by campaign / offer — the average, lowest and highest per-call payout a vendor can expect, so you know what to promise when onboarding new vendors"
      />

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <Button
              key={p.key}
              size="sm"
              variant={preset === p.key ? 'default' : 'outline'}
              onClick={() => applyPreset(p.key)}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">From</Label>
          <Input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPreset('custom') }} className="w-[160px]" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">To</Label>
          <Input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPreset('custom') }} className="w-[160px]" />
        </div>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {summaryCards.map((c) => (
          <Card key={c.label}>
            <CardContent className="flex items-center gap-3 p-4">
              <div className={cn('flex h-10 w-10 items-center justify-center rounded-lg', c.bg)}>
                <c.icon className={cn('h-5 w-5', c.cls)} />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{c.label}</p>
                <p className="text-lg font-semibold tabular-nums">{loading ? '—' : c.value}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {!loading && offers.length > 0 && (
        <RevenueBarChart
          title="Revenue by Campaign / Offer"
          rows={offers.map((o) => ({ id: o.offer, name: o.offer, revenue: o.totalRevenue, payout: o.totalPayout, conversions: o.conversions }))}
        />
      )}

      {/* Offers table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <ShoppingCart className="h-4 w-4 text-primary" /> Payout by campaign / offer
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Payout is what the vendor earns per converted call. Click a campaign to see the buyers driving it.
          </p>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading…
            </div>
          ) : offers.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              No converted calls in this period.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[36px]"></TableHead>
                  <TableHead>Campaign / Offer</TableHead>
                  <TableHead className="text-right">Conv. calls</TableHead>
                  <TableHead className="text-right">Avg payout</TableHead>
                  <TableHead className="text-right">Lowest</TableHead>
                  <TableHead className="text-right">Highest</TableHead>
                  <TableHead className="text-right">Total payout</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {offers.map((o) => {
                  const isOpen = !!expanded[o.offer]
                  return (
                    <Fragment key={o.offer}>
                      <TableRow
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => toggle(o.offer)}
                      >
                        <TableCell className="py-2">
                          {isOpen ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                        </TableCell>
                        <TableCell className="font-medium">
                          {o.offer}
                          <Badge variant="secondary" className="ml-2 tabular-nums font-normal">
                            {o.buyers.length} buyer{o.buyers.length === 1 ? '' : 's'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{o.conversions.toLocaleString()}</TableCell>
                        <TableCell className="text-right tabular-nums font-semibold text-blue-600">{money(o.avgPayout)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <TrendingDown className="h-3.5 w-3.5" />{money(o.minPayout)}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          <span className="inline-flex items-center gap-1 text-emerald-600">
                            <TrendingUp className="h-3.5 w-3.5" />{money(o.maxPayout)}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums font-medium">{money(o.totalPayout)}</TableCell>
                      </TableRow>
                      {isOpen && o.buyers.map((b) => (
                        <TableRow key={`${o.offer}|${b.buyer}`} className="bg-muted/30">
                          <TableCell></TableCell>
                          <TableCell className="pl-6 text-sm text-muted-foreground">
                            <span className="inline-flex items-center gap-2">
                              <Users className="h-3.5 w-3.5" /> {b.buyer}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{b.conversions.toLocaleString()}</TableCell>
                          <TableCell className="text-right tabular-nums text-sm font-medium text-blue-600">{money(b.avgPayout)}</TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{money(b.minPayout)}</TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{money(b.maxPayout)}</TableCell>
                          <TableCell className="text-right tabular-nums text-sm">{money(b.totalPayout)}</TableCell>
                        </TableRow>
                      ))}
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
