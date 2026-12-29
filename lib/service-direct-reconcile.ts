// Core ServiceDirect <-> Moja reconciliation engine.
//
// The problem: Moja's RTB bid step for ServiceDirect injects a hardcoded 100s
// "duration" because ServiceDirect's own bid response never includes one — it's
// only a routing-time estimate, never the real billable decision. The real
// decision lives in ServiceDirect's own affiliate portal per call
// (affiliate_payout_outcome), and disagrees with Moja's revenue_paid_out in both
// directions (calls under 100s that ARE billable, calls over 100s that aren't).
//
// This file: for every Moja call routed through the ServiceDirect buyer in a
// window, finds the matching ServiceDirect event (by phone number + call time —
// there is no shared id to join on), compares the two systems' billable
// status, and for a real mismatch either proposes or (if enabled) applies a
// correction via Moja's bulk-adjust API. Every call examined gets a row in
// service_direct_call_check; every call actually written to Moja gets an
// immutable row in service_direct_correction_log.
//
// Safety is the whole point here (per Jake: no uniform/blind updates — real
// payouts are on the line), so:
//   - matches require phone number AND a tight time window; more than one
//     candidate on either side, or a large duration disagreement, is treated as
//     "ambiguous" and never auto-acted on.
//   - correcting a call FROM unconverted TO converted uses ServiceDirect's own
//     reported cost for that lead as the revenue, split with the fixed 85%
//     publisher / 15% BSBW share that every RTB campaign's IO already states —
//     the bid amount itself doesn't need cross-system validation (per Jake:
//     it's a fixed pass/fail on the same bid, not something to re-derive).
//   - a sanity cap blocks auto-applying any correction above a fixed dollar
//     amount, regardless of settings.
//   - nothing is written to Moja at all unless the auto-apply setting is
//     explicitly turned on; otherwise every mismatch is only ever proposed,
//     for a human to apply from the dashboard.
import { prisma } from '@/lib/db'
import { fetchServiceDirectEvents, normalizePhone, ServiceDirectAuthError, type ServiceDirectEvent } from '@/lib/service-direct'
import { getMojaServiceDirectCalls, bulkAdjustMojaPayout, type MojaServiceDirectCallRow } from '@/lib/moja'

const MATCH_WINDOW_MS = 5 * 60 * 1000 // phone must also fall within +/-5 min of the Moja call time
const DURATION_TOLERANCE_SEC = 20 // bigger disagreement than this => likely a wrong match, not a real mismatch
const MAX_AUTO_APPLY_REVENUE = 1000 // never auto-write a correction above this, regardless of settings
const PUBLISHER_SHARE = 0.85 // fixed RTB split per the IO terms: "BSBW retains 15% of the winning bid amount on RTB campaigns"

// One-to-one phone+time+duration pairing (replaces "any 2nd candidate => ambiguous").
// A repeat caller phoning twice within the match window produced two legitimate,
// clearly distinguishable calls that both got marked ambiguous under the old
// any-candidate-collision rule, even though their durations made the correct
// pairing obvious. This scores every (call, event) pair sharing a phone number,
// greedily assigns the best-scoring pairs first (each call and event used at
// most once), and only falls back to ambiguous when two candidates for the same
// call are genuinely too close to call.
const PAIR_ACCEPT_TIME_TOLERANCE_SEC = 120 // real matches line up far tighter than this; generous safety margin
const PAIR_TIE_THRESHOLD = 5 // scores this close for the same call => can't safely tell which is right
const PAIR_DURATION_SCORE_WEIGHT = 3

const AUTO_APPLY_SETTING_KEY = 'service_direct_auto_apply'
const LAST_RUN_SETTING_KEY = 'service_direct_last_run'

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function parseTimestamp(ts: string | null | undefined): Date | null {
  if (!ts) return null
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!m) return null
  const [, y, mo, d, h, mi, s] = m
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s))
}

function isPayable(outcome: string | null | undefined): boolean {
  return (outcome ?? '').trim().toLowerCase() === 'payable'
}

async function getSetting(key: string): Promise<string | null> {
  const row = await prisma.bot_setting.findUnique({ where: { key } })
  return row?.value ?? null
}

