'use client'

import { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Loader2, FileText, Upload, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'

interface CampaignOpt {
  id: string
  name: string
  industry: string
  payout: number | null
  payout_type: string
  payout_display: string | null
}
interface VendorOpt {
  id: string
  company_name: string
  contact_name: string
  email: string
  isLinked: boolean
  existingCampaignIds: string[]
}

const BILLING_CYCLE_OPTIONS = [
  { value: 'monthly_net30', label: 'Monthly Net 30' },
  { value: 'bi-weekly_net15', label: 'Bi-Weekly Net 15' },
  { value: 'weekly', label: 'Weekly' },
]

/**
 * Records a historical/already-existing insertion_order — for a vendor that was
 * onboarded before this system existed, or whose paperwork lives elsewhere — instead
 * of running the normal apply -> sign -> countersign flow for something that's
 * already in effect. See app/api/insertion-orders/manual/route.ts.
 */
export function AddManualIODialog({
  trigger,
  initialVendorId,
  onSuccess,
}: {
  trigger: React.ReactNode
  initialVendorId?: string
  onSuccess?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [vendors, setVendors] = useState<VendorOpt[]>([])
  const [campaigns, setCampaigns] = useState<CampaignOpt[]>([])
  const [vendorId, setVendorId] = useState(initialVendorId ?? '')
  const [selectedCampaigns, setSelectedCampaigns] = useState<Record<string, boolean>>({})
  const [payout, setPayout] = useState('')
  const [payoutType, setPayoutType] = useState('')
  const [billingCycle, setBillingCycle] = useState('monthly_net30')
  const [effectiveDate, setEffectiveDate] = useState('')
  const [specialTerms, setSpecialTerms] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [createLpa, setCreateLpa] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<any>(null)

  useEffect(() => {
    if (!open) return
    setLoading(true)
    fetch('/api/insertion-orders/manual-options')
      .then((r) => r.json())
      .then((d) => { setVendors(d?.vendors ?? []); setCampaigns(d?.campaigns ?? []) })
      .catch(() => toast.error('Failed to load vendors & campaigns'))
      .finally(() => setLoading(false))
    if (initialVendorId) setVendorId(initialVendorId)
  }, [open, initialVendorId])

  const reset = () => {
    setVendorId(initialVendorId ?? ''); setSelectedCampaigns({}); setPayout(''); setPayoutType('')
    setBillingCycle('monthly_net30'); setEffectiveDate(''); setSpecialTerms(''); setFile(null); setCreateLpa(true); setResult(null)
  }

  const vendor = vendors.find((v) => v.id === vendorId) || null
  const existing = new Set(vendor?.existingCampaignIds ?? [])
  const chosenCampaignIds = Object.keys(selectedCampaigns).filter((id) => selectedCampaigns[id])

  const toggleCampaign = (id: string) => {
    const wasEmpty = chosenCampaignIds.length === 0
    setSelectedCampaigns((prev) => ({ ...prev, [id]: !prev[id] }))
    // Prefill payout/type from the first campaign picked, same as createMultiCampaignIO's
    // "primary campaign" convention — later picks don't override what's already entered.
    if (wasEmpty) {
      const c = campaigns.find((c) => c.id === id)
      if (c) {
        if (c.payout != null) setPayout(String(c.payout))
        if (c.payout_type) setPayoutType(c.payout_type)
      }
    }
  }

  const submit = async () => {
    if (!vendorId) { toast.error('Select a vendor.'); return }
    if (chosenCampaignIds.length === 0) { toast.error('Select at least one campaign.'); return }
    if (!payout || Number.isNaN(Number(payout))) { toast.error('Enter a valid payout amount.'); return }
    if (!payoutType) { toast.error('Enter a payout type.'); return }
    if (!effectiveDate) { toast.error('Enter the date this vendor actually started under these terms.'); return }

    setSubmitting(true)
    try {
      const form = new FormData()
      form.set('vendor_id', vendorId)
      form.set('campaign_ids', chosenCampaignIds.join(','))
      form.set('payout', payout)
      form.set('payout_type', payoutType)
      form.set('billing_cycle', billingCycle)
      form.set('effective_date', effectiveDate)
      if (specialTerms) form.set('special_terms', specialTerms)
      if (file) form.set('file', file)
      form.set('create_lpa', String(createLpa))

      const res = await fetch('/api/insertion-orders/manual', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data?.error) {
        toast.error(data?.error || 'Failed to record the insertion order.')
      } else {
        setResult({ ...data.io, lpaCreated: data.lpaCreated })
        toast.success('Historical insertion order recorded.')
        onSuccess?.()
      }
    } catch {
      toast.error('Failed to record the insertion order.')
    }
    setSubmitting(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o: boolean) => { setOpen(o); if (!o) reset() }}>
      <span onClick={() => setOpen(true)}>{trigger}</span>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record a Historical Insertion Order</DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="py-10 text-center text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" /> Loading vendors & campaigns...
          </div>
        ) : result ? (
          <div className="space-y-4 py-1">
            <div className="flex items-center gap-2 text-emerald-700">
              <FileText className="h-5 w-5" />
              <p className="font-medium">{result.io_number} recorded and marked active</p>
            </div>
            <p className="text-sm text-muted-foreground">
              {result.vendor?.company_name}'s real billing terms and start date are now on file — Notifications and Billing will use these instead of the default (Monthly, Net 30) going forward, as long as this vendor is already linked to real call data (td_source_id / moja_publisher_id).
            </p>
            {result.lpaCreated && (
              <p className="text-sm text-muted-foreground">A Lead Purchase Agreement record was also created, since none existed yet.</p>
            )}
            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" onClick={reset}>Record another</Button>
              <Button onClick={() => { setOpen(false); reset() }}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-5 py-1">
            <p className="text-xs text-muted-foreground">
              Use this for a vendor that was already working with us before this system existed, or whose paperwork lives outside it — not for a brand-new deal (use "Add Campaign" / the normal sign flow for that instead). This gets the vendor's real terms/start date on file, but does NOT by itself make them show up in Billing or Notifications — that only happens once the vendor has a td_source_id or moja_publisher_id linked (see the "not linked to any billing data" check above if this vendor needs that).
            </p>

            <div className="space-y-2">
              <Label>Vendor</Label>
              <Select value={vendorId} onValueChange={(v: string) => { setVendorId(v); setSelectedCampaigns({}) }}>
                <SelectTrigger><SelectValue placeholder="Select a vendor..." /></SelectTrigger>
                <SelectContent>
                  {vendors.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.company_name}{!v.isLinked ? ' (not linked to any call data)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {vendor && !vendor.isLinked && (
                <p className="flex items-center gap-1.5 text-xs text-amber-600">
                  <AlertTriangle className="h-3.5 w-3.5" /> This vendor has no td_source_id or moja_publisher_id set — recording an IO alone won't make it show up in Billing/Notifications. Link it to real call data first.
                </p>
              )}
            </div>

            {vendor && (
              <div className="space-y-2">
                <Label>Campaign(s) <span className="text-muted-foreground font-normal">(select one or more — one historical IO can cover several)</span></Label>
                <div className="rounded-lg border divide-y max-h-56 overflow-y-auto">
                  {campaigns.length === 0 ? (
                    <div className="py-6 text-center text-sm text-muted-foreground">No active campaigns</div>
                  ) : (
                    campaigns.map((c) => (
                      <label key={c.id} className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-muted/60">
                        <Checkbox checked={!!selectedCampaigns[c.id]} onCheckedChange={() => toggleCampaign(c.id)} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium truncate">{c.name}</p>
                          <p className="text-xs text-muted-foreground truncate">{c.industry}</p>
                        </div>
                        {existing.has(c.id) && <Badge variant="outline" className="text-[10px] shrink-0">Already has an IO</Badge>}
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            {vendor && chosenCampaignIds.length > 0 && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Payout ($)</Label>
                    <Input type="number" step="0.01" value={payout} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPayout(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label>Payout Type</Label>
                    <Input value={payoutType} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPayoutType(e.target.value)} placeholder="per_conversion" />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Billing Terms</Label>
                  <Select value={billingCycle} onValueChange={setBillingCycle}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {BILLING_CYCLE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>When did this vendor actually start under these terms?</Label>
                  <Input type="date" value={effectiveDate} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEffectiveDate(e.target.value)} max={new Date().toISOString().split('T')[0]} />
                  <p className="text-xs text-muted-foreground">
                    Used as the effective date, and as the signature date on file for both parties — this is what anchors their billing period (important for weekly/bi-weekly terms) and due dates going forward.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label>Signed agreement <span className="text-muted-foreground font-normal">(optional — PDF or any file)</span></Label>
                  <div className="flex items-center gap-2">
                    <Input type="file" onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFile(e.target.files?.[0] ?? null)} />
                    {file && <Badge variant="outline" className="text-xs gap-1"><Upload className="h-3 w-3" />{file.name}</Badge>}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Notes <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Textarea rows={2} value={specialTerms} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setSpecialTerms(e.target.value)} placeholder="Any context worth keeping on this record..." />
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer">
                  <Checkbox checked={createLpa} onCheckedChange={(v: boolean) => setCreateLpa(!!v)} className="mt-0.5" />
                  <div>
                    <p className="text-sm">Also record a Lead Purchase Agreement for this vendor</p>
                    <p className="text-xs text-muted-foreground">Only if none is active yet. Needed for other flows (like adding more campaigns later) that check for one — not needed for billing itself.</p>
                  </div>
                </label>
              </>
            )}

            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" onClick={() => { setOpen(false); reset() }}>Cancel</Button>
              <Button onClick={submit} disabled={submitting || !vendorId || chosenCampaignIds.length === 0} className="gap-1.5">
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                {chosenCampaignIds.length > 1 ? `Record Bundled IO (${chosenCampaignIds.length})` : 'Record Insertion Order'}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
