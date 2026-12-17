'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { StatusBadge } from '@/components/ad-checker/status-badge'
import { cn } from '@/lib/utils'
import { Plus, Upload, RefreshCw, Loader2, Megaphone } from 'lucide-react'

export interface PublisherRow {
  id: string
  name: string
  companyName: string | null
  domain: string | null
  metaStatus: 'ACTIVE' | 'NOT_DETECTED' | 'CHECK_FAILED' | null
  metaAdCount: number | null
  metaError: string | null
  metaConsecutiveWeeks: number
  googleStatus: 'ACTIVE' | 'NOT_DETECTED' | 'CHECK_FAILED' | null
  googleAdCount: number | null
  googleError: string | null
  googleConsecutiveWeeks: number
  lastCheckedAt: string | Date | null
}

interface CreditStatus {
  ok: boolean
  configured: boolean
  label: string
  remaining?: number
  total?: number
  message?: string
}

const EMPTY_FORM = {
  name: '',
  companyName: '',
  website: '',
  domain: '',
  facebookPageUrl: '',
  facebookPageId: '',
  instagramUrl: '',
  googleAdvertiserId: '',
  notes: '',
}

type StatusFilter = 'all' | 'active' | 'not_detected' | 'failed'

function fmtDate(d: string | Date | null) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function AdCheckerContent({
  initialRows,
  lastRunAt,
}: {
  initialRows: PublisherRow[]
  lastRunAt: string | null
}) {
  const [rows, setRows] = useState(initialRows)
  const [lastRun, setLastRun] = useState(lastRunAt)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const [credits, setCredits] = useState<{ scrapeCreators: CreditStatus; serpApi: CreditStatus } | null>(null)

  const [running, setRunning] = useState(false)

  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)

  const [importOpen, setImportOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    fetch('/api/ad-checker/credits')
      .then((r) => r.json())
      .then((d) => setCredits(d))
      .catch(() => { /* credits are non-critical */ })
  }, [])

  const refreshPublishers = async () => {
    const res = await fetch('/api/ad-checker/publishers')
    if (!res.ok) return
    const data = await res.json()
    const nextRows: PublisherRow[] = (data.publishers ?? []).map((p: any) => {
      const meta = p.adChecks?.find((c: any) => c.platform === 'META')
      const google = p.adChecks?.find((c: any) => c.platform === 'GOOGLE')
      return {
        id: p.id,
        name: p.name,
        companyName: p.companyName,
        domain: p.domain,
        metaStatus: meta?.status ?? null,
        metaAdCount: meta?.adCount ?? null,
        metaError: meta?.error ?? null,
        metaConsecutiveWeeks: p.activitySnapshot?.metaConsecutiveWeeks ?? 0,
        googleStatus: google?.status ?? null,
        googleAdCount: google?.adCount ?? null,
        googleError: google?.error ?? null,
        googleConsecutiveWeeks: p.activitySnapshot?.googleConsecutiveWeeks ?? 0,
        lastCheckedAt: meta?.checkedAt ?? google?.checkedAt ?? null,
      }
    })
    setRows(nextRows)
  }

  const activeCount = rows.filter((r) => r.metaStatus === 'ACTIVE' || r.googleStatus === 'ACTIVE').length
  const bothCount = rows.filter((r) => r.metaStatus === 'ACTIVE' && r.googleStatus === 'ACTIVE').length
  const failedCount = rows.filter((r) => r.metaStatus === 'CHECK_FAILED' || r.googleStatus === 'CHECK_FAILED').length

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      const isActive = r.metaStatus === 'ACTIVE' || r.googleStatus === 'ACTIVE'
      const isFailed = r.metaStatus === 'CHECK_FAILED' || r.googleStatus === 'CHECK_FAILED'
      const isNotDetected = !isActive && !isFailed
      if (statusFilter === 'active' && !isActive) return false
      if (statusFilter === 'not_detected' && !isNotDetected) return false
      if (statusFilter === 'failed' && !isFailed) return false
      return true
    })
  }, [rows, statusFilter])

  const runChecksNow = async () => {
    setRunning(true)
    try {
      const res = await fetch('/api/ad-checker/checks/run', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Run failed')
      toast.success(`Checked ${data.summary?.publishersChecked ?? 0} publisher(s)`)
      setLastRun(new Date().toISOString())
      await refreshPublishers()
    } catch (e: any) {
      toast.error(e.message || 'Run failed')
    } finally {
      setRunning(false)
    }
  }

  const openAddDialog = () => {
    setForm(EMPTY_FORM)
    setAddOpen(true)
  }

  const saveNewPublisher = async () => {
    if (!form.name.trim()) { toast.error('Publisher name is required'); return }
    setSaving(true)
    try {
      const payload: Record<string, string> = {}
      for (const [k, v] of Object.entries(form)) if (v.trim()) payload[k] = v.trim()
      const res = await fetch('/api/ad-checker/publishers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(JSON.stringify(data.error) || 'Failed to add publisher')
      toast.success('Publisher added')
      setAddOpen(false)
      await refreshPublishers()
    } catch (e: any) {
      toast.error(e.message || 'Failed to add publisher')
    } finally {
      setSaving(false)
    }
  }

  const runImport = async () => {
    if (!importFile) { toast.error('Choose a CSV file'); return }
    setImporting(true)
    try {
      const form = new FormData()
      form.append('file', importFile)
      const res = await fetch('/api/ad-checker/publishers/import', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Import failed')
      const r = data.results
      toast.success(`Created ${r.created}, updated ${r.updated}${r.skipped.length ? `, skipped ${r.skipped.length}` : ''}`)
      setImportOpen(false)
      setImportFile(null)
      await refreshPublishers()
    } catch (e: any) {
      toast.error(e.message || 'Import failed')
    } finally {
      setImporting(false)
    }
  }

  const creditChip = (c: CreditStatus | undefined) => {
    if (!c) return null
    if (!c.configured) return null
    return (
      <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
        <span className="font-medium">{c.label}</span>
        {c.ok ? (
          <span className="text-muted-foreground">
            {c.remaining ?? '—'}{c.total ? ` / ${c.total}` : ''} remaining
          </span>
        ) : (
          <span className="text-red-600 text-xs">{c.message ?? 'unavailable'}</span>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ad Checker"
        description={`${rows.length} onboarded publisher${rows.length === 1 ? '' : 's'} · evidence of active paid advertising on Meta and Google, checked weekly`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4 mr-1.5" /> Import CSV
            </Button>
            <Button variant="outline" size="sm" onClick={openAddDialog}>
              <Plus className="h-4 w-4 mr-1.5" /> Add Publisher
            </Button>
            <Button size="sm" onClick={runChecksNow} disabled={running}>
              {running ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-1.5" />}
              {running ? 'Running checks…' : 'Run checks now'}
            </Button>
          </>
        }
      />

      {credits && (credits.scrapeCreators.configured || credits.serpApi.configured) && (
        <div className="flex flex-wrap gap-2">
          {creditChip(credits.scrapeCreators)}
          {creditChip(credits.serpApi)}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card><CardContent className="p-4">
          <div className="text-2xl font-semibold">{activeCount}</div>
          <div className="text-xs text-muted-foreground mt-1">Active somewhere</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-2xl font-semibold">{bothCount}</div>
          <div className="text-xs text-muted-foreground mt-1">Active on both</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-2xl font-semibold">{failedCount}</div>
          <div className="text-xs text-muted-foreground mt-1">Checks failed</div>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <div className="text-2xl font-semibold">{lastRun ? new Date(lastRun).toLocaleDateString('en-US', { timeZone: 'UTC' }) : '—'}</div>
          <div className="text-xs text-muted-foreground mt-1">Last run</div>
        </CardContent></Card>
      </div>

      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'All'],
          ['active', 'Currently active'],
          ['not_detected', 'No ads detected'],
          ['failed', 'Check failed'],
        ] as [StatusFilter, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setStatusFilter(key)}
            className={cn(
              'inline-flex items-center rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
              statusFilter === key ? 'bg-primary text-primary-foreground border-primary' : 'bg-white hover:bg-muted'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="h-12 w-12 rounded-xl bg-muted flex items-center justify-center mb-3">
                <Megaphone className="h-6 w-6 text-muted-foreground" />
              </div>
              <p className="font-medium">No publishers yet</p>
              <p className="text-sm text-muted-foreground mt-1">Add one or import a CSV to get started.</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Publisher</TableHead>
                  <TableHead>Meta</TableHead>
                  <TableHead>Google</TableHead>
                  <TableHead>Consecutive weeks</TableHead>
                  <TableHead>Last checked</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link href={`/ad-checker/${r.id}`} className="font-medium text-primary hover:underline">
                        {r.name}
                      </Link>
                      <div className="text-xs text-muted-foreground">{r.domain ?? r.companyName ?? ''}</div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.metaStatus} count={r.metaAdCount} />
                      {r.metaStatus === 'CHECK_FAILED' && r.metaError && (
                        <div className="text-[11px] text-muted-foreground mt-1 max-w-[220px] truncate" title={r.metaError}>
                          {r.metaError}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.googleStatus} count={r.googleAdCount} />
                      {r.googleStatus === 'CHECK_FAILED' && r.googleError && (
                        <div className="text-[11px] text-muted-foreground mt-1 max-w-[220px] truncate" title={r.googleError}>
                          {r.googleError}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      Meta: {r.metaConsecutiveWeeks} · Google: {r.googleConsecutiveWeeks}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{fmtDate(r.lastCheckedAt)}</TableCell>
                  </TableRow>
                ))}
                {filtered.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground py-10">
                      No publishers match this filter.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Add Publisher dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add Publisher</DialogTitle></DialogHeader>
          <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
            <div>
              <Label htmlFor="ap-name">Publisher name *</Label>
              <Input id="ap-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-company">Company name</Label>
              <Input id="ap-company" value={form.companyName} onChange={(e) => setForm((f) => ({ ...f, companyName: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-website">Website</Label>
              <Input id="ap-website" placeholder="https://..." value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-domain">Domain</Label>
              <Input id="ap-domain" placeholder="example.com" value={form.domain} onChange={(e) => setForm((f) => ({ ...f, domain: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-fb-url">Facebook page URL</Label>
              <Input id="ap-fb-url" value={form.facebookPageUrl} onChange={(e) => setForm((f) => ({ ...f, facebookPageUrl: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-fb-id">Facebook page ID</Label>
              <Input id="ap-fb-id" value={form.facebookPageId} onChange={(e) => setForm((f) => ({ ...f, facebookPageId: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-ig">Instagram URL</Label>
              <Input id="ap-ig" value={form.instagramUrl} onChange={(e) => setForm((f) => ({ ...f, instagramUrl: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-gid">Google advertiser ID</Label>
              <Input id="ap-gid" placeholder="AR..." value={form.googleAdvertiserId} onChange={(e) => setForm((f) => ({ ...f, googleAdvertiserId: e.target.value }))} />
            </div>
            <div>
              <Label htmlFor="ap-notes">Notes</Label>
              <Textarea id="ap-notes" rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={saveNewPublisher} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Plus className="h-4 w-4 mr-1.5" />} Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import CSV dialog */}
      <Dialog open={importOpen} onOpenChange={(o) => !importing && setImportOpen(o)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Import Publishers via CSV</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Columns (case-insensitive, only name required): name, company name, website, domain,
              facebook page url, facebook page id, instagram url, google advertiser id, notes.
            </p>
            <Input type="file" accept=".csv" onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)} disabled={importing}>Cancel</Button>
            <Button onClick={runImport} disabled={importing || !importFile}>
              {importing ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Upload className="h-4 w-4 mr-1.5" />} Import
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