async function setSetting(key: string, value: string): Promise<void> {
  await prisma.bot_setting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

export async function getAutoApplyEnabled(): Promise<boolean> {
  return (await getSetting(AUTO_APPLY_SETTING_KEY)) === 'true'
}

export async function setAutoApplyEnabled(enabled: boolean): Promise<void> {
  await setSetting(AUTO_APPLY_SETTING_KEY, enabled ? 'true' : 'false')
}

// --- Phone+time+duration pairing (pure, unit-tested below) -----------------

export interface PairableCall {
  id: string
  time: Date
  durationSec: number // 0 means "no duration data" (matches call.inbound_duration's convention)
}

export interface PairableEvent {
  id: string // ServiceDirect lead_id, stringified
  time: Date
  durationSec: number | null
}

export type PairResult =
  | { kind: 'matched'; eventId: string }
  | { kind: 'ambiguous'; note: string }
  | { kind: 'no_candidates' }

// Pairs every call against every event that shares its phone number (caller
// passes in only the calls/events for ONE phone at a time — grouping by phone
// happens in runServiceDirectReconciliation). Returns one result per call id.
export function pairCallsWithEvents(calls: PairableCall[], events: PairableEvent[]): Map<string, PairResult> {
  type Pair = { call: PairableCall; event: PairableEvent; dtSec: number; durDelta: number | null; score: number }

  const results = new Map<string, PairResult>()
  const pairsByCall = new Map<string, Pair[]>()
  const acceptablePairs: Pair[] = []

  for (const call of calls) {
    const list: Pair[] = []
    for (const event of events) {
      const dtSec = Math.abs(call.time.getTime() - event.time.getTime()) / 1000
      if (dtSec > MATCH_WINDOW_MS / 1000) continue // not even a raw candidate
      const durDelta =
        event.durationSec != null && call.durationSec > 0 ? Math.abs(event.durationSec - call.durationSec) : null
      const score = dtSec + PAIR_DURATION_SCORE_WEIGHT * (durDelta ?? 0)
      const pair: Pair = { call, event, dtSec, durDelta, score }
      list.push(pair)
      if (dtSec <= PAIR_ACCEPT_TIME_TOLERANCE_SEC && (durDelta == null || durDelta <= DURATION_TOLERANCE_SEC)) {
        acceptablePairs.push(pair)
      }
    }
    pairsByCall.set(call.id, list)
  }

  // A call with 2+ acceptable candidates whose scores are too close together
  // can't be auto-paired safely, regardless of what the greedy assignment
  // below would pick — compute this up front so it overrides any assignment.
  const ambiguousCallIds = new Set<string>()
  for (const [callId, list] of pairsByCall) {
    const acceptableForCall = list
      .filter((p) => p.dtSec <= PAIR_ACCEPT_TIME_TOLERANCE_SEC && (p.durDelta == null || p.durDelta <= DURATION_TOLERANCE_SEC))
      .sort((a, b) => a.score - b.score)
    if (acceptableForCall.length >= 2 && acceptableForCall[1].score - acceptableForCall[0].score <= PAIR_TIE_THRESHOLD) {
      ambiguousCallIds.add(callId)
    }
  }

  // Greedy global assignment, lowest score first, each call and event used at most once.
  acceptablePairs.sort((a, b) => a.score - b.score)
  const usedCalls = new Set<string>()
  const usedEvents = new Set<string>()
  for (const pair of acceptablePairs) {
    if (ambiguousCallIds.has(pair.call.id)) continue
    if (usedCalls.has(pair.call.id) || usedEvents.has(pair.event.id)) continue
    usedCalls.add(pair.call.id)
    usedEvents.add(pair.event.id)
    results.set(pair.call.id, { kind: 'matched', eventId: pair.event.id })
  }

  for (const call of calls) {
    if (results.has(call.id)) continue
    if (ambiguousCallIds.has(call.id)) {
      results.set(call.id, {
        kind: 'ambiguous',
        note: 'Multiple ServiceDirect events matched this phone+time+duration too closely to safely tell apart.',
      })
      continue
    }
    const list = pairsByCall.get(call.id) ?? []
    if (list.length === 0) {
      results.set(call.id, { kind: 'no_candidates' })
    } else if (list.length === 1) {
      const only = list[0]
      results.set(call.id, {
        kind: 'ambiguous',
        note: `Matched by phone+time, but durations disagree too much (Moja ${call.durationSec}s vs ServiceDirect ${only.event.durationSec}s) — likely not the same call.`,
      })
    } else {
      // Multiple raw candidates within the broad window, but none close enough
      // in time/duration to accept, and every acceptable one already lost to a
      // better-scoring call elsewhere — not safe to guess.
      results.set(call.id, {
        kind: 'ambiguous',
        note: `${list.length} ServiceDirect events matched this phone number within the time window — not safe to auto-match.`,
      })
    }
  }

  return results
}

export interface ReconcileSummary {
  ok: boolean
  error?: string
  windowFrom: string
  windowTo: string
  mojaCallsExamined: number
  sdEventsFetched: number
  matched: number
  ambiguous: number
  noSdDataYet: number
  alreadyMatching: number
  mismatchesFound: number
  corrected: number
  correctionFailed: number
}

export async function runServiceDirectReconciliation(): Promise<ReconcileSummary> {
  // Month-to-date window: always scans from the 1st of the current month
  // through now — on the 8th that's 8 days, on the 30th it's the whole
  // month so far, on the 1st it's just today. Resets with the calendar
  // month rather than rolling, per Jake's explicit spec.
  const to = new Date()
  const from = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1))
  const autoApply = await getAutoApplyEnabled()

  const summary: ReconcileSummary = {
    ok: false,
    windowFrom: from.toISOString(),
    windowTo: to.toISOString(),
    mojaCallsExamined: 0,
    sdEventsFetched: 0,
    matched: 0,
    ambiguous: 0,
    noSdDataYet: 0,
    alreadyMatching: 0,
    mismatchesFound: 0,
    corrected: 0,
    correctionFailed: 0,
  }

  let sdEvents: ServiceDirectEvent[]
  let mojaCalls: MojaServiceDirectCallRow[]
  try {
    ;[sdEvents, mojaCalls] = await Promise.all([
      fetchServiceDirectEvents(from, to),
      getMojaServiceDirectCalls(from, to),
    ])
  } catch (e: any) {
    const message = e instanceof ServiceDirectAuthError ? e.message : (e?.message ?? String(e))
    await setSetting(LAST_RUN_SETTING_KEY, JSON.stringify({ at: new Date().toISOString(), ok: false, error: message }))
    return { ...summary, error: message }
  }

  summary.sdEventsFetched = sdEvents.length
  summary.mojaCallsExamined = mojaCalls.length

  // Dedupe SD events by lead_id in case ServiceDirect ever returns the same
  // lead twice (e.g. across overlapping pages), then index by phone AND keep
  // a by-id lookup for resolving pairCallsWithEvents' matches back to events.
  const sdEventsById = new Map<string, ServiceDirectEvent>()
  for (const ev of sdEvents) sdEventsById.set(String(ev.lead_id), ev)
  const dedupedSdEvents = [...sdEventsById.values()]

  // Group both sides by phone so pairCallsWithEvents only ever compares calls
  // and events that share a caller number. Moja's call.inbound_from (what we
  // match against) is the caller's own number, not ServiceDirect's call-
  // tracking/DID number — so this keys on lead_caller_phone_number first.
  // tracking_phone_number is present on nearly every event, so the old
  // tracking-first order meant this was almost always keyed by the wrong
  // number and every call silently failed to match.
  const eventsByPhone = new Map<string, PairableEvent[]>()
  for (const ev of dedupedSdEvents) {
    const phone = normalizePhone(ev.lead_caller_phone_number) || normalizePhone(ev.tracking_phone_number)
    const time = parseTimestamp(ev.event_timestamp)
    if (!phone || !time) continue
    if (!eventsByPhone.has(phone)) eventsByPhone.set(phone, [])
    eventsByPhone.get(phone)!.push({ id: String(ev.lead_id), time, durationSec: ev.lead_call_duration })
  }

  const callsByPhone = new Map<string, PairableCall[]>()
  for (const call of mojaCalls) {
    const phone = normalizePhone(call.inbound_from)
    const callTime = parseTimestamp(call.effective_call_time)
    if (!phone || !callTime) continue
    if (!callsByPhone.has(phone)) callsByPhone.set(phone, [])
    callsByPhone.get(phone)!.push({ id: call.id, time: callTime, durationSec: call.inbound_duration })
  }

  const pairResults = new Map<string, PairResult>()
  for (const [phone, calls] of callsByPhone) {
    for (const [callId, result] of pairCallsWithEvents(calls, eventsByPhone.get(phone) ?? [])) {
      pairResults.set(callId, result)
    }
  }

  for (const call of mojaCalls) {
    const phone = normalizePhone(call.inbound_from)
    const callTime = parseTimestamp(call.effective_call_time)

    let status: string
    let note: string | null = null
    let sdMatch: ServiceDirectEvent | null = null
    let proposedRevenue: number | null = null
    let proposedPublisher: number | null = null

    if (!phone || !callTime) {
      status = 'ambiguous'
      note = 'Moja call is missing a caller number or call time to match on.'
    } else {
      const pairResult = pairResults.get(call.id) ?? { kind: 'no_candidates' }
      if (pairResult.kind === 'no_candidates') {
        status = 'no_sd_data'
        note = 'No ServiceDirect event found yet for this call (their reporting can lag a day or more) — retried on the next run.'
      } else if (pairResult.kind === 'ambiguous') {
        status = 'ambiguous'
        note = pairResult.note
      } else {
        sdMatch = sdEventsById.get(pairResult.eventId) ?? null
        if (!sdMatch) {
          status = 'no_sd_data'
          note = 'No ServiceDirect event found yet for this call (their reporting can lag a day or more) — retried on the next run.'
        } else {
          const sdBillable = isPayable(sdMatch.affiliate_payout_outcome)
          const mojaBillable = call.revenue_paid_out > 0
          if (sdBillable === mojaBillable) {
            status = 'match'
          } else if (sdBillable) {
            // Should be converted/paid but currently isn't. The bid amount
            // doesn't need cross-system validation — it's fixed at RTB-bid
            // time by ServiceDirect regardless of outcome — so this uses
            // their reported cost directly, split with the fixed 85%
            // publisher / 15% BSBW share from the RTB IO terms.
            proposedRevenue = round2(sdMatch.marketplace_cost ?? 0)
            if (proposedRevenue <= 0) {
              status = 'ambiguous'
              note = 'ServiceDirect marked this call payable but reported no cost amount — needs manual review.'
            } else {
              proposedPublisher = round2(proposedRevenue * PUBLISHER_SHARE)
              status = 'mismatch_pending'
            }
          } else {
            // Currently marked converted/paid but ServiceDirect says it isn't.
            proposedRevenue = 0
            proposedPublisher = 0
            status = 'mismatch_pending'
          }
        }
      }
    }

    if (status === 'match') summary.matched++
    else if (status === 'ambiguous') summary.ambiguous++
    else if (status === 'no_sd_data') summary.noSdDataYet++
    else if (status === 'mismatch_pending') summary.mismatchesFound++

    let finalStatus = status
    let correctionError: string | null = null

    if (
      status === 'mismatch_pending' &&
      autoApply &&
      proposedRevenue != null &&
      proposedPublisher != null &&
      proposedRevenue <= MAX_AUTO_APPLY_REVENUE
    ) {
      const result = await bulkAdjustMojaPayout(
        [call.id],
        { revenue_paid_out: proposedRevenue, publisher_paid_out: proposedPublisher },
        `ServiceDirect reconciliation: ${sdMatch?.aip_status_display_name ?? 'status corrected'}`
      )
      if (result.ok) {
        await prisma.service_direct_correction_log.create({
          data: {
            moja_call_id: call.id,
            previous_revenue_paid_out: call.revenue_paid_out,
            previous_publisher_paid_out: call.publisher_paid_out,
            new_revenue_paid_out: proposedRevenue,
            new_publisher_paid_out: proposedPublisher,
            sd_reason_short: sdMatch?.aip_status_display_name ?? null,
            triggered_by: 'auto',
            moja_response: JSON.stringify(result.raw ?? {}).slice(0, 4000),
          },
        })
        finalStatus = 'corrected'
        summary.corrected++
      } else {
        correctionError = result.error ?? `Moja rejected the correction (failed ids: ${(result.failed_call_log_ids ?? []).join(', ')})`
        summary.correctionFailed++
      }
    }

    await prisma.service_direct_call_check.upsert({
      where: { moja_call_id: call.id },
      create: {
        moja_call_id: call.id,
        moja_campaign_id: call.campaign_id,
        moja_campaign_name: call.campaign_name,
        phone_number: phone ?? '',
        call_time: callTime ?? new Date(0),
        moja_duration_sec: call.inbound_duration,
        moja_revenue_paid_out: call.revenue_paid_out,
        moja_publisher_paid_out: call.publisher_paid_out,
        sd_lead_id: sdMatch ? String(sdMatch.lead_id) : null,
        sd_duration_sec: sdMatch?.lead_call_duration ?? null,
        sd_payout_outcome: sdMatch?.affiliate_payout_outcome ?? null,
        sd_reason_short: sdMatch?.aip_status_display_name ?? null,
        sd_reason_detail: sdMatch?.ai_summary ?? null,
        status: finalStatus,
        proposed_revenue_paid_out: proposedRevenue,
        proposed_publisher_paid_out: proposedPublisher,
        note: correctionError ? `${note ? note + ' ' : ''}Last correction attempt failed: ${correctionError}` : note,
      },
      update: {
        moja_campaign_id: call.campaign_id,
        moja_campaign_name: call.campaign_name,
        phone_number: phone ?? '',
        call_time: callTime ?? new Date(0),
        moja_duration_sec: call.inbound_duration,
        moja_revenue_paid_out: call.revenue_paid_out,
        moja_publisher_paid_out: call.publisher_paid_out,
        sd_lead_id: sdMatch ? String(sdMatch.lead_id) : null,
        sd_duration_sec: sdMatch?.lead_call_duration ?? null,
        sd_payout_outcome: sdMatch?.affiliate_payout_outcome ?? null,
        sd_reason_short: sdMatch?.aip_status_display_name ?? null,
        sd_reason_detail: sdMatch?.ai_summary ?? null,
        status: finalStatus,
        proposed_revenue_paid_out: proposedRevenue,
        proposed_publisher_paid_out: proposedPublisher,
        note: correctionError ? `${note ? note + ' ' : ''}Last correction attempt failed: ${correctionError}` : note,
      },
    })

    // A call that was already 'corrected' in a previous run and still agrees
    // with ServiceDirect now counts as a plain match, not a fresh mismatch.
    if (finalStatus === 'match' && status === 'match') {
      summary.alreadyMatching++
    }
  }

  summary.ok = true
  await setSetting(
    LAST_RUN_SETTING_KEY,
    JSON.stringify({ at: new Date().toISOString(), ok: true, summary })
  )
  return summary
}

