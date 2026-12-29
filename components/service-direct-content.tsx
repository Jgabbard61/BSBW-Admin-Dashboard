'use client'

import { useEffect, useState, useCallback } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { Loader2, PhoneCall, RefreshCw, CheckCircle2, Eye, Download, Settings2 } from 'lucide-react'
import type { ServiceDirectCallCheck } from '@/lib/types'

const STATUS_LABEL: Record<string, string> = {
  mismatch_pending: 'Mismatch — ready to apply',
  ambiguous: 'Ambiguous match',
  no_sd_data: 'Waiting on ServiceDirect',
  match: 'Already agrees',
  corrected: 'Corrected',
}

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  mismatch_pending: 'destructive',
  ambiguous: 'outline',
  no_sd_data: 'secondary',
  match: 'secondary',
  corrected: 'default',
}

function money(n: number | null) {
  if (n == null) return '—'
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })
}

function fmtDateTime(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  } catch {
    return iso
  }
}

function toCsv(rows: ServiceDirectCallCheck[]): string {
  const headers = [
    'call_time', 'phone_number', 'campaign', 'status',
    'moja_duration_sec', 'sd_duration_sec',
    'moja_revenue_paid_out', 'proposed_revenue_paid_out',
    'moja_publisher_paid_out', 'proposed_publisher_paid_out',
    'sd_payout_outcome', 'sd_reason_short', 'sd_reason_detail', 'note',
  ]
  const escape = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = [headers.join(',')]
  for (const r of rows) {
    lines.push(
      [
        r.call_time, r.phone_number, r.moja_campaign_name, r.status,
        r.moja_duration_sec, r.sd_duration_sec,
        r.moja_revenue_paid_out, r.proposed_revenue_paid_out,
        r.moja_publisher_paid_out, r.proposed_publisher_paid_out,
        r.sd_payout_outcome, r.sd_reason_short, r.sd_reason_detail, r.note,
      ].map(escape).join(',')
    )
  }
  return lines.join('\n')
}

