'use client'

import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '@/components/layouts/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Search, KeyRound, Copy } from 'lucide-react'
import { VendorProfile } from '@/lib/types'
import { toast } from 'sonner'

export function VendorPortalAccessContent() {
  const [vendors, setVendors] = useState<VendorProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [resendTarget, setResendTarget] = useState<VendorProfile | null>(null)

  const fetchVendors = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ limit: '200' })
      if (search) params.set('search', search)
      const res = await fetch(`/api/vendors?${params.toString()}`)
      const data = await res.json()
      setVendors(data?.vendors ?? [])
    } catch {
      toast.error('Failed to load vendors')
    }
    setLoading(false)
  }, [search])

  useEffect(() => { fetchVendors() }, [fetchVendors])

  const sendCredentials = useCallback(async (vendor: VendorProfile, force: boolean, skipEmail: boolean = false) => {
    setSendingId(vendor.id)
    try {
      const res = await fetch(`/api/vendors/${vendor.id}/send-portal-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force, skipEmail }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data?.error || 'Failed to send credentials')
        return
      }
      setVendors((prev) => prev.map((v) => (v.id === vendor.id ? { ...v, portal_invited_at: new Date().toISOString() } : v)))
      if (data.sent) {
        toast.success(`Credentials emailed to ${data.email}`)
      } else if (skipEmail) {
        toast.success(`Password generated for ${data.email} — not emailed.`, {
          duration: 30000,
          action: {
            label: 'Copy password',
            onClick: () => navigator.clipboard?.writeText(data.password),
          },
        })
      } else {
        toast.error(`Password generated but the email failed to send (${data.sendError || 'unknown error'}). Copy it below and send manually.`, {
          duration: 30000,
          action: {
            label: 'Copy password',
            onClick: () => navigator.clipboard?.writeText(data.password),
          },
        })
      }
    } catch {
      toast.error('Failed to send credentials')
    }
    setSendingId(null)
    setResendTarget(null)
  }, [])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vendor Portal Access"
        description="Issue or resend vendor portal logins. New IOs provision access automatically — this is for vendors who signed before that existed, or who need a password reset."
      />

      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="Search by company, contact, or email..."
          value={search}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>

      <Card>
        <CardContent className="pt-4 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Portal Access</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Loading…</TableCell></TableRow>}
              {!loading && vendors.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">No vendors found</TableCell></TableRow>}
              {vendors.map((v: any) => {
                const hasAccess = Boolean(v.password_hash)
                return (
                  <TableRow key={v.id}>
                    <TableCell className="font-medium">{v.company_name}</TableCell>
                    <TableCell>{v.email}</TableCell>
                    <TableCell>
                      <Badge variant={v.status === 'active' ? 'default' : 'secondary'}>{v.status}</Badge>
                    </TableCell>
                    <TableCell>
                      {hasAccess ? (
                        <Badge className="bg-green-100 text-green-800">
                          Sent {v.portal_invited_at ? new Date(v.portal_invited_at).toLocaleDateString() : ''}
                        </Badge>
                      ) : (
                        <Badge variant="outline">Not sent</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right space-x-2 whitespace-nowrap">
                      {hasAccess ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={sendingId === v.id}
                          onClick={() => setResendTarget(v)}
                        >
                          <KeyRound className="h-3 w-3 mr-1" /> Resend
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            disabled={sendingId === v.id}
                            onClick={() => sendCredentials(v, false)}
                          >
                            <KeyRound className="h-3 w-3 mr-1" /> Send Credentials
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={sendingId === v.id}
                            title="Generate a password for testing without emailing the vendor"
                            onClick={() => sendCredentials(v, false, true)}
                          >
                            Generate only
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!resendTarget} onOpenChange={(open: boolean) => !open && setResendTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Resend credentials?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This generates a brand-new password for <strong>{resendTarget?.company_name}</strong> and invalidates their
            current one. Only do this if they've lost access — they'll need the new password to log in again.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setResendTarget(null)}>Cancel</Button>
            <Button
              disabled={sendingId === resendTarget?.id}
              onClick={() => resendTarget && sendCredentials(resendTarget, true)}
            >
              <Copy className="h-3 w-3 mr-1" /> Confirm Resend
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
