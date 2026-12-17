// Shared types and helpers for the billing section

export interface VendorOption {
  id: string | null
  td_source_id: string
  company_name: string
  contact_name: string
  email: string
  td_source_name: string | null
  status: string
  paused: boolean | null
  lastCallAt: string | null
  callsCount: number
  hasLocalProfile: boolean
}

export interface CallDetail {
  id: number | string
  date: string
  callerNumber: string
  city: string
  duration: number
  payout: number
  revenue: number
}

export interface OfferBreakdown {
  offer: string
  offerId: number | string
  calls: number
  payout: number
  revenue: number
  avgDuration: number
  avgPayout: number
  callDetails: CallDetail[]
}

export interface BillingReport {
  vendor: VendorOption | null
  tdSourceId: string
  periodStart: string
  periodEnd: string
  paymentDueDate: string
  totalCalls: number
  totalPayout: number
  totalRevenue: number
  margin: number
  offerBreakdown: OfferBreakdown[]
}

export interface AllVendorOffer {
  offer: string
  offerId: number | string
  calls: number
  payout: number
  revenue: number
  margin: number
}

export interface AllVendorRow {
  rowKey: string
  td_source_id: string
  vendorId: string | null
  company_name: string
  contact_name: string
  email: string
  td_source_name: string
  hasLocalProfile: boolean
  totalCalls: number
  totalPayout: number
  totalRevenue: number
  margin: number
  paid: number
  owed: number
  status: 'paid' | 'partial' | 'unpaid' | 'none'
  offerBreakdown: AllVendorOffer[]
}

export interface AllVendorsReport {
  periodStart: string
  periodEnd: string
  paymentDueDate: string
  totals: { totalCalls: number; totalPayout: number; totalRevenue: number; paid: number; owed: number; margin: number }
  vendorCount: number
  activeVendorCount: number
  vendors: AllVendorRow[]
}

export interface BillingContact {
  id: string
  vendor_id: string
  email: string
  label: string | null
  is_default: boolean
}

export interface PaymentRecord {
  id: string
  vendor_id: string
  period_start: string
  period_end: string
  amount: string | number
  status: string
  paid_at: string | null
  paid_method: string | null
  paid_reference: string | null
  notes: string | null
}

export interface PaymentMethod {
  id: string
  method_type: string
  label: string | null
  is_default: boolean
  mask: string | null
  created_at: string
  updated_at: string
}

export type PaymentDetails = Record<string, string>

export const METHOD_FIELDS: Record<string, { key: string; label: string; sensitive?: boolean; placeholder?: string }[]> = {
  wire: [
    { key: 'bank_name', label: 'Bank Name' },
    { key: 'account_name', label: 'Account Holder Name' },
    { key: 'account_type', label: 'Account Type', placeholder: 'Checking / Savings' },
    { key: 'routing_number', label: 'Routing / ABA Number', sensitive: true },
    { key: 'account_number', label: 'Account Number', sensitive: true },
    { key: 'swift_code', label: 'SWIFT / BIC (international)', placeholder: 'Optional' },
    { key: 'bank_address', label: 'Bank Address', placeholder: 'Optional' },
  ],
  ach: [
    { key: 'bank_name', label: 'Bank Name' },
    { key: 'account_name', label: 'Account Holder Name' },
    { key: 'account_type', label: 'Account Type', placeholder: 'Checking / Savings' },
    { key: 'routing_number', label: 'Routing / ABA Number', sensitive: true },
    { key: 'account_number', label: 'Account Number', sensitive: true },
  ],
  paypal: [{ key: 'paypal_email', label: 'PayPal Email' }],
  zelle: [{ key: 'zelle_handle', label: 'Zelle Email or Phone' }],
  check: [
    { key: 'payee_name', label: 'Make Check Payable To' },
    { key: 'mailing_address', label: 'Mailing Address' },
  ],
  other: [{ key: 'other_details', label: 'Payment Details' }],
}

