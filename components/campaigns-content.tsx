'use client'

import { useEffect, useState } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { Pencil, Loader2, RefreshCw, CheckCircle2, XCircle } from 'lucide-react'

interface Campaign {
  id: string
  name: string
  payout: string
  payout_display: string | null
  industry: string | null
  call_type: string | null
  payout_type: string | null
  billing_cycle: string
  description: string | null
  geographic_focus: string | null
  zip_codes: string | null
  concurrency_cap: number | null
  hours_of_operation: { display?: string } | null
  min_duration: number | null
  requirements: string | null
  compliance_notes: string | null
  is_active: boolean
  moja_campaign_id: string | null
  moja_live: boolean
}

// Fields this tab can edit — Moja provides name/payout/is_active (via moja_live),
// everything else here only ever comes from a human filling it in. See
// app/api/campaigns/[id]/route.ts's EDITABLE_FIELDS for the matching server list.
interface EditForm {
  industry: string
  call_type: string
  payout_type: string
  geographic_focus: string
  zip_codes: string
  concurrency_cap: string
  hours_display: string
  min_duration: string
  description: string
  requirements: string
  compliance_notes: string
  is_active: boolean
}

function toForm(c: Campaign): EditForm {
  return {
    industry: c.industry ?? '',
    call_type: c.call_type ?? '',
    payout_type: c.payout_type ?? '',
    geographic_focus: c.geographic_focus ?? '',
    zip_codes: c.zip_codes ?? '',
    concurrency_cap: c.concurrency_cap != null ? String(c.concurrency_cap) : '',
    hours_display: c.hours_of_operation?.display ?? '',
    min_duration: c.min_duration != null ? String(c.min_duration) : '',
    description: c.description ?? '',
    requirements: c.requirements ?? '',
    compliance_notes: c.compliance_notes ?? '',
    is_active: c.is_active,
  }
}

// Whether a campaign is missing any of the gap fields Moja never provides —
// drives the "Needs details" badge so staff know at a glance what to fill in.
function missingDetails(c: Campaign): boolean {
  return !c.industry || !c.call_type || !c.payout_type || c.concurrency_cap == null || !c.hours_of_operation?.display
}

