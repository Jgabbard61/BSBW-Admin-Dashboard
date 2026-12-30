'use client'

import { useEffect, useMemo, useState } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/hooks/use-toast'
import { Eye, EyeOff, Loader2, RefreshCw, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react'

interface Campaign {
  id: string
  name: string
  payout: string
  industry: string | null
  call_type: string | null
  payout_type: string | null
  description: string | null
  is_active: boolean
  moja_live: boolean
}

interface DraftFields {
  description: string
  industry: string
  call_type: string
  payout_type: string
}

function toDraft(c: Campaign): DraftFields {
  return {
    description: c.description ?? '',
    industry: c.industry ?? '',
    call_type: c.call_type ?? '',
    payout_type: c.payout_type ?? '',
  }
}

// Minimum a campaign needs filled in before it's safe/sensible to reveal — most
// importantly payout_type, since approving a vendor application for a campaign
// with no payout_type crashes the onboarding flow entirely (found during E2E
// testing — see onboarding.service.ts's up-front validation).
function readyToShow(d: DraftFields): boolean {
  return !!d.payout_type.trim()
}

export function ActiveCampaignsContent() {
  const { toast } = useToast()
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [loading, setLoading] = useState(true)
  const [drafts, setDrafts] = useState<Record<string, DraftFields>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [showPublished, setShowPublished] = useState(true)

  useEffect(() => {
    void load()
  }, [])

  async function load() {
    setLoading(true)
    try {
      const syncRes = await fetch('/api/campaigns/sync', { method: 'POST' })
      if (!syncRes.ok) {
        const syncData = await syncRes.json().catch(() => ({}))
        toast({ title: 'Could not sync with Moja — showing last-known data', description: syncData?.error, variant: 'destructive' })
      }
      const res = await fetch('/api/campaigns')
      const data = await res.json()
      if (res.ok) {
        const list: Campaign[] = data.campaigns || []
        setCampaigns(list)
        setDrafts((prev) => {
          const next = { ...prev }
          for (const c of list) {
            if (!next[c.id]) next[c.id] = toDraft(c)
          }
          return next
        })
      } else {
        toast({ title: 'Failed to load campaigns', description: data?.error, variant: 'destructive' })
      }
    } finally {
      setLoading(false)
    }
  }

  const pending = useMemo(
    () => campaigns.filter((c) => !c.is_active).sort((a, b) => Number(b.moja_live) - Number(a.moja_live)),
    [campaigns]
  )
  const published = useMemo(
    () => campaigns.filter((c) => c.is_active).sort((a, b) => Number(b.moja_live) - Number(a.moja_live)),
    [campaigns]
  )

  function updateDraft(id: string, patch: Partial<DraftFields>) {
    setDrafts((prev) => ({ ...prev, [id]: { ...(prev[id] ?? toDraft(campaigns.find((c) => c.id === id)!)), ...patch } }))
  }

  async function setVisibility(c: Campaign, visible: boolean) {
    setSavingId(c.id)
    try {
      const draft = drafts[c.id] ?? toDraft(c)
      const body: Record<string, unknown> = { is_active: visible }
      // Only push the editable text fields when revealing — avoids clobbering
      // an already-published campaign's fields with a stale draft if someone
      // re-opens this page later without having edited anything.
      if (visible) {
        body.description = draft.description.trim() || null
        body.industry = draft.industry.trim() || null
        body.call_type = draft.call_type.trim() || null
        body.payout_type = draft.payout_type.trim() || null
      }
      const res = await fetch(`/api/campaigns/${c.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        toast({ title: 'Could not save', description: data?.error, variant: 'destructive' })
        return
      }
      setCampaigns((prev) => prev.map((x) => (x.id === c.id ? { ...x, ...data.campaign } : x)))
      toast({ title: visible ? `${c.name} is now visible on the vendor portal` : `${c.name} hidden from the vendor portal` })
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div>
      <PageHeader
        title="Active Campaigns"
        description="New campaigns synced from Moja start hidden from vendors. Review each one here, fill in what's missing, then show it on the portal — nothing reaches vendors until you do."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      />

      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
        </div>
      ) : (
        <>
          <div className="mt-4">
            <button
              type="button"
              className="text-sm text-muted-foreground hover:text-foreground underline underline-offset-2"
              onClick={() => setShowPublished((v) => !v)}
            >
              {showPublished ? 'Hide' : 'Show'} the {published.length} campaign{published.length === 1 ? '' : 's'} already on the portal
            </button>
            {showPublished && (
              <div className="mt-3 space-y-2">
                {published.map((c) => (
                  <Card key={c.id}>
                    <CardContent className="p-3 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="font-medium truncate">{c.name}</span>
                        <span className="text-sm text-muted-foreground">${c.payout}</span>
                        {c.moja_live ? (
                          <Badge variant="outline" className="text-green-700 border-green-300 gap-1">
                            <CheckCircle2 className="h-3 w-3" /> Live on Moja
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground gap-1">
                            <XCircle className="h-3 w-3" /> Not live on Moja
                          </Badge>
                        )}
                      </div>
                      <Button size="sm" variant="outline" onClick={() => void setVisibility(c, false)} disabled={savingId === c.id}>
                        {savingId === c.id ? <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" /> : <EyeOff className="h-3.5 w-3.5 mr-2" />}
                        Hide
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>

          {pending.length > 0 && (
            <p className="text-sm font-medium text-muted-foreground mt-6 mb-2">Needs review before going live</p>
          )}
          <div className="space-y-3">
            {pending.length === 0 ? (
          <p className="text-sm text-muted-foreground py-10 text-center">
            Nothing waiting for review — every synced campaign is either already on the portal or hidden on purpose.
          </p>
        ) : (
          pending.map((c) => {
            const d = drafts[c.id] ?? toDraft(c)
            const ready = readyToShow(d)
            return (
              <Card key={c.id} className="border-amber-200">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{c.name}</span>
                      <span className="text-sm text-muted-foreground">${c.payout}</span>
                      {c.moja_live ? (
                        <Badge variant="outline" className="text-green-700 border-green-300 gap-1">
                          <CheckCircle2 className="h-3 w-3" /> Live on Moja
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground gap-1">
                          <XCircle className="h-3 w-3" /> Not live on Moja
                        </Badge>
                      )}
                    </div>
                    <Button
                      size="sm"
                      onClick={() => void setVisibility(c, true)}
                      disabled={savingId === c.id || !ready}
                      title={ready ? undefined : 'Set a payout type first — required before vendors can apply for this.'}
                    >
                      {savingId === c.id ? <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" /> : <Eye className="h-3.5 w-3.5 mr-2" />}
                      Show on Portal
                    </Button>
                  </div>

                  {!ready && (
                    <p className="text-xs text-amber-700 flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5" /> Set a payout type below before showing this — otherwise vendor applications for it can never be approved.
                    </p>
                  )}

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Industry</Label>
                      <Input
                        className="h-8 text-sm"
                        value={d.industry}
                        onChange={(e) => updateDraft(c.id, { industry: e.target.value })}
                        placeholder="e.g. Medicare"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Call type</Label>
                      <Input
                        className="h-8 text-sm"
                        value={d.call_type}
                        onChange={(e) => updateDraft(c.id, { call_type: e.target.value })}
                        placeholder="e.g. Inbound Calls"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Payout type *</Label>
                      <Input
                        className="h-8 text-sm"
                        value={d.payout_type}
                        onChange={(e) => updateDraft(c.id, { payout_type: e.target.value })}
                        placeholder="e.g. per_call"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Description (shown to vendors)</Label>
                    <Textarea
                      className="text-sm"
                      rows={2}
                      value={d.description}
                      onChange={(e) => updateDraft(c.id, { description: e.target.value })}
                      placeholder="What vendors see on the application page — write this before revealing, not Moja's raw name."
                    />
                  </div>
                </CardContent>
              </Card>
            )
          })
            )}
          </div>
        </>
      )}
    </div>
  )
}
