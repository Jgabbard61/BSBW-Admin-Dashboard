// Helpers for surfacing the QA bot's run cadence on the Non-Conversion tab.
// The real schedule is qa-backend's scheduler.service.ts `runNonConversionQaDailyReview`
// cron ('15 1 * * *', America/Los_Angeles) — a single daily run at 1:15am Pacific that
// reviews the PREVIOUS day's calls. (This used to claim an hourly 8am-6pm schedule that
// never actually existed anywhere in either repo — fixed to match the real cron.)

import { zonedToUtc } from '@/lib/business-time'

export const QA_TZ = 'America/Los_Angeles'
export const QA_TZ_LABEL = 'PST'
export const QA_RUN_HOUR = 1
export const QA_RUN_MINUTE = 15

// Wall-clock parts in Pacific time.
function pacificParts(now: Date) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: QA_TZ, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
  const map: Record<string, string> = {}
  for (const p of dtf.formatToParts(now)) map[p.type] = p.value
  let hour = Number(map.hour)
  if (hour === 24) hour = 0
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
  }
}

// Compute the next scheduled QA-bot run (the next 1:15am Pacific) as an absolute UTC instant.
export function nextQaRun(now: Date = new Date()): Date {
  const { year, month, day, hour, minute } = pacificParts(now)
  const todayRun = zonedToUtc(year, month, day, QA_RUN_HOUR, QA_RUN_MINUTE, 0, 0, QA_TZ)

  const alreadyRanToday = hour > QA_RUN_HOUR || (hour === QA_RUN_HOUR && minute >= QA_RUN_MINUTE)
  if (alreadyRanToday) {
    return zonedToUtc(year, month, day + 1, QA_RUN_HOUR, QA_RUN_MINUTE, 0, 0, QA_TZ)
  }
  return todayRun
}

// Has today's scheduled run already happened? (Used for a static "ran today"/"pending
// today" indicator — this is a once-a-day batch job, not a live process, so there's no
// real "active right now" state to show.)
export function hasRunToday(now: Date = new Date()): boolean {
  const { hour, minute } = pacificParts(now)
  return hour > QA_RUN_HOUR || (hour === QA_RUN_HOUR && minute >= QA_RUN_MINUTE)
}