export function CampaignsContent() {
  const { toast } = useToast()
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Campaign | null>(null)
  const [form, setForm] = useState<EditForm | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void load()
  }, [])

  async function load() {
    setLoading(true)
    try {
      // Pull fresh name/payout/live-status from Moja first — without this, a
      // campaign just created (or paused/deleted) in Moja wouldn't show up here
      // until the next scheduled sync, up to 30 minutes later. Never blocks the
      // list on failure — just means this refresh shows the last-known state.
      const syncRes = await fetch('/api/campaigns/sync', { method: 'POST' })
      if (!syncRes.ok) {
        const syncData = await syncRes.json().catch(() => ({}))
        toast({ title: 'Could not sync with Moja — showing last-known data', description: syncData?.error, variant: 'destructive' })
      }

      const res = await fetch('/api/campaigns')
      const data = await res.json()
      if (res.ok) setCampaigns(data.campaigns || [])
      else toast({ title: 'Failed to load campaigns', description: data?.error, variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  function openEdit(c: Campaign) {
    setEditing(c)
    setForm(toForm(c))
  }

  async function save() {
    if (!editing || !form) return
    setSaving(true)
    try {
      const res = await fetch(`/api/campaigns/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          industry: form.industry.trim() || null,
          call_type: form.call_type.trim() || null,
          payout_type: form.payout_type.trim() || null,
          geographic_focus: form.geographic_focus.trim() || null,
          zip_codes: form.zip_codes.trim() || null,
          concurrency_cap: form.concurrency_cap.trim() ? Number(form.concurrency_cap) : null,
          hours_of_operation: form.hours_display.trim() ? { display: form.hours_display.trim() } : null,
          min_duration: form.min_duration.trim() ? Number(form.min_duration) : null,
          description: form.description.trim() || null,
          requirements: form.requirements.trim() || null,
          compliance_notes: form.compliance_notes.trim() || null,
          is_active: form.is_active,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast({ title: 'Could not save', description: data?.error, variant: 'destructive' })
        return
      }
      setCampaigns((prev) => prev.map((c) => (c.id === editing.id ? data.campaign : c)))
      toast({ title: `Updated ${editing.name}` })
      setEditing(null)
      setForm(null)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Campaigns"
        description="Every campaign synced from Moja. Name, payout, and live status come from Moja automatically — fill in the rest here. Vendors only ever see fields that have actually been filled in, never a blank one."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      <div className="mt-4 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
          </div>
        ) : campaigns.length === 0 ? (
          <p className="text-sm text-muted-foreground py-16 text-center">
            No campaigns yet — they appear here automatically once synced from Moja.
          </p>
        ) : (
          campaigns.map((c) => (
            <Card key={c.id}>
              <CardContent className="p-4 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium truncate">{c.name}</span>
                    {c.moja_live ? (
                      <Badge variant="outline" className="text-green-700 border-green-300 gap-1">
                        <CheckCircle2 className="h-3 w-3" /> Live on Moja
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-muted-foreground gap-1">
                        <XCircle className="h-3 w-3" /> Not live
                      </Badge>
                    )}
                    {!c.is_active && <Badge variant="secondary">Hidden from vendors</Badge>}
                    {missingDetails(c) && (
                      <Badge variant="outline" className="text-amber-700 border-amber-300">Needs details</Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground mt-0.5">
                    ${c.payout} payout
                    {c.industry && ` · ${c.industry}`}
                    {c.call_type && ` · ${c.call_type}`}
                    {c.concurrency_cap != null && ` · max ${c.concurrency_cap} concurrent`}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => openEdit(c)}>
                  <Pencil className="h-3.5 w-3.5 mr-2" /> Edit details
                </Button>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <Dialog open={!!editing} onOpenChange={(open) => !open && (setEditing(null), setForm(null))}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing?.name}</DialogTitle>
          </DialogHeader>
          {form && (
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Industry</Label>
                  <Input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} placeholder="e.g. Medicare" />
                </div>
                <div className="space-y-1.5">
                  <Label>Call type</Label>
                  <Input value={form.call_type} onChange={(e) => setForm({ ...form, call_type: e.target.value })} placeholder="e.g. Inbound Calls" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label>Payout type</Label>
                  <Input value={form.payout_type} onChange={(e) => setForm({ ...form, payout_type: e.target.value })} placeholder="e.g. per_call" />
                </div>
                <div className="space-y-1.5">
                  <Label>Concurrency cap</Label>
                  <Input type="number" value={form.concurrency_cap} onChange={(e) => setForm({ ...form, concurrency_cap: e.target.value })} placeholder="Not set by Moja" />
                </div>
                <div className="space-y-1.5">
                  <Label>Min duration (sec)</Label>
                  <Input type="number" value={form.min_duration} onChange={(e) => setForm({ ...form, min_duration: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Geographic focus</Label>
                  <Input value={form.geographic_focus} onChange={(e) => setForm({ ...form, geographic_focus: e.target.value })} placeholder="e.g. Nationwide" />
                </div>
                <div className="space-y-1.5">
                  <Label>Zip codes</Label>
                  <Input value={form.zip_codes} onChange={(e) => setForm({ ...form, zip_codes: e.target.value })} placeholder="Not provided by Moja" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Hours of operation</Label>
                <Input value={form.hours_display} onChange={(e) => setForm({ ...form, hours_display: e.target.value })} placeholder="e.g. M-F 9am-8pm, Sat/Sun 10am-6pm EST — not provided by Moja" />
              </div>
              <div className="space-y-1.5">
                <Label>Description</Label>
                <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} />
              </div>
              <div className="space-y-1.5">
                <Label>Requirements</Label>
                <Textarea value={form.requirements} onChange={(e) => setForm({ ...form, requirements: e.target.value })} rows={2} />
              </div>
              <div className="space-y-1.5">
                <Label>Compliance notes</Label>
                <Textarea value={form.compliance_notes} onChange={(e) => setForm({ ...form, compliance_notes: e.target.value })} rows={2} />
              </div>
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <Label>Visible to vendors</Label>
                  <p className="text-xs text-muted-foreground">Still requires live on Moja too — this is an additional gate, not a replacement.</p>
                </div>
                <Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEditing(null); setForm(null) }}>Cancel</Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