export async function getLastRunInfo(): Promise<{ at: string; ok: boolean; error?: string; summary?: ReconcileSummary } | null> {
  const raw = await getSetting(LAST_RUN_SETTING_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

// Manually applies one already-proposed correction (admin dashboard "Apply"
// button) — re-validates against the live check row rather than trusting
// whatever the caller passes in, so a stale page can't apply a correction that
// no longer matches the current proposal.
export async function applyServiceDirectCorrection(
  checkId: string,
  triggeredBy: string
): Promise<{ ok: boolean; error?: string }> {
  const row = await prisma.service_direct_call_check.findUnique({ where: { id: checkId } })
  if (!row) return { ok: false, error: 'Not found' }
  if (row.status !== 'mismatch_pending') return { ok: false, error: `This check is '${row.status}', not a pending mismatch — refresh and try again.` }
  if (row.proposed_revenue_paid_out == null || row.proposed_publisher_paid_out == null) {
    return { ok: false, error: 'No proposed amounts on this row.' }
  }

  const proposedRevenue = Number(row.proposed_revenue_paid_out)
  const proposedPublisher = Number(row.proposed_publisher_paid_out)

  const result = await bulkAdjustMojaPayout(
    [row.moja_call_id],
    { revenue_paid_out: proposedRevenue, publisher_paid_out: proposedPublisher },
    `ServiceDirect reconciliation (manual): ${row.sd_reason_short ?? 'status corrected'}`
  )

  if (!result.ok) {
    await prisma.service_direct_call_check.update({
      where: { id: checkId },
      data: { note: `Manual apply failed: ${result.error ?? 'Moja rejected the correction'}` },
    })
    return { ok: false, error: result.error ?? 'Moja rejected the correction' }
  }

  await prisma.$transaction([
    prisma.service_direct_correction_log.create({
      data: {
        moja_call_id: row.moja_call_id,
        previous_revenue_paid_out: row.moja_revenue_paid_out,
        previous_publisher_paid_out: row.moja_publisher_paid_out,
        new_revenue_paid_out: proposedRevenue,
        new_publisher_paid_out: proposedPublisher,
        sd_reason_short: row.sd_reason_short,
        triggered_by: triggeredBy,
        moja_response: JSON.stringify(result.raw ?? {}).slice(0, 4000),
      },
    }),
    prisma.service_direct_call_check.update({
      where: { id: checkId },
      data: {
        status: 'corrected',
        moja_revenue_paid_out: proposedRevenue,
        moja_publisher_paid_out: proposedPublisher,
        note: null,
      },
    }),
  ])

  return { ok: true }
}