export function formatMoney(amount: number): string {
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function paymentMethodLabel(method: string): string {
  const map: Record<string, string> = {
    wire: 'Wire Transfer',
    ach: 'ACH',
    paypal: 'PayPal',
    zelle: 'Zelle',
    check: 'Check',
    other: 'Other',
  }
  return map[method] || method
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
}

// Renders a raw billing_cycle value (e.g. "monthly_net30", "bi-weekly_net15",
// "weekly") as a clean, human-readable label ("Monthly Net 30"). Known values
// are mapped explicitly; anything else falls back to splitting on _ / - and
// title-casing each word. Returns "—" for null/undefined/empty.
export function formatBillingCycle(value?: string | null): string {
  if (!value) return '—'
  const known: Record<string, string> = {
    monthly_net30: 'Monthly Net 30',
    'monthly-net30': 'Monthly Net 30',
    monthly: 'Monthly',
    'bi-weekly_net15': 'Bi-Weekly Net 15',
    biweekly_net15: 'Bi-Weekly Net 15',
    'bi-weekly': 'Bi-Weekly',
    biweekly: 'Bi-Weekly',
    weekly: 'Weekly',
  }
  const key = value.trim().toLowerCase()
  if (known[key]) return known[key]
  return value
    .trim()
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

// Paid invoice records can describe the SAME payment twice: when billing moved
// from half-month to monthly periods, full-month records were saved with the
// same amount as an existing half-month record (e.g. Aug 1–31 and Aug 16–31,
// both $3,323.44). Summing both double counts what a buyer has paid. An
// overlapping record with an identical amount is treated as a duplicate and
// skipped; overlapping records with different amounts (a net top-up payment)
// are still counted.
export function dedupePaidRecords<T extends { period_start: Date; period_end: Date; amount: any }>(records: T[]): T[] {
  const sorted = [...records].sort(
    (a, b) =>
      a.period_start.getTime() - b.period_start.getTime() ||
      (a.period_end.getTime() - a.period_start.getTime()) - (b.period_end.getTime() - b.period_start.getTime()),
  )
  const kept: T[] = []
  for (const r of sorted) {
    const amt = Number(r.amount) || 0
    const dup = kept.some(
      (k) =>
        Math.abs((Number(k.amount) || 0) - amt) < 0.005 &&
        r.period_start.getTime() <= k.period_end.getTime() &&
        k.period_start.getTime() <= r.period_end.getTime(),
    )
    if (!dup) kept.push(r)
  }
  return kept
}

// Net 30: payment is due exactly 30 days after the billing period ends.
// Accepts a YYYY-MM-DD string (or ISO string / Date) for the period end and
// returns the due date as a YYYY-MM-DD string. Using Date.UTC with an
// overflowing day value makes the month/year roll forward automatically, so
// 31-day months, 30-day months, February, leap years and year boundaries are
// all handled correctly (e.g. 2026-01-31 -> 2026-03-02, 2026-12-31 -> 2027-01-30).
export function getPaymentDueDate(periodEnd: string | Date): string {
  const end =
    typeof periodEnd === 'string'
      ? new Date(periodEnd.length <= 10 ? periodEnd + 'T00:00:00Z' : periodEnd)
      : periodEnd
  const due = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() + 30))
  return due.toISOString().split('T')[0]
}

