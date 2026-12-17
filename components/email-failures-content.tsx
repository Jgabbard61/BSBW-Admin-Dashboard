'use client'

import { useEffect, useState, useCallback } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { MailWarning, RefreshCw, CheckCircle2, Loader2, Eye } from 'lucide-react'
import { EmailFailureLog } from '@/lib/types'

const ALL = '__all__'

function fmtDateTime(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    })
  } catch {
    return iso
  }
}

export function EmailFailuresContent() {
  const { toast } = useToast()
  const [logs, setLogs] = useState<EmailFailureLog[]>([])
  const [unresolvedCount, setUnresolvedCount] = useState(0)
  const [filter, setFilter] = useState<'false' | 'true' | typeof ALL>('false')
  const [loading, setLoading] = useState(true)
  const [actingId, setActingId] = useState<string | null>(null)
  const [viewing, setViewing] = useState<EmailFailureLog | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ limit: '100' })
      if (filter !== ALL) params.set('resolved', filter)
      const res = await fetch(`/api/email-failures?${params.toString()}`)
      const json = await res.json()
      setLogs(json?.data ?? [])
      setUnresolvedCount(json?.unresolvedCount ?? 0)
    } catch {
      toast({ title: 'Could not load failed emails', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }, [filter, toast])

  useEffect(() => {
    load()
  }, [load])

  async function resend(id: string) {
    setActingId(id)
    try {
      const res = await fetch(`/api/email-failures/${id}/resend`, { method: 'POST' })
      const json = await res.json()
      if (json?.success) {
        toast({ title: 'Email resent successfully' })
      } else {
        toast({ title: 'Resend failed', description: json?.error ?? 'Unknown error', variant: 'destructive' })
      }
      load()
    } catch {
      toast({ title: 'Resend failed', variant: 'destructive' })
    } finally {
      setActingId(null)
    }
  }

  async function markResolved(id: string) {
    setActingId(id)
    try {
      await fetch(`/api/email-failures/${id}/resolve`, { method: 'POST' })
      toast({ title: 'Marked as resolved' })
      load()
    } catch {
      toast({ title: 'Could not mark resolved', variant: 'destructive' })
    } finally {
      setActingId(null)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Failed Emails"
        description="Vendor-facing emails that failed to send, logged automatically so they can be reviewed and resent."
        actions={
          <Select value={filter} onValueChange={(v) => setFilter(v as any)}>
            <SelectTrigger className="w-[180px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="false">Unresolved{unresolvedCount ? ` (${unresolvedCount})` : ''}</SelectItem>
              <SelectItem value="true">Resolved</SelectItem>
              <SelectItem value={ALL}>All</SelectItem>
            </SelectContent>
          </Select>
        }
      />

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading...
            </div>
          ) : logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
              <MailWarning className="h-8 w-8 mb-2 opacity-50" />
              No failed emails here.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Attempts</TableHead>
                  <TableHead>Last Attempt</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-medium">{log.recipient}</TableCell>
                    <TableCell className="max-w-[240px] truncate">{log.subject}</TableCell>
                    <TableCell>
                      {log.email_type ? <Badge variant="outline">{log.email_type}</Badge> : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="max-w-[260px] truncate text-sm text-muted-foreground">
                      {log.throttled && <Badge variant="destructive" className="mr-2">throttled</Badge>}
                      {log.error_message ?? '—'}
                    </TableCell>
                    <TableCell>{log.attempts}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{fmtDateTime(log.last_attempt)}</TableCell>
                    <TableCell>
                      {log.resolved ? (
                        <Badge variant="secondary">Resolved</Badge>
                      ) : (
                        <Badge variant="destructive">Unresolved</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right space-x-2">
                      <Button size="sm" variant="ghost" onClick={() => setViewing(log)}>
                        <Eye className="h-3.5 w-3.5 mr-1.5" /> View
                      </Button>
                      {!log.resolved && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={actingId === log.id}
                            onClick={() => resend(log.id)}
                          >
                            <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Resend
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={actingId === log.id}
                            onClick={() => markResolved(log.id)}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" /> Mark Resolved
                          </Button>
                        </>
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
            <DialogTitle>{viewing?.subject}</DialogTitle>
            <DialogDescription>
              To: {viewing?.recipient}
              {viewing?.email_type ? ` · ${viewing.email_type}` : ''}
              {viewing ? ` · ${fmtDateTime(viewing.last_attempt)}` : ''}
            </DialogDescription>
          </DialogHeader>
          {/* This is the exact body that failed to send — for a verification-code
           * email specifically, the code itself is embedded in this HTML, so this is
           * also the fastest way to read a code out manually (phone/chat) and let a
           * vendor finish signing when the email channel itself is down. */}
          <div
            className="border rounded-md p-4 text-sm bg-muted/30"
            dangerouslySetInnerHTML={{ __html: viewing?.body ?? '' }}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
