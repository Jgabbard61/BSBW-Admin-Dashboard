'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  FileText, ChevronDown, ChevronRight, Mail,
  Loader2, CheckCircle2, Clock, X, Save, Send, Receipt, DollarSign, Building2, Pencil,
  Ban, RotateCcw,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import {
  BuyerReport, BuyerBillingContact, BuyerInvoiceRecord, BuyerCallDetail,
  paymentMethodLabel,
  formatMoney, formatDuration, formatDate, formatDateTime,
} from '@/lib/billing-utils'

interface BuyerInvoicePanelProps {
  tdBuyerId: string // parent key (e.g. "CHM") — used for contacts + invoice records
  childBuyerIds: string[] // numeric TrackDrive buyer ids to pull calls for
  buyerName: string
  email?: string
  periodStart: string
  periodEnd: string
  paymentDueDate: string
  onDataChange?: () => void
}

export function BuyerInvoicePanel({
  tdBuyerId, childBuyerIds, buyerName, email = '', periodStart, periodEnd, paymentDueDate, onDataChange,
}: BuyerInvoicePanelProps) {
  // Stable key for the set of child buyer ids (used in fetch + effect deps)
  const childIdsKey = (childBuyerIds || []).join(',')
  // ── Report ──
  const [report, setReport] = useState<BuyerReport | null>(null)
  const [loadingReport, setLoadingReport] = useState(true)
  const [expandedOffers, setExpandedOffers] = useState<Set<string>>(new Set())

  // ── Billing contacts ──
  const [billingContacts, setBillingContacts] = useState<BuyerBillingContact[]>([])
  const [savingContact, setSavingContact] = useState(false)

  // ── Bill To billing entity (editable) ──
  const [billToCompany, setBillToCompany] = useState('')
  const [billToDetails, setBillToDetails] = useState('')
  const [editingBillTo, setEditingBillTo] = useState(false)
  const [savingBillTo, setSavingBillTo] = useState(false)
  const [billToDraftCompany, setBillToDraftCompany] = useState('')
  const [billToDraftDetails, setBillToDraftDetails] = useState('')

  // ── Invoice record / ledger ──
  const [invoiceRecord, setInvoiceRecord] = useState<BuyerInvoiceRecord | null>(null)
  const [alreadyPaid, setAlreadyPaid] = useState(0)
  const [ledgerTotalPaid, setLedgerTotalPaid] = useState<number | null>(null)
  const [paidPeriods, setPaidPeriods] = useState<BuyerInvoiceRecord[]>([])

  // ── Mark-paid form ──
  const [showPaidForm, setShowPaidForm] = useState(false)
  const [savingPayment, setSavingPayment] = useState(false)
  const [markingSent, setMarkingSent] = useState(false)
  const [paidMethod, setPaidMethod] = useState('wire')
  const [paidReference, setPaidReference] = useState('')
  const [paidDate, setPaidDate] = useState('')
  const [paidNotes, setPaidNotes] = useState('')

  // ── Email invoice ──
  const [sendingEmail, setSendingEmail] = useState(false)
  const [emailOverride, setEmailOverride] = useState('')
  const [showEmailConfirm, setShowEmailConfirm] = useState(false)

  // ── Load detailed report ──
  useEffect(() => {
    setLoadingReport(true)
    setReport(null)
    setExpandedOffers(new Set())
    const params = new URLSearchParams({ buyerIds: childIdsKey, parentKey: tdBuyerId, periodStart, periodEnd })
    fetch(`/api/billing/buyer-report?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) toast.error(data.error)
        else setReport(data)
      })
      .catch(() => toast.error('Failed to load detailed report'))
      .finally(() => setLoadingReport(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childIdsKey, tdBuyerId, periodStart, periodEnd])

  // ── Exclude / restore individual calls (disputed calls) ──
  const [excludeBusyId, setExcludeBusyId] = useState<string | null>(null)

  const refreshReport = async () => {
    const params = new URLSearchParams({ buyerIds: childIdsKey, parentKey: tdBuyerId, periodStart, periodEnd })
    const data = await fetch(`/api/billing/buyer-report?${params.toString()}`).then((r) => r.json())
    if (data.error) throw new Error(data.error)
    setReport(data)
    onDataChange?.()
  }

  const excludeCall = async (call: BuyerCallDetail, campaign: string) => {
    const reason = window.prompt(
      `Remove call from ${call.callerNumber || 'unknown caller'} ($${formatMoney(call.revenue)}) from this invoice?\n\nOptional reason:`,
      'Disputed by buyer',
    )
    if (reason === null) return
    setExcludeBusyId(String(call.id))
    try {
      const res = await fetch('/api/billing/buyer-exclusions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerId: tdBuyerId, periodStart, periodEnd, callId: call.id,
          callerNumber: call.callerNumber, campaign, amount: call.revenue, reason,
        }),
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      await refreshReport()
      toast.success(`Removed ${call.callerNumber || 'call'} from the invoice`)
    } catch (e: any) {
      toast.error(e?.message || 'Failed to exclude call')
    } finally {
      setExcludeBusyId(null)
    }
  }

  const restoreCall = async (exclusionId: string, callerNumber: string) => {
    setExcludeBusyId(exclusionId)
    try {
      const res = await fetch(`/api/billing/buyer-exclusions?id=${encodeURIComponent(exclusionId)}`, { method: 'DELETE' })
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      await refreshReport()
      toast.success(`Restored ${callerNumber || 'call'} to the invoice`)
    } catch (e: any) {
      toast.error(e?.message || 'Failed to restore call')
    } finally {
      setExcludeBusyId(null)
    }
  }

  // ── Load billing contacts ──
  useEffect(() => {
    fetch(`/api/billing/buyer-contacts?buyerId=${encodeURIComponent(tdBuyerId)}`)
      .then((r) => r.json())
      .then((data) => setBillingContacts(data.contacts || []))
      .catch(() => {})
  }, [tdBuyerId])

  // ── Load Bill To billing entity ──
  useEffect(() => {
    setEditingBillTo(false)
    fetch(`/api/billing/buyer-profile?buyerId=${encodeURIComponent(tdBuyerId)}`)
      .then((r) => r.json())
      .then((data) => {
        setBillToCompany(data?.profile?.company_name || '')
        setBillToDetails(data?.profile?.bill_to || '')
      })
      .catch(() => { setBillToCompany(''); setBillToDetails('') })
  }, [tdBuyerId])

  const startEditBillTo = () => {
    setBillToDraftCompany(billToCompany)
    setBillToDraftDetails(billToDetails)
    setEditingBillTo(true)
  }

  const saveBillTo = async () => {
    setSavingBillTo(true)
    try {
      const res = await fetch('/api/billing/buyer-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerId: tdBuyerId,
          companyName: billToDraftCompany,
          billTo: billToDraftDetails,
        }),
      })
      const data = await res.json()
      if (data.error) { toast.error(data.error); return }
      setBillToCompany(data?.profile?.company_name || '')
      setBillToDetails(data?.profile?.bill_to || '')
      setEditingBillTo(false)
      toast.success(`Billing details saved for ${buyerName}`)
    } catch { toast.error('Failed to save billing details') }
    finally { setSavingBillTo(false) }
  }

  // ── Load invoice record / ledger ──
  const loadInvoiceRecord = () => {
    const params = new URLSearchParams({ buyerId: tdBuyerId, periodStart, periodEnd })
    fetch(`/api/billing/buyer-invoices?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        setInvoiceRecord(data.record || null)
        setAlreadyPaid(Number(data.alreadyPaid) || 0)
        setLedgerTotalPaid(typeof data.totalPaid === 'number' ? data.totalPaid : null)
        setPaidPeriods(data.paidPeriods || [])
      })
      .catch(() => { setInvoiceRecord(null); setAlreadyPaid(0); setLedgerTotalPaid(null); setPaidPeriods([]) })
  }

  useEffect(() => {
    loadInvoiceRecord()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tdBuyerId, periodStart, periodEnd])

  // ── Ledger math ──
  const exactPaid = invoiceRecord?.status === 'paid' ? Number(invoiceRecord.amount) || 0 : 0
  const totalPaid = ledgerTotalPaid ?? alreadyPaid + exactPaid
  const totalRevenue = report?.totalRevenue ?? 0
  const stillOwed = Math.max(0, Math.round((totalRevenue - totalPaid) * 100) / 100)
  const fullySettled = totalPaid > 0 && stillOwed <= 0.005
  const partiallyPaid = totalPaid > 0 && !fullySettled
  const invoiceSent = !!invoiceRecord?.sent_at
  const periodLabel = `${formatDate(periodStart)} – ${formatDate(periodEnd)}`

  // ── Offer expand/collapse ──
  const toggleOffer = (offer: string) => {
    setExpandedOffers((prev) => {
      const next = new Set(prev)
      if (next.has(offer)) next.delete(offer)
      else next.add(offer)
      return next
    })
  }

  const expandAll = () => {
    if (!report) return
    if (expandedOffers.size === report.campaignBreakdown.length) setExpandedOffers(new Set())
    else setExpandedOffers(new Set(report.campaignBreakdown.map((o) => o.campaign)))
  }

  // ── Email invoice ──
  const handleEmailInvoice = () => {
    if (!report) return
    const defaults = billingContacts.filter((c) => c.is_default).map((c) => c.email)
    const prefill = defaults.length > 0 ? defaults.join(', ') : (email || '')
    setEmailOverride(prefill)
    setShowEmailConfirm(true)
  }

  const addRecipient = (addr: string) => {
    setEmailOverride((prev) => {
      const list = prev.split(/[,;]/).map((e) => e.trim()).filter(Boolean)
      if (list.includes(addr)) return prev
      return [...list, addr].join(', ')
    })
  }

  const saveTypedRecipients = async () => {
    const list = emailOverride.split(/[,;]/).map((e) => e.trim()).filter(Boolean)
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const valid = list.filter((e) => emailRegex.test(e))
    if (valid.length === 0) { toast.error('Enter at least one valid email to save'); return }
    setSavingContact(true)
    try {
      const results = await Promise.all(
        valid.map((em) =>
          fetch(`/api/billing/buyer-contacts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ buyerId: tdBuyerId, email: em }),
          }).then((r) => r.json())
        )
      )
      const saved = results.filter((d) => d.contact).map((d) => d.contact as BuyerBillingContact)
      setBillingContacts((prev) => {
        const map = new Map(prev.map((c) => [c.email, c]))
        saved.forEach((c) => map.set(c.email, c))
        return Array.from(map.values())
      })
      toast.success(`Saved ${saved.length} contact${saved.length !== 1 ? 's' : ''} for ${buyerName}`)
    } catch { toast.error('Failed to save contacts') }
    finally { setSavingContact(false) }
  }

  const removeContact = async (contactId: string) => {
    try {
      await fetch(`/api/billing/buyer-contacts?contactId=${contactId}`, { method: 'DELETE' })
      setBillingContacts((prev) => prev.filter((c) => c.id !== contactId))
    } catch { toast.error('Failed to remove contact') }
  }

  const stampSent = async (markSent: boolean) => {
    try {
      await fetch('/api/billing/buyer-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerId: tdBuyerId, periodStart, periodEnd,
          fullAmount: totalRevenue, markSent,
        }),
      })
      loadInvoiceRecord()
      onDataChange?.()
    } catch { /* non-fatal */ }
  }

  const toggleMarkSent = async () => {
    setMarkingSent(true)
    try {
      await stampSent(!invoiceSent)
      toast.success(invoiceSent ? 'Invoice marked as not sent' : 'Invoice marked as sent')
    } finally { setMarkingSent(false) }
  }

  const sendEmailInvoice = async () => {
    if (!report) return
    const recipientEmail = emailOverride.trim().replace(/[,;]\s*$/, '')
    const recipientList = recipientEmail.split(/[,;]/).map((e) => e.trim()).filter((e) => e.length > 0)
    if (recipientList.length === 0) { toast.error('Please enter at least one recipient email address'); return }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const badEmails = recipientList.filter((e) => !emailRegex.test(e))
    if (badEmails.length > 0) { toast.error(`Invalid email address${badEmails.length > 1 ? 'es' : ''}: ${badEmails.join(', ')}`); return }
    setSendingEmail(true)
    setShowEmailConfirm(false)
    try {
      const res = await fetch('/api/billing/send-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerName,
          tdBuyerId,
          buyerEmail: recipientList.join(','),
          periodStart,
          periodEnd,
          dueDate: paymentDueDate,
          totalCalls: report.totalCalls,
          totalRevenue: report.totalRevenue,
          amountPaid: totalPaid,
          campaignBreakdown: report.campaignBreakdown,
        }),
      })
      const data = await res.json()
      if (data.error) { toast.error(data.error); return }
      toast.success(data.message || `Invoice sent to ${recipientList.length === 1 ? recipientList[0] : `${recipientList.length} recipients`}`)
      // Auto-stamp the invoice as sent so the overview reflects it
      await stampSent(true)
    } catch { toast.error('Failed to send invoice') }
    finally { setSendingEmail(false) }
  }

  // ── Mark-paid handlers ──
  const openPaidForm = () => {
    setPaidMethod(invoiceRecord?.paid_method || 'wire')
    setPaidReference(invoiceRecord?.paid_reference || '')
    setPaidDate(invoiceRecord?.paid_at ? new Date(invoiceRecord.paid_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0])
    setPaidNotes(invoiceRecord?.notes || '')
    setShowPaidForm(true)
  }

  const savePayment = async (status: 'paid' | 'unpaid') => {
    if (!report) return
    setSavingPayment(true)
    try {
      const res = await fetch('/api/billing/buyer-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerId: tdBuyerId,
          periodStart,
          periodEnd,
          fullAmount: report.totalRevenue,
          status,
          paidMethod: status === 'paid' ? paidMethod : null,
          paidReference: status === 'paid' ? paidReference : null,
          paidAt: status === 'paid' ? paidDate : null,
          notes: paidNotes,
        }),
      })
      const data = await res.json()
      if (data.error) { toast.error(data.error); return }
      setShowPaidForm(false)
      toast.success(status === 'paid' ? 'Invoice recorded as paid' : 'Invoice marked as unpaid')
      loadInvoiceRecord()
      onDataChange?.()
    } catch { toast.error('Failed to update payment status') }
    finally { setSavingPayment(false) }
  }

  // ── Loading state ──
  if (loadingReport) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-primary mr-2" />
        <span className="text-sm text-muted-foreground">Loading invoice detail for {buyerName}…</span>
      </div>
    )
  }

  if (!report) {
    return (
      <div className="text-center py-6 text-sm text-muted-foreground">
        No detailed report data available for this period.
      </div>
    )
  }

  // ──────── RENDER ────────
  return (
    <div className="space-y-4 mt-3">
      {/* ── Summary Cards ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-l-4 border-l-emerald-500">
          <CardContent className="pt-5 pb-5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Total Invoice</p>
            <p className="text-2xl font-semibold font-display tracking-tight mt-1">${formatMoney(report.totalRevenue)}</p>
            <p className="text-xs text-muted-foreground mt-1">Amount the buyer owes</p>
          </CardContent>
        </Card>
        <Card className={cn('border-l-4', stillOwed <= 0.005 && totalPaid > 0 ? 'border-l-emerald-500' : 'border-l-red-500')}>
          <CardContent className="pt-5 pb-5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Balance Due</p>
            <p className={cn('text-2xl font-semibold font-display tracking-tight mt-1', stillOwed > 0.005 ? 'text-red-600' : 'text-emerald-600')}>${formatMoney(stillOwed)}</p>
            <p className="text-xs text-muted-foreground mt-1">{totalPaid > 0 ? `$${formatMoney(totalPaid)} collected` : 'Nothing collected yet'}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5 pb-5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Billable Calls</p>
            <p className="text-2xl font-semibold font-display tracking-tight mt-1">{report.totalCalls}</p>
            <p className="text-xs text-muted-foreground mt-1">Across {report.campaignBreakdown.length} offer{report.campaignBreakdown.length !== 1 ? 's' : ''}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5 pb-5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Payment Due</p>
            <p className="text-2xl font-semibold font-display tracking-tight mt-1">{formatDate(paymentDueDate)}</p>
            <p className="text-xs text-muted-foreground mt-1">Monthly, Net 30</p>
          </CardContent>
        </Card>
      </div>

      {/* ── Invoice Status ── */}
      <Card className={cn('border-l-4', fullySettled ? 'border-l-emerald-500' : partiallyPaid ? 'border-l-blue-500' : 'border-l-amber-500')}>
        <CardContent className="pt-5 pb-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              {fullySettled ? <CheckCircle2 className="h-8 w-8 text-emerald-500 shrink-0" /> : partiallyPaid ? <Receipt className="h-8 w-8 text-blue-500 shrink-0" /> : <Clock className="h-8 w-8 text-amber-500 shrink-0" />}
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold">Invoice Status</span>
                  <Badge className={fullySettled ? 'bg-emerald-500 hover:bg-emerald-500 text-white' : partiallyPaid ? 'bg-blue-500 hover:bg-blue-500 text-white' : 'bg-amber-500 hover:bg-amber-500 text-white'}>
                    {fullySettled ? 'Paid in Full' : partiallyPaid ? 'Partially Paid' : 'Unpaid'}
                  </Badge>
                  {invoiceSent ? (
                    <Badge variant="outline" className="gap-1 text-emerald-600 border-emerald-200 bg-emerald-50">
                      <Send className="h-3 w-3" /> Invoice Sent
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="gap-1 text-muted-foreground">
                      <Mail className="h-3 w-3" /> Not Sent
                    </Badge>
                  )}
                </div>
                <div className="text-sm mt-1.5 space-y-0.5">
                  <p className="text-muted-foreground">Invoice total for {periodLabel}: <span className="font-mono font-medium text-foreground">${formatMoney(totalRevenue)}</span></p>
                  {totalPaid > 0 && <p className="text-emerald-600">Collected: <span className="font-mono font-medium">${formatMoney(totalPaid)}</span></p>}
                  {!fullySettled && <p className="text-foreground font-medium">Still owed: <span className="font-mono text-red-600">${formatMoney(stillOwed)}</span></p>}
                  {invoiceSent && invoiceRecord?.sent_at && (
                    <p className="text-xs text-muted-foreground">Invoice emailed {formatDateTime(invoiceRecord.sent_at)}</p>
                  )}
                </div>
                {invoiceRecord?.status === 'paid' && (
                  <p className="text-xs text-muted-foreground mt-1.5">
                    This period recorded ${formatMoney(exactPaid)} paid {invoiceRecord.paid_at ? formatDate(invoiceRecord.paid_at) : ''}
                    {invoiceRecord.paid_method ? ` via ${paymentMethodLabel(invoiceRecord.paid_method)}` : ''}
                    {invoiceRecord.paid_reference ? ` · Ref: ${invoiceRecord.paid_reference}` : ''}
                  </p>
                )}
                {invoiceRecord?.notes && <p className="text-xs text-muted-foreground mt-1">Note: {invoiceRecord.notes}</p>}
                {paidPeriods.length > 0 && (
                  <div className="mt-2 rounded-lg border bg-muted/30 px-3 py-2">
                    <p className="text-xs font-medium text-muted-foreground mb-1">Earlier payments within this range</p>
                    <ul className="space-y-0.5">
                      {paidPeriods.map((p) => (
                        <li key={p.id} className="text-xs flex items-center justify-between gap-3">
                          <span className="text-muted-foreground">{formatDate(p.period_start)} – {formatDate(p.period_end)}{p.paid_method ? ` · ${paymentMethodLabel(p.paid_method)}` : ''}</span>
                          <span className="font-mono text-emerald-600">${formatMoney(Number(p.amount) || 0)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-2 shrink-0">
              {fullySettled ? (
                <>
                  {invoiceRecord?.status === 'paid' && <Button variant="outline" size="sm" onClick={openPaidForm}>Edit Payment</Button>}
                  {exactPaid > 0 && <Button variant="ghost" size="sm" onClick={() => savePayment('unpaid')} disabled={savingPayment}>Mark Unpaid</Button>}
                </>
              ) : (
                <>
                  <Button size="sm" onClick={openPaidForm} className="bg-emerald-600 hover:bg-emerald-700">
                    <CheckCircle2 className="h-4 w-4 mr-2" /> {partiallyPaid ? `Collect $${formatMoney(stillOwed)}` : 'Mark as Paid'}
                  </Button>
                  {invoiceRecord?.status === 'paid' && <Button variant="ghost" size="sm" onClick={() => savePayment('unpaid')} disabled={savingPayment}>Mark Unpaid</Button>}
                </>
              )}
              <Button variant="outline" size="sm" onClick={toggleMarkSent} disabled={markingSent}>
                {markingSent ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
                {invoiceSent ? 'Mark Not Sent' : 'Mark Sent'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Offer Breakdown ── */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileText className="h-5 w-5 text-primary" /> Billable Calls by Offer
              <span className="text-sm font-normal text-muted-foreground">{buyerName} · {periodLabel}</span>
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={expandAll}>
              {expandedOffers.size === report.campaignBreakdown.length ? 'Collapse All' : 'Expand All'}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {report.campaignBreakdown.map((offer) => (
              <div key={offer.campaign} className="border rounded-lg">
                <button
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-muted/50 transition-colors text-left"
                  onClick={() => toggleOffer(offer.campaign)}
                >
                  <div className="flex items-center gap-3">
                    {expandedOffers.has(offer.campaign) ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                    <div>
                      <span className="font-medium">{offer.campaign}</span>
                      <span className="text-sm text-muted-foreground ml-2">{offer.calls} call{offer.calls !== 1 ? 's' : ''}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-6 text-sm">
                    <div className="text-right"><span className="text-muted-foreground">Avg Duration:</span> <span className="font-mono">{formatDuration(offer.avgDuration)}</span></div>
                    <div className="text-right"><span className="text-muted-foreground">Avg:</span> <span className="font-mono">${formatMoney(offer.avgRevenue)}</span></div>
                    <div className="text-right min-w-[100px]"><span className="font-semibold font-mono text-emerald-600">${formatMoney(offer.revenue)}</span></div>
                  </div>
                </button>
                {expandedOffers.has(offer.campaign) && (
                  <div className="border-t px-4 py-2">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-muted-foreground">
                          <th className="pb-2 font-medium">Date</th>
                          <th className="pb-2 font-medium">Caller ID</th>
                          <th className="pb-2 font-medium">City</th>
                          <th className="pb-2 font-medium text-right">Duration</th>
                          <th className="pb-2 font-medium text-right">Amount</th>
                          <th className="pb-2 w-10" />
                        </tr>
                      </thead>
                      <tbody>
                        {offer.callDetails.map((call) => (
                          <tr key={call.id} className="border-t border-dashed hover:bg-muted/30">
                            <td className="py-1.5 font-mono text-xs">{formatDateTime(call.date)}</td>
                            <td className="py-1.5 font-mono text-xs">{call.callerNumber}</td>
                            <td className="py-1.5 text-xs">{call.city}</td>
                            <td className="py-1.5 text-right font-mono text-xs">{formatDuration(call.duration)}</td>
                            <td className="py-1.5 text-right font-mono text-xs font-medium text-emerald-600">${formatMoney(call.revenue)}</td>
                            <td className="py-1.5 text-right">
                              <button
                                type="button"
                                title="Remove this call from the invoice"
                                onClick={() => excludeCall(call, offer.campaign)}
                                disabled={excludeBusyId !== null}
                                className="inline-flex items-center justify-center h-6 w-6 rounded text-muted-foreground hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                              >
                                {excludeBusyId === String(call.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
            <div className="flex items-center justify-between px-4 py-3 bg-muted/50 rounded-lg font-semibold">
              <span>Total ({report.totalCalls} calls)</span>
              <span className="font-mono text-emerald-600 text-lg">${formatMoney(report.totalRevenue)}</span>
            </div>
            {(report.excludedCalls?.length ?? 0) > 0 && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/60 dark:bg-amber-950/20 dark:border-amber-900 px-4 py-3">
                <p className="text-sm font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <Ban className="h-4 w-4" /> Excluded from this invoice ({report.excludedCalls!.length})
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">Not counted in the total, PDF or email. Still converted in TrackDrive.</p>
                <table className="w-full text-sm mt-2">
                  <tbody>
                    {report.excludedCalls!.map((ex) => (
                      <tr key={ex.exclusionId} className="border-t border-dashed border-amber-200 dark:border-amber-900">
                        <td className="py-1.5 font-mono text-xs">{formatDateTime(ex.date)}</td>
                        <td className="py-1.5 font-mono text-xs">{ex.callerNumber}</td>
                        <td className="py-1.5 text-xs">{ex.campaign}</td>
                        <td className="py-1.5 text-xs text-muted-foreground">{ex.reason || ''}</td>
                        <td className="py-1.5 text-right font-mono text-xs">{formatDuration(ex.duration)}</td>
                        <td className="py-1.5 text-right font-mono text-xs line-through text-muted-foreground">${formatMoney(ex.revenue)}</td>
                        <td className="py-1.5 text-right">
                          <Button
                            variant="ghost" size="sm" className="h-7 px-2 text-xs"
                            onClick={() => restoreCall(ex.exclusionId, ex.callerNumber)}
                            disabled={excludeBusyId !== null}
                          >
                            {excludeBusyId === ex.exclusionId ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5 mr-1" />}
                            Restore
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Bill To (editable billing entity) ── */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Building2 className="h-5 w-5 text-primary mt-0.5 shrink-0" />
              <div>
                <h3 className="font-semibold text-lg leading-none">Bill To</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  The legal billing entity shown at the top of {buyerName}&apos;s invoice email and PDF.
                </p>
              </div>
            </div>
            {!editingBillTo && (
              <Button size="sm" variant="outline" onClick={startEditBillTo} className="shrink-0">
                <Pencil className="h-4 w-4 mr-2" />
                {billToCompany || billToDetails ? 'Edit' : 'Add details'}
              </Button>
            )}
          </div>

          {editingBillTo ? (
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Company / Entity name</label>
                <input
                  type="text"
                  value={billToDraftCompany}
                  onChange={(e) => setBillToDraftCompany(e.target.value)}
                  placeholder="e.g. IDSR B.V."
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 bg-background"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Billing details (one per line)</label>
                <textarea
                  value={billToDraftDetails}
                  onChange={(e) => setBillToDraftDetails(e.target.value)}
                  rows={6}
                  placeholder={'VAT nr: NL863252734B01\nCOC nr: 84543531\nStreet address\nPostal code & city\nCountry'}
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-500 bg-background"
                />
                <p className="text-xs text-muted-foreground mt-1">Add tax IDs (VAT, COC, EIN), street address, and country — each on its own line. Leave everything blank to remove the Bill To block.</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={saveBillTo} disabled={savingBillTo}>
                  {savingBillTo ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                  {savingBillTo ? 'Saving...' : 'Save'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditingBillTo(false)} disabled={savingBillTo}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div className="mt-4">
              {(billToCompany || billToDetails) ? (
                <div className="rounded-lg border bg-muted/30 px-4 py-3">
                  {billToCompany && <p className="font-semibold text-sm">{billToCompany}</p>}
                  {billToDetails && (
                    <p className="text-sm text-muted-foreground whitespace-pre-line mt-0.5 leading-relaxed">{billToDetails}</p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground italic">
                  No billing entity set. This buyer&apos;s invoice will not show a Bill To block. Click “Add details” to set one.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Buyer Invoice Statement ── */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-semibold text-lg">Buyer Invoice</h3>
              {totalPaid > 0 ? (
                <p className="text-sm text-muted-foreground mt-1">
                  Email {buyerName}{email ? ` (${email})` : ''} an invoice of their billable calls for {periodLabel}.
                  Of the <span className="font-semibold text-foreground">${formatMoney(totalRevenue)}</span> invoice total,{' '}
                  <span className="font-semibold text-emerald-600">${formatMoney(totalPaid)}</span> was already collected, leaving a balance of{' '}
                  <span className="font-semibold text-red-600">${formatMoney(stillOwed)}</span> due by {formatDate(paymentDueDate)}.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground mt-1">
                  Email {buyerName}{email ? ` (${email})` : ''} an invoice of their billable calls for {periodLabel}.
                  Payment of <span className="font-semibold text-foreground">${formatMoney(report.totalRevenue)}</span> is due by {formatDate(paymentDueDate)}.
                  The email includes every billable call per offer and a downloadable CSV.
                </p>
              )}
            </div>
            <div className="flex gap-2 shrink-0">
              <Button size="sm" onClick={handleEmailInvoice} disabled={sendingEmail}>
                {sendingEmail ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Mail className="h-4 w-4 mr-2" />}
                {sendingEmail ? 'Sending…' : invoiceSent ? 'Resend Invoice' : 'Email Invoice'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ══════ MODALS ══════ */}

      {/* Email Confirmation Dialog */}
      {showEmailConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowEmailConfirm(false)}>
          <div className="bg-background rounded-xl shadow-xl border p-6 w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold mb-1">Send Invoice</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Send an invoice for <strong>{buyerName}</strong> ({periodLabel}) with all billable calls per offer to:
            </p>
            <input
              type="text"
              value={emailOverride}
              onChange={(e) => setEmailOverride(e.target.value)}
              placeholder="buyer@email.com, accounting@email.com"
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 bg-background"
            />
            <p className="text-xs text-muted-foreground mt-1">Send to multiple people (CC) by separating emails with a comma.</p>
            <div className="mt-3">
              {billingContacts.length > 0 && (
                <div className="mb-2">
                  <p className="text-xs font-medium text-muted-foreground mb-1">Saved contacts (click to add)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {billingContacts.map((c) => (
                      <span key={c.id} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 pl-2.5 pr-1 py-1 text-xs">
                        <button type="button" className="hover:text-primary" onClick={() => addRecipient(c.email)}>{c.email}</button>
                        <button type="button" className="rounded-full hover:bg-muted p-0.5" onClick={() => removeContact(c.id)} title="Remove saved contact">
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <button type="button" onClick={saveTypedRecipients} disabled={savingContact} className="text-xs text-primary hover:underline inline-flex items-center gap-1 disabled:opacity-50">
                <Save className="h-3 w-3" /> Save these email(s) for next time
              </button>
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              Total: <strong>${formatMoney(report.totalRevenue)}</strong> · {report.totalCalls} calls · Due: {formatDate(paymentDueDate)}
            </p>
            {totalPaid > 0 && (
              <p className="text-xs text-blue-600 mt-1">
                ${formatMoney(totalPaid)} of this period was already collected — the invoice shows the ${formatMoney(report.totalRevenue)} total, the payments received and a balance due of ${formatMoney(stillOwed)}.
              </p>
            )}
            <div className="flex justify-end gap-2 mt-5">
              <Button variant="outline" size="sm" onClick={() => setShowEmailConfirm(false)}>Cancel</Button>
              <Button size="sm" onClick={sendEmailInvoice}>
                <Mail className="h-4 w-4 mr-2" /> Send Invoice
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Mark as Paid Dialog */}
      {showPaidForm && report && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowPaidForm(false)}>
          <div className="bg-background rounded-xl shadow-xl border p-6 w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold mb-1">Record Payment</h3>
            <p className="text-sm text-muted-foreground mb-4">
              Recording a payment of <strong className="text-foreground">${formatMoney(stillOwed)}</strong> from <strong>{buyerName}</strong> for {periodLabel}.
              {totalPaid > 0 && (
                <span className="block mt-1 text-xs">${formatMoney(totalPaid)} of the ${formatMoney(totalRevenue)} total was already collected, so only the remaining balance is recorded here.</span>
              )}
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-sm font-medium mb-1 block">Payment Method</label>
                <select value={paidMethod} onChange={(e) => setPaidMethod(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-violet-500">
                  <option value="wire">Wire Transfer</option>
                  <option value="ach">ACH</option>
                  <option value="paypal">PayPal</option>
                  <option value="zelle">Zelle</option>
                  <option value="check">Check</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">Payment Date</label>
                <input type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} className="w-full border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-violet-500" />
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">Reference / Confirmation # <span className="text-muted-foreground font-normal">(optional)</span></label>
                <input type="text" value={paidReference} onChange={(e) => setPaidReference(e.target.value)} placeholder="e.g. Wire #12345" className="w-full border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-violet-500" />
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">Notes <span className="text-muted-foreground font-normal">(optional)</span></label>
                <textarea value={paidNotes} onChange={(e) => setPaidNotes(e.target.value)} rows={2} className="w-full border rounded-lg px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-violet-500 resize-none" />
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <Button variant="outline" size="sm" onClick={() => setShowPaidForm(false)}>Cancel</Button>
              <Button size="sm" onClick={() => savePayment('paid')} disabled={savingPayment} className="bg-emerald-600 hover:bg-emerald-700">
                {savingPayment ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
                Save Payment
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