export function ServiceDirectContent() {
  const { toast } = useToast()
  const [rows, setRows] = useState<ServiceDirectCallCheck[]>([])
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({})
  const [statusFilter, setStatusFilter] = useState('default')
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [applyingId, setApplyingId] = useState<string | null>(null)
  const [viewing, setViewing] = useState<ServiceDirectCallCheck | null>(null)

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [tokenPreview, setTokenPreview] = useState<string | null>(null)
  const [hasToken, setHasToken] = useState(false)
  const [autoApply, setAutoApply] = useState(false)
  const [lastRun, setLastRun] = useState<any>(null)
  const [savingSettings, setSavingSettings] = useState(false)

  const loadChecks = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ limit: '2000' })
      if (statusFilter !== 'default') params.set('status', statusFilter)
      const res = await fetch(`/api/service-direct/checks?${params.toString()}`)
      const json = await res.json()
      setRows(json?.data ?? [])
      setStatusCounts(json?.statusCounts ?? {})
    } catch {
      toast({ title: 'Could not load ServiceDirect checks', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [statusFilter, toast])

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/service-direct/settings')
      const json = await res.json()
      setHasToken(!!json?.hasToken)
      setTokenPreview(json?.tokenPreview ?? null)
      setAutoApply(!!json?.autoApply)
      setLastRun(json?.lastRun ?? null)
    } catch {
      // settings panel just stays at defaults; not worth a toast on page load
    }
  }, [])

  useEffect(() => { loadChecks() }, [loadChecks])
  useEffect(() => { loadSettings() }, [loadSettings])

  async function runNow() {
    setRunning(true)
    try {
      const res = await fetch('/api/service-direct/reconcile', { method: 'POST' })
      const json = await res.json()
      if (json?.ok) {
        toast({
          title: 'Reconciliation complete',
          description: `${json.mismatchesFound} mismatch(es) found, ${json.corrected} auto-corrected.`,
        })
      } else {
        toast({ title: 'Reconciliation failed', description: json?.error ?? 'Unknown error', variant: 'destructive' })
      }
      loadChecks()
      loadSettings()
    } catch {
      toast({ title: 'Reconciliation failed', variant: 'destructive' })
    } finally {
      setRunning(false)
    }
  }

  async function apply(id: string) {
    setApplyingId(id)
    try {
      const res = await fetch(`/api/service-direct/checks/${id}/apply`, { method: 'POST' })
      const json = await res.json()
      if (json?.ok) {
        toast({ title: 'Correction applied to Moja' })
      } else {
        toast({ title: 'Could not apply correction', description: json?.error, variant: 'destructive' })
      }
      loadChecks()
    } catch {
      toast({ title: 'Could not apply correction', variant: 'destructive' })
    } finally {
      setApplyingId(null)
    }
  }

  async function saveSettings() {
    setSavingSettings(true)
    try {
      const body: any = { autoApply }
      if (tokenInput.trim()) body.token = tokenInput.trim()
      const res = await fetch('/api/service-direct/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.ok) {
        toast({ title: 'Settings saved' })
        setTokenInput('')
        loadSettings()
      } else {
        toast({ title: 'Could not save settings', variant: 'destructive' })
      }
    } catch {
      toast({ title: 'Could not save settings', variant: 'destructive' })
    } finally {
      setSavingSettings(false)
    }
  }

  function exportCsv() {
    const csv = toCsv(rows)
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `service-direct-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="ServiceDirect Reconciliation"
        description="Compares Moja's conversion/payout status for ServiceDirect calls against ServiceDirect's own billable determination, and flags or fixes mismatches."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              <Settings2 className="h-3.5 w-3.5 mr-1.5" /> Settings
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={rows.length === 0}>
              <Download className="h-3.5 w-3.5 mr-1.5" /> Export CSV
            </Button>
            <Button size="sm" onClick={runNow} disabled={running || !hasToken}>
              {running ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1.5" />}
              Run Now
            </Button>
          </div>
        }
      />

      {!hasToken && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="py-4 text-sm text-destructive">
            No ServiceDirect API token configured yet — open Settings and paste one in before this can run.
          </CardContent>
        </Card>
      )}

      {lastRun?.ok === false && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="py-4 text-sm text-destructive">
            Last run ({fmtDateTime(lastRun.at)}) failed: {lastRun.error}
            {String(lastRun.error ?? '').toLowerCase().includes('expired') && ' — paste a fresh token in Settings.'}
          </CardContent>
        </Card>
      )}

      <div className="flex items-center gap-2">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[260px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">Needs attention (mismatches + ambiguous)</SelectItem>
            <SelectItem value="mismatch_pending">Mismatch — ready to apply ({statusCounts.mismatch_pending ?? 0})</SelectItem>
            <SelectItem value="ambiguous">Ambiguous ({statusCounts.ambiguous ?? 0})</SelectItem>
            <SelectItem value="corrected">Corrected ({statusCounts.corrected ?? 0})</SelectItem>
            <SelectItem value="match">Already agrees ({statusCounts.match ?? 0})</SelectItem>
            <SelectItem value="no_sd_data">Waiting on ServiceDirect ({statusCounts.no_sd_data ?? 0})</SelectItem>
            <SelectItem value="all">All</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
              <PhoneCall className="h-8 w-8 mb-2 opacity-50" />
              Nothing here right now.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Call Time</TableHead>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Duration (Moja / SD)</TableHead>
                  <TableHead>Moja $</TableHead>
                  <TableHead>Proposed $</TableHead>
                  <TableHead>ServiceDirect Reason</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-sm">{fmtDateTime(r.call_time)}</TableCell>
                    <TableCell className="max-w-[160px] truncate text-sm">{r.moja_campaign_name ?? '—'}</TableCell>
                    <TableCell className="text-sm">
                      {r.moja_duration_sec ?? '—'}s / {r.sd_duration_sec ?? '—'}s
                    </TableCell>
                    <TableCell className="text-sm">{money(r.moja_revenue_paid_out)}</TableCell>
                    <TableCell className="text-sm">
                      {r.proposed_revenue_paid_out != null ? money(r.proposed_revenue_paid_out) : '—'}
                    </TableCell>
                    <TableCell className="max-w-[220px] truncate text-sm text-muted-foreground">
                      {r.sd_reason_short ?? '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[r.status] ?? 'outline'}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right space-x-2">
                      <Button size="sm" variant="ghost" onClick={() => setViewing(r)}>
                        <Eye className="h-3.5 w-3.5 mr-1.5" /> View
                      </Button>
                      {r.status === 'mismatch_pending' && (
                        <Button size="sm" variant="outline" disabled={applyingId === r.id} onClick={() => apply(r.id)}>
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" /> Fix on Moja
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{viewing?.phone_number ?? 'Call details'}</DialogTitle>
            <DialogDescription>{viewing ? fmtDateTime(viewing.call_time) : ''}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div><span className="text-muted-foreground">ServiceDirect outcome:</span> {viewing?.sd_payout_outcome ?? '—'}</div>
            <div><span className="text-muted-foreground">ServiceDirect reason:</span> {viewing?.sd_reason_short ?? '—'}</div>
            <div>
              <span className="text-muted-foreground block mb-1">ServiceDirect AI analysis:</span>
              <div className="border rounded-md p-3 bg-muted/30">{viewing?.sd_reason_detail ?? '—'}</div>
            </div>
            {viewing?.note && (
              <div>
                <span className="text-muted-foreground block mb-1">Note:</span>
                <div className="border rounded-md p-3 bg-muted/30">{viewing.note}</div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>ServiceDirect Reconciliation Settings</DialogTitle>
            <DialogDescription>
              The ServiceDirect token expires roughly every 7 days (their login requires 2FA and blocks
              automated sign-in, so it can't be refreshed on its own). When Run Now starts failing with an
              &quot;expired&quot; error, grab a fresh one from the browser and paste it here.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">API Token</CardTitle>
                <CardDescription>
                  {hasToken ? `Currently set (ends in ${tokenPreview}).` : 'Not set yet.'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Input
                  type="password"
                  placeholder="Paste a fresh Bearer token here"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                />
              </CardContent>
            </Card>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label className="text-sm font-medium">Auto-apply corrections</Label>
                <p className="text-xs text-muted-foreground">
                  Off: every mismatch is only proposed — you click Fix on Moja. On: the next time you
                  press Run Now, high-confidence corrections are written to Moja automatically.
                </p>
              </div>
              <Switch checked={autoApply} onCheckedChange={setAutoApply} />
            </div>

            <p className="text-xs text-muted-foreground">
              Each run scans month-to-date — the 1st of the current month through today — so a call is
              re-checked on every run until ServiceDirect's own reporting catches up.
            </p>

            {lastRun && (
              <p className="text-xs text-muted-foreground">
                Last run: {fmtDateTime(lastRun.at)} — {lastRun.ok ? 'succeeded' : `failed: ${lastRun.error}`}
              </p>
            )}

            <Button className="w-full" onClick={saveSettings} disabled={savingSettings}>
              {savingSettings && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              Save Settings
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
