'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ListChecks, CheckCircle2, AlertTriangle, ArrowRight, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { formatMoney, formatBillingCycle } from '@/lib/billing-utils'

interface VendorTermRow {
  vendorId: string
  vendorName: string
  linkedVia: 'td_source_id' | 'moja_publisher_id'
  source: 'signed_io' | 'default'
  billingCycleRaw: string | null
  effectiveDate: string | null
  campaignName: string | null
}

interface BuyerTermRow {
  tdBuyerId: string
  buyerName: string
  totalRevenue: number
  hasProfile: boolean
  netTermsDays: number | null
  confirmed: boolean
  email: string | null
}

export function BillingTermsContent() {
  const [vendors, setVendors] = useState<VendorTermRow[]>([])
  const [buyers, setBuyers] = useState<BuyerTermRow[]>([])
  const [periodLabel, setPeriodLabel] = useState('')
  const [loading, setLoading] = useState(true)
  const [draftDays, setDraftDays] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [vendorRes, buyerRes] = await Promise.all([
        fetch('/api/billing/vendor-terms').then((r) => r.json()),
        fetch('/api/billing/buyer-terms').then((r) => r.json()),
      ])
      if (vendorRes?.error) toast.error(vendorRes.error)
      else setVendors(vendorRes.vendors ?? [])
      if (buyerRes?.error) toast.error(buyerRes.error)
      else {
        setBuyers(buyerRes.buyers ?? [])
        if (buyerRes.periodStart) {
          const d = new Date(buyerRes.periodStart + 'T00:00:00Z')
          setPeriodLabel(d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }))
        }
      }
    } catch {
      toast.error('Failed to load billing terms')
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const setBuyerTerms = async (row: BuyerTermRow) => {
    const raw = draftDays[row.tdBuyerId] ?? (row.netTermsDays != null ? String(row.netTermsDays) : '30')
    const days = Number(raw)
    if (!Number.isFinite(days) || days < 0) { toast.error('Enter a valid number of days.'); return }
    setSavingId(row.tdBuyerId)
    try {
      const res = await fetch('/api/billing/buyer-terms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tdBuyerId: row.tdBuyerId, buyerName: row.buyerName, netTermsDays: days }),
      })
      const data = await res.json()
      if (data?.error) { toast.error(data.error); return }
      toast.success(`${row.buyerName} confirmed at Net ${days}${data.created ? ' (profile created)' : ''}`)
      load()
    } catch {
      toast.error('Failed to save terms')
    } finally {
      setSavingId(null)
    }
  }

  const unconfirmedBuyerCount = buyers.filter((b) => !b.confirmed).length
  const defaultVendorCount = vendors.filter((v) => v.source === 'default').length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing Terms"
        description="Verify which billing terms the system is actually using for every pub and buyer — a signed, confirmed value vs a silent default — before trusting the due dates in Notifications."
      />

      <Card>
        <CardContent className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-primary" />
              <h3 className="font-medium">Vendor Terms</h3>
            </div>
            {!loading && defaultVendorCount > 0 && (
              <Badge variant="outline" className="text-amber-700 bg-amber-50">{defaultVendorCount} using default terms</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mb-4">
            "Signed IO" terms come from that vendor's own currently-effective insertion order (billing cycle + start date). "Default" means no signed IO on file — Monthly, Net 30 is assumed, and the start date isn't anchored to anything specific to this vendor.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vendor</TableHead>
                <TableHead>Linked Via</TableHead>
                <TableHead>Terms</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Campaign on File</TableHead>
                <TableHead>Effective Since</TableHead>
                <TableHead className="w-[140px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">Loading...</TableCell></TableRow>
              ) : vendors.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">No linked vendors found.</TableCell></TableRow>
              ) : (
                vendors.map((v) => (
                  <TableRow key={v.vendorId}>
                    <TableCell className="font-medium">{v.vendorName}</TableCell>
                    <TableCell className="text-xs text-muted-foreground font-mono">{v.linkedVia}</TableCell>
                    <TableCell className="text-sm">
                      {v.billingCycleRaw ? formatBillingCycle(v.billingCycleRaw) : <span className="text-muted-foreground">Net 30 (default)</span>}
                    </TableCell>
                    <TableCell>
                      {v.source === 'signed_io' ? (
                        <span className="flex items-center gap-1 text-emerald-700 text-xs font-medium"><CheckCircle2 className="h-3.5 w-3.5" /> Signed IO</span>
                      ) : (
                        <span className="flex items-center gap-1 text-amber-600 text-xs font-medium"><AlertTriangle className="h-3.5 w-3.5" /> Default</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{v.campaignName ?? '—'}</TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">{v.effectiveDate ?? '—'}</TableCell>
                    <TableCell>
                      {v.source === 'default' && (
                        <Link href="/insertion-orders">
                          <Button variant="outline" size="sm" className="gap-1 text-xs h-7">
                            Record IO <ArrowRight className="h-3 w-3" />
                          </Button>
                        </Link>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-primary" />
              <h3 className="font-medium">Buyer Terms{periodLabel ? ` — active in ${periodLabel}` : ''}</h3>
            </div>
            {!loading && unconfirmedBuyerCount > 0 && (
              <Badge variant="outline" className="text-amber-700 bg-amber-50">{unconfirmedBuyerCount} unconfirmed</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mb-4">
            Buyers don't have a contract/IO construct at all — only a Net-X due-date offset (billing is always by calendar month). "Unconfirmed" means nobody has explicitly set this buyer's terms yet; Net 30 is just the silent default. Only buyers with real revenue in the most recently ended month are listed.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Buyer</TableHead>
                <TableHead>Revenue</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Terms</TableHead>
                <TableHead className="w-[200px]">Set / Confirm</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">Loading...</TableCell></TableRow>
              ) : buyers.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No buyers with revenue last period.</TableCell></TableRow>
              ) : (
                buyers.map((b) => (
                  <TableRow key={b.tdBuyerId}>
                    <TableCell className="font-medium">{b.buyerName}</TableCell>
                    <TableCell className="font-mono text-sm">{formatMoney(b.totalRevenue)}</TableCell>
                    <TableCell>
                      {b.confirmed ? (
                        <span className="flex items-center gap-1 text-emerald-700 text-xs font-medium"><CheckCircle2 className="h-3.5 w-3.5" /> Confirmed</span>
                      ) : (
                        <span className="flex items-center gap-1 text-amber-600 text-xs font-medium"><AlertTriangle className="h-3.5 w-3.5" /> Unconfirmed</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {b.netTermsDays != null ? `Net ${b.netTermsDays}` : <span className="text-muted-foreground">Net 30 (default)</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="number"
                          min={0}
                          placeholder="30"
                          value={draftDays[b.tdBuyerId] ?? (b.netTermsDays != null ? String(b.netTermsDays) : '')}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraftDays((prev) => ({ ...prev, [b.tdBuyerId]: e.target.value }))}
                          className="h-8 w-20 text-xs"
                        />
                        <Button size="sm" className="h-8 text-xs" disabled={savingId === b.tdBuyerId} onClick={() => setBuyerTerms(b)}>
                          {savingId === b.tdBuyerId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
