'use client'

import { useEffect, useState, useCallback } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Search, Eye, ExternalLink, ChevronLeft, ChevronRight, AlertTriangle, FileText, UserCheck, UserX, ShieldAlert, ShieldOff, RotateCw } from 'lucide-react'
import { CallRecord } from '@/lib/types'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

function formatDuration(seconds: number): string {
  const m = Math.floor((seconds ?? 0) / 60)
  const s = (seconds ?? 0) % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

// identity_check is written by qa-backend's IdentityVerificationService into
// qa_analysis.raw_ai_response.identity_check (see that module's types.ts for the
// exact shape: outcome/claimed_first_name/claimed_last_name/best_match_name/etc).
// Null/undefined whenever that service hasn't run for this call yet.
interface IdentityCheck {
  outcome: 'match' | 'mismatch' | 'no_record' | 'not_checked' | 'error'
  claimed_first_name: string | null
  claimed_last_name: string | null
  best_match_name: string | null
  // Additional, stricter signal: does the location the caller stated on the call match
  // the registered address on file? Independent of the name outcome above.
  address_check?: 'match' | 'mismatch' | 'not_checked'
  claimed_address?: string | null
  registered_address?: string | null
}

function getIdentityCheck(call: CallRecord): IdentityCheck | null {
  return (call as any)?.qa_analysis?.raw_ai_response?.identity_check ?? null
}

function IdentityCheckCell({ call }: { call: CallRecord }) {
  const check = getIdentityCheck(call)
  const name = [check?.claimed_first_name, check?.claimed_last_name].filter(Boolean).join(' ')

  if (!check) {
    return <span className="text-xs text-muted-foreground">—</span>
  }

  const nameNode = name ? (
    <div className="text-xs font-medium">{name}</div>
  ) : (
    <div className="text-xs text-muted-foreground">No name captured</div>
  )

  let outcomeNode: React.ReactNode
  switch (check.outcome) {
    case 'match':
      outcomeNode = (
        <span className="flex items-center gap-1 text-green-700 text-xs">
          <UserCheck className="h-3 w-3" /> Verified — matched
        </span>
      )
      break
    case 'mismatch':
      outcomeNode = (
        <span className="flex items-center gap-1 text-red-600 text-xs font-medium">
          <UserX className="h-3 w-3" /> Mismatch{check.best_match_name ? ` (on file: ${check.best_match_name})` : ''}
        </span>
      )
      break
    case 'no_record':
      outcomeNode = (
        <span className="flex items-center gap-1 text-amber-600 text-xs">
          <ShieldAlert className="h-3 w-3" /> No record (inconclusive)
        </span>
      )
      break
    case 'error':
      outcomeNode = (
        <span className="flex items-center gap-1 text-orange-600 text-xs">
          <ShieldAlert className="h-3 w-3" /> Check failed (not a fraud signal)
        </span>
      )
      break
    default:
      outcomeNode = (
        <span className="flex items-center gap-1 text-muted-foreground text-xs">
          <ShieldOff className="h-3 w-3" /> Not triggered
        </span>
      )
  }

  return (
    <div className="space-y-0.5">
      {nameNode}
      {outcomeNode}
    </div>
  )
}

function AddressCheckCell({ call }: { call: CallRecord }) {
  const check = getIdentityCheck(call)

  if (!check || check.address_check === undefined) {
    return <span className="text-xs text-muted-foreground">—</span>
  }

  const addressNode = check.claimed_address ? (
    <div className="text-xs font-medium">{check.claimed_address}</div>
  ) : (
    <div className="text-xs text-muted-foreground">No address captured</div>
  )

  let outcomeNode: React.ReactNode
  switch (check.address_check) {
    case 'match':
      outcomeNode = (
        <span className="flex items-center gap-1 text-green-700 text-xs">
          <UserCheck className="h-3 w-3" /> Matched{check.registered_address ? ` (on file: ${check.registered_address})` : ''}
        </span>
      )
      break
    case 'mismatch':
      outcomeNode = (
        <span className="flex items-center gap-1 text-orange-600 text-xs font-medium">
          <ShieldAlert className="h-3 w-3" /> Mismatch{check.registered_address ? ` (on file: ${check.registered_address})` : ''}
        </span>
      )
      break
    default:
      outcomeNode = (
        <span className="flex items-center gap-1 text-muted-foreground text-xs">
          <ShieldOff className="h-3 w-3" /> Not triggered
        </span>
      )
  }

  return (
    <div className="space-y-0.5">
      {addressNode}
      {outcomeNode}
    </div>
  )
}

export function CallQAContent() {
  const [calls, setCalls] = useState<CallRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [flaggedOnly, setFlaggedOnly] = useState(false)
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [total, setTotal] = useState(0)
  const [viewCall, setViewCall] = useState<CallRecord | null>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [mojaCallLogId, setMojaCallLogId] = useState('')
  const [reprocessingMoja, setReprocessingMoja] = useState(false)
  const [confirmingFlagId, setConfirmingFlagId] = useState<string | null>(null)
  const [transcriptCall, setTranscriptCall] = useState<CallRecord | null>(null)

  const fetchCalls = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search) params.set('search', search)
      if (flaggedOnly) params.set('flagged', 'true')
      if (dateFrom) params.set('date_from', dateFrom)
      if (dateTo) params.set('date_to', dateTo)
      params.set('page', String(page))
      const res = await fetch(`/api/calls?${params.toString()}`)
      const data = await res.json()
      setCalls(data?.calls ?? [])
      setTotalPages(data?.pages ?? 1)
      setTotal(data?.total ?? 0)
    } catch {
      toast.error('Failed to load calls')
    }
    setLoading(false)
  }, [search, flaggedOnly, dateFrom, dateTo, page])

  useEffect(() => { fetchCalls() }, [fetchCalls])

  const retryCall = useCallback(async (callId: string) => {
    setRetryingId(callId)
    try {
      const res = await fetch(`/api/calls/${callId}/retry`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data?.error || 'Failed to retry call')
        return
      }
      toast.success('Call re-queued — refresh in a moment to see the result')
      await fetchCalls()
    } catch {
      toast.error('Failed to retry call')
    }
    setRetryingId(null)
  }, [fetchCalls])

  const reprocessMojaCall = useCallback(async () => {
    const id = mojaCallLogId.trim()
    if (!id) return
    setReprocessingMoja(true)
    try {
      const res = await fetch(`/api/calls/reprocess-moja/${encodeURIComponent(id)}`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data?.error || 'Failed to reprocess call')
        return
      }
      if (data?.skipped) {
        toast.info(`Not reprocessed: ${data.skipped}`)
      } else {
        toast.success('Call found in Moja and queued for QA — refresh in a moment to see the result')
        setMojaCallLogId('')
        await fetchCalls()
      }
    } catch {
      toast.error('Failed to reprocess call')
    }
    setReprocessingMoja(false)
  }, [mojaCallLogId, fetchCalls])

  const toggleFlagConfirm = useCallback(async (callId: string, confirmed: boolean) => {
    setConfirmingFlagId(callId)
    try {
      const res = await fetch(`/api/calls/${callId}/flag`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data?.error || 'Failed to update flag')
        return
      }
      const patchFlags = (c: CallRecord) =>
        c.id === callId ? { ...c, flags: c.flags.map((f) => ({ ...f, vendor_confirmed: confirmed })) } : c
      setCalls((prev) => prev.map(patchFlags))
      setViewCall((prev) => (prev ? patchFlags(prev) : prev))
      toast.success(confirmed ? 'Flag confirmed — now visible on vendor portal' : 'Flag un-confirmed')
    } catch {
      toast.error('Failed to update flag')
    }
    setConfirmingFlagId(null)
  }, [])

  return (
    <div className="space-y-6">
      <PageHeader title="Call QA Logs" description={`Browse and filter analyzed calls (${total} total)`} />

      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by caller ID, vendor, buyer, or campaign..."
              value={search}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setSearch(e.target.value); setPage(1) }}
              className="pl-10"
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="flagged" checked={flaggedOnly} onCheckedChange={(v: boolean) => { setFlaggedOnly(v); setPage(1) }} />
            <Label htmlFor="flagged" className="text-sm">Flagged only</Label>
          </div>
        </div>
        <div className="flex gap-3">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">From</Label>
            <Input type="date" value={dateFrom} onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setDateFrom(e.target.value); setPage(1) }} className="w-[160px]" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">To</Label>
            <Input type="date" value={dateTo} onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setDateTo(e.target.value); setPage(1) }} className="w-[160px]" />
          </div>
        </div>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
            <div className="flex-1 space-y-1">
              <Label htmlFor="moja-reprocess" className="text-xs text-muted-foreground">
                Reprocess by Moja call ID (for calls missed entirely — never reached this dashboard)
              </Label>
              <Input
                id="moja-reprocess"
                placeholder="e.g. 7077ea75-7e71-1240-e78e-069b81cb98a1"
                value={mojaCallLogId}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMojaCallLogId(e.target.value)}
                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') reprocessMojaCall() }}
              />
            </div>
            <Button onClick={reprocessMojaCall} disabled={reprocessingMoja || !mojaCallLogId.trim()}>
              <RotateCw className={cn('h-4 w-4 mr-1.5', reprocessingMoja && 'animate-spin')} />
              Reprocess
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date & Time</TableHead>
                <TableHead>Caller ID</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Campaign</TableHead>
                <TableHead>Duration</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Flagged</TableHead>
                <TableHead>Confidence</TableHead>
                <TableHead>Identity Check</TableHead>
                <TableHead>Address Check</TableHead>
                <TableHead>Recording</TableHead>
                <TableHead className="w-[60px]">View</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                Array.from({ length: 5 }).map((_: any, i: number) => (
                  <TableRow key={i}>
                    {Array.from({ length: 12 }).map((__: any, j: number) => (
                      <TableCell key={j}><div className="h-4 animate-pulse bg-muted rounded w-16" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : (calls?.length ?? 0) === 0 ? (
                <TableRow>
                  <TableCell colSpan={12} className="text-center py-8 text-muted-foreground">No calls found</TableCell>
                </TableRow>
              ) : (
                (calls ?? []).map((call: CallRecord) => (
                  <TableRow key={call?.id} className={cn('hover:bg-muted/50', call?.qa_analysis?.is_flagged ? 'bg-red-50/50' : '')}>
                    <TableCell className="text-xs whitespace-nowrap">{call?.created_at ? new Date(call.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' ' + new Date(call.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }) : '—'}</TableCell>
                    <TableCell className="font-mono text-xs">{call?.caller_number ?? '—'}</TableCell>
                    <TableCell className="text-sm">{call?.affiliate?.name ?? '—'}</TableCell>
                    <TableCell className="text-sm">{call?.campaign_name ?? '—'}</TableCell>
                    <TableCell className="font-mono text-sm">{formatDuration(call?.duration ?? 0)}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn('text-xs capitalize', call?.status === 'error' ? 'border-red-300 text-red-700' : '')}
                        title={call?.status === 'error' ? call?.error_reason ?? undefined : undefined}
                      >
                        {call?.status}
                      </Badge>
                      {call?.status === 'error' && call?.error_reason && (
                        <div className="text-[10px] text-red-600 mt-0.5 max-w-[180px] truncate" title={call.error_reason}>
                          {call.error_reason}
                        </div>
                      )}
                      {call?.status === 'error' && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 mt-1 text-xs"
                          disabled={retryingId === call.id}
                          onClick={() => retryCall(call.id)}
                        >
                          <RotateCw className={cn('h-3 w-3 mr-1', retryingId === call.id ? 'animate-spin' : '')} />
                          Retry
                        </Button>
                      )}
                    </TableCell>
                    <TableCell>
                      {call?.qa_analysis?.is_flagged ? (
                        <span className="flex items-center gap-1 text-red-600 text-xs font-medium">
                          <AlertTriangle className="h-3 w-3" /> Yes
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">No</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {call?.qa_analysis ? (
                        <span className="font-mono text-xs">
                          {(call?.qa_analysis?.confidence_score ?? 0).toFixed(0)}%
                        </span>
                      ) : <span className="text-xs text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <IdentityCheckCell call={call} />
                    </TableCell>
                    <TableCell>
                      <AddressCheckCell call={call} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {call?.recording_url ? (
                          <a href={call.recording_url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline" title="Listen to recording">
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        ) : <span className="text-xs text-muted-foreground">—</span>}
                        {call?.transcript?.transcript_text && (
                          <Button variant="ghost" size="icon-sm" title="Show transcript" onClick={() => setTranscriptCall(call)}>
                            <FileText className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Button variant="ghost" size="icon-sm" onClick={() => setViewCall(call)}>
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}

      <Dialog open={!!viewCall} onOpenChange={(open: boolean) => { if (!open) setViewCall(null) }}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5" />
              Call Details: {viewCall?.caller_number ?? '—'}
            </DialogTitle>
          </DialogHeader>
          {viewCall && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div><span className="text-muted-foreground">Vendor:</span> <span className="font-medium">{viewCall?.affiliate?.name ?? '—'}</span></div>
                <div><span className="text-muted-foreground">Campaign:</span> <span className="font-medium">{viewCall?.campaign_name ?? '—'}</span></div>
                <div><span className="text-muted-foreground">Buyer:</span> <span className="font-medium">{viewCall?.buyer_name ?? '—'}</span></div>
                <div><span className="text-muted-foreground">Caller:</span> <span className="font-mono">{viewCall?.caller_number ?? '—'}</span></div>
                <div><span className="text-muted-foreground">Duration:</span> <span className="font-mono">{formatDuration(viewCall?.duration ?? 0)}</span></div>
                <div><span className="text-muted-foreground">Status:</span> <Badge variant="outline" className="text-xs capitalize">{viewCall?.status}</Badge></div>
              </div>

              {viewCall?.status === 'error' && (
                <div className="border-t pt-4">
                  <h4 className="font-medium text-sm mb-1 flex items-center gap-2 text-red-600">
                    <AlertTriangle className="h-4 w-4" /> Error Reason
                  </h4>
                  {viewCall?.error_reason && <p className="text-sm text-red-700 mb-2">{viewCall.error_reason}</p>}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={retryingId === viewCall.id}
                    onClick={() => retryCall(viewCall.id)}
                  >
                    <RotateCw className={cn('h-3 w-3 mr-1', retryingId === viewCall.id ? 'animate-spin' : '')} />
                    Retry Call
                  </Button>
                </div>
              )}

              {viewCall?.qa_analysis && (
                <div className="border-t pt-4">
                  <h4 className="font-medium text-sm mb-3 flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-primary" /> QA Analysis
                  </h4>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <span className="text-muted-foreground">Flagged:</span>{' '}
                      {viewCall.qa_analysis.is_flagged ? (
                        <Badge className="bg-red-100 text-red-800 text-xs">Yes</Badge>
                      ) : (
                        <Badge variant="outline" className="text-xs">No</Badge>
                      )}
                    </div>
                    <div><span className="text-muted-foreground">Confidence:</span> <span className="font-mono">{(viewCall?.qa_analysis?.confidence_score ?? 0).toFixed(1)}%</span></div>
                    <div><span className="text-muted-foreground">High Sensitivity:</span> <span>{viewCall?.qa_analysis?.high_sensitivity ? 'Yes' : 'No'}</span></div>
                  </div>
                  {viewCall?.qa_analysis?.is_flagged && (
                    <div className="mt-3 flex items-center gap-3 bg-amber-50 p-2 rounded">
                      <span className="text-xs text-muted-foreground">
                        This is a potential flag (AI-detected). Confirm it before it shows on the vendor portal:
                      </span>
                      {viewCall.flags?.[0]?.vendor_confirmed ? (
                        <>
                          <Badge className="bg-green-100 text-green-800 text-xs">Confirmed for vendor</Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={confirmingFlagId === viewCall.id}
                            onClick={() => toggleFlagConfirm(viewCall.id, false)}
                          >
                            Un-confirm
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          disabled={confirmingFlagId === viewCall.id}
                          onClick={() => toggleFlagConfirm(viewCall.id, true)}
                        >
                          Confirm for vendor portal
                        </Button>
                      )}
                    </div>
                  )}
                  {viewCall?.qa_analysis?.flag_reason && (
                    <div className="mt-3">
                      <p className="text-xs text-muted-foreground">Flag Reason:</p>
                      <p className="text-sm mt-1 bg-red-50 p-2 rounded">{viewCall.qa_analysis.flag_reason}</p>
                    </div>
                  )}
                  {(viewCall?.qa_analysis?.detected_triggers?.length ?? 0) > 0 && (
                    <div className="mt-3">
                      <p className="text-xs text-muted-foreground mb-1">Detected Triggers:</p>
                      <div className="flex flex-wrap gap-1">
                        {(viewCall?.qa_analysis?.detected_triggers ?? []).map((t: string, i: number) => (
                          <Badge key={i} variant="outline" className="text-xs">{t}</Badge>
                        ))}
                      </div>
                    </div>
                  )}
                  {viewCall?.qa_analysis?.ai_summary && (
                    <div className="mt-3">
                      <p className="text-xs text-muted-foreground">AI Summary:</p>
                      <p className="text-sm mt-1 bg-muted p-3 rounded-lg">{viewCall.qa_analysis.ai_summary}</p>
                    </div>
                  )}
                </div>
              )}

              {viewCall && getIdentityCheck(viewCall) && (
                <div className="border-t pt-4">
                  <h4 className="font-medium text-sm mb-3 flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-primary" /> Identity Check
                  </h4>
                  <IdentityCheckCell call={viewCall} />
                </div>
              )}

              {viewCall && getIdentityCheck(viewCall)?.address_check !== undefined && (
                <div className="border-t pt-4">
                  <h4 className="font-medium text-sm mb-3 flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-primary" /> Address Check
                  </h4>
                  <AddressCheckCell call={viewCall} />
                </div>
              )}

              {viewCall?.transcript && (
                <div className="border-t pt-4">
                  <h4 className="font-medium text-sm mb-2">Transcript</h4>
                  <pre className="text-xs bg-muted p-3 rounded-lg whitespace-pre-wrap max-h-48 overflow-y-auto">
                    {viewCall.transcript.transcript_text}
                  </pre>
                </div>
              )}

              {viewCall?.recording_url && (
                <div className="border-t pt-4">
                  <a href={viewCall.recording_url} target="_blank" rel="noopener noreferrer">
                    <Button variant="outline" size="sm" className="gap-2">
                      <ExternalLink className="h-4 w-4" /> Open Recording
                    </Button>
                  </a>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!transcriptCall} onOpenChange={(open: boolean) => { if (!open) setTranscriptCall(null) }}>
        <DialogContent className="max-w-xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4" /> Call Transcript
            </DialogTitle>
          </DialogHeader>
          <div className="text-sm text-muted-foreground mb-2">
            {transcriptCall?.affiliate?.name ?? '—'} &middot; {transcriptCall?.campaign_name ?? '—'} &middot; {transcriptCall?.caller_number ?? '—'}
          </div>
          <p className="text-sm whitespace-pre-wrap leading-relaxed">
            {transcriptCall?.transcript?.transcript_text}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  )
}