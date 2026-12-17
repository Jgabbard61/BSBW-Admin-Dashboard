// Shared helpers for the Billing History tab (buyer-history + vendor-history routes).
import { getMojaBillingCallsForPeriod, type MojaBillingCallRow } from '@/lib/moja'

export interface HistoryPeriod {
  start: Date
  end: Date
  /** true for the period that hasn't ended yet (month-to-date) */
  current: boolean
}

/** Pulls Moja converted calls one period at a time (a few in parallel) instead of a
 * single multi-month window. Moja pages at 200 rows with a 10k raw-call safety cap, so
 * one 12-month pull silently drops calls once volume grows; one month is ~1.5k raw calls. */
export async function fetchMojaCallsByPeriod(
  periods: Array<{ start: Date; end: Date }>,
  concurrency = 4,
): Promise<MojaBillingCallRow[]> {
  const results: MojaBillingCallRow[][] = new Array(periods.length)
  let next = 0
  const worker = async () => {
    while (next < periods.length) {
      const i = next++
      const { start, end } = periods[i]
      results[i] = await getMojaBillingCallsForPeriod(start, end)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, periods.length) }, worker))
  const seen = new Set<string>()
  const out: MojaBillingCallRow[] = []
  for (const rows of results) {
    for (const r of rows ?? []) {
      if (seen.has(r.id)) continue
      seen.add(r.id)
      out.push(r)
    }
  }
  return out
}

interface RecordLike {
  period_start: Date
  period_end: Date
  status: string
  amount: any
  sent_at?: Date | null
  paid_at?: Date | null
  paid_method?: string | null
}

const iso = (d: Date) => d.toISOString().split('T')[0]

/** Rolls up every invoice/payment record that falls inside a history period. Older
 * records were saved per half-month (1–15, 16–end) while history rows are full
 * months, so an exact start/end key match never found them. */
export function summarizeRecords(records: RecordLike[], start: Date, end: Date) {
  const candidates = records
    .filter((r) => r.period_start.getTime() >= start.getTime() && r.period_end.getTime() <= end.getTime())
    .sort((a, b) =>
      a.period_start.getTime() - b.period_start.getTime() ||
      (a.period_end.getTime() - a.period_start.getTime()) - (b.period_end.getTime() - b.period_start.getTime()),
    )
  // Never double count: if a full-month record overlaps half-month records for the
  // same dates, keep the non-overlapping set (earliest, shortest first).
  const inside: RecordLike[] = []
  for (const r of candidates) {
    const last = inside[inside.length - 1]
    if (!last || r.period_start.getTime() > last.period_end.getTime()) inside.push(r)
  }
  if (inside.length === 0) return null
  const paidCount = inside.filter((r) => r.status === 'paid').length
  const status = paidCount === inside.length ? 'paid' : paidCount > 0 ? 'partial' : inside[0].status
  const latest = (key: 'sent_at' | 'paid_at') => {
    const ds = inside.map((r) => r[key]).filter((d): d is Date => !!d)
    return ds.length ? iso(new Date(Math.max(...ds.map((d) => d.getTime())))) : null
  }
  const methods = Array.from(new Set(inside.map((r) => r.paid_method).filter(Boolean)))
  return {
    status,
    amount: Math.round(inside.reduce((s, r) => s + Number(r.amount || 0), 0) * 100) / 100,
    sentAt: latest('sent_at'),
    paidAt: latest('paid_at'),
    paidMethod: methods.length ? methods.join(', ') : null,
  }
}