// Billing periods are full calendar months (1st -> last day of the same month),
// most recent first. Payment terms are Monthly, Net 30 — the due date is 30 days
// after the period ends (see getPaymentDueDate). Returns the last 6 months for
// the quick-select UI.
export function getBillingPeriods() {
  const now = new Date()
  const y = now.getUTCFullYear()
  const m = now.getUTCMonth()

  const periods: { label: string; start: string; end: string; dueDate: string }[] = []

  for (let i = 0; i < 6; i++) {
    let py = y
    let pm = m - i
    while (pm < 0) {
      pm += 12
      py--
    }
    const monthName = new Date(Date.UTC(py, pm, 1)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
    const lastDay = new Date(Date.UTC(py, pm + 1, 0)).getUTCDate()
    const mm = String(pm + 1).padStart(2, '0')
    const start = `${py}-${mm}-01`
    const end = `${py}-${mm}-${String(lastDay).padStart(2, '0')}`
    periods.push({
      label: `${monthName} ${py}`,
      start,
      end,
      dueDate: getPaymentDueDate(end),
    })
  }

  return periods
}

// ---------------------------------------------------------------------------
// Buyer-side billing types (invoices). Buyers are external TrackDrive entities
// keyed by td_buyer_id (no local profile). Revenue = amount the buyer owes us.
// ---------------------------------------------------------------------------

export interface BuyerOption {
  td_buyer_id: string
  user_buyer_id: string | null
  name: string
  email: string | null
  number: string | null
  paused: boolean | null
  lastCallAt: string | null
}

export interface BuyerBillingContact {
  id: string
  td_buyer_id: string
  email: string
  label: string | null
  is_default: boolean
}

export interface BuyerCallDetail {
  id: number | string
  date: string
  callerNumber: string
  city: string
  duration: number
  revenue: number
}

export interface BuyerCampaignBreakdown {
  campaign: string
  offerId: number | string
  calls: number
  revenue: number
  avgDuration: number
  avgRevenue: number
  callDetails: BuyerCallDetail[]
}

export interface BuyerReport {
  buyerIds: string[]
  periodStart: string
  periodEnd: string
  totalCalls: number
  totalRevenue: number
  campaignBreakdown: BuyerCampaignBreakdown[]
  excludedCalls?: BuyerExcludedCall[]
}

// A call removed from the invoice (still converted in TrackDrive)
export interface BuyerExcludedCall {
  exclusionId: string
  id: number
  date: string
  callerNumber: string
  campaign: string
  duration: number
  revenue: number
  reason: string | null
}

export interface AllBuyerOffer {
  offer: string
  offerId: number
  calls: number
  revenue: number
  payout: number
  margin: number
}

// A single TrackDrive "buyer" (campaign) that rolls up under a parent buyer.
export interface AllBuyerCampaign {
  td_buyer_id: string // numeric TrackDrive buyer id for this campaign
  campaign: string // the TrackDrive buyer name, e.g. "CHM - Pest Control"
  calls: number
  revenue: number
  payout: number
  margin: number
}

export interface AllBuyerRow {
  td_buyer_id: string // parent key (e.g. "CHM") — used for paid/sent/contacts storage
  parentKey: string // same as td_buyer_id; explicit for clarity
  buyer_name: string // display label for the parent (e.g. "CHM")
  childBuyerIds: string[] // numeric TrackDrive buyer ids that roll up under this parent
  savedContactCount: number
  invoiceSent: boolean
  totalCalls: number
  totalRevenue: number
  totalPayout: number
  margin: number
  paid: number
  owed: number
  status: 'paid' | 'partial' | 'unpaid' | 'none'
  campaigns: AllBuyerCampaign[]
}

export interface AllBuyersReport {
  periodStart: string
  periodEnd: string
  paymentDueDate: string
  totals: { totalCalls: number; totalRevenue: number; totalPayout: number; paid: number; owed: number; margin: number }
  buyerCount: number
  activeBuyerCount: number
  buyers: AllBuyerRow[]
}

export interface BuyerInvoiceRecord {
  id: string
  td_buyer_id: string
  period_start: string
  period_end: string
  amount: string | number
  status: string
  sent_at: string | null
  paid_at: string | null
  paid_method: string | null
  paid_reference: string | null
  notes: string | null
}

// ---------------------------------------------------------------------------
// Parent-buyer grouping. TrackDrive treats every campaign as its own "buyer"
// (e.g. "CHM - Pest Control", "CHM Auto", "MMM - Home Insurance"). We roll
// these up under a single parent buyer using the leading name token, so an
// invoice can be sent to the real company once, covering all their campaigns.
// The delimiter is inconsistent (dash / space) so we key on the first word.
// ---------------------------------------------------------------------------
export function buyerParentKey(name: string): string {
  const first = (name || '').trim().split(/\s+/)[0] || 'Unknown'
  return first.toUpperCase()
}

// Human-friendly display label for a parent group (keeps original casing of the
// first token as seen in TrackDrive, e.g. "CHM", "MMM", "Business").
export function buyerParentLabel(name: string): string {
  return (name || '').trim().split(/\s+/)[0] || 'Unknown'
}
