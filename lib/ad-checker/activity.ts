import type { CheckStatus } from "@/lib/generated/ad-checker-client";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LOOKBACK_WEEKS = 52;

/** Monday 00:00:00 UTC of the ISO week containing `date`. */
export function getWeekStart(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay(); // 0 = Sunday
  const diff = (day + 6) % 7; // days since Monday
  d.setUTCDate(d.getUTCDate() - diff);
  return d;
}

export interface WeeklyCheckRecord {
  weekOf: Date;
  status: CheckStatus;
  checkedAt: Date;
}

export interface PlatformActivity {
  currentStatus: CheckStatus | null;
  lastActiveAt: Date | null;
  consecutiveWeeks: number;
  activeWeeksLast4: number;
  activeWeeksLast8: number;
  activeWeeksLast12: number;
}

/**
 * Computes activity stats from raw per-week check history.
 *
 * CHECK_FAILED weeks (and weeks with no check at all) are treated as "no information" -
 * they neither extend nor break a consecutive-active-weeks streak, and never count as
 * active. This is the mechanism that satisfies the hard requirement that a failed check
 * must never overwrite or be interpreted as evidence of inactivity.
 */
export function computePlatformActivity(records: WeeklyCheckRecord[], asOf: Date = new Date()): PlatformActivity {
  // When a week has multiple checks (manual re-runs, retries), a CHECK_FAILED must
  // never hide a successful result from the same week just because it happened later -
  // that would silently violate the "failed check never overwrites a known result"
  // requirement. So: prefer the most recent SUCCESSFUL (ACTIVE/NOT_DETECTED) check for
  // the week, and only fall back to CHECK_FAILED if every check that week failed.
  const byWeek = new Map<number, WeeklyCheckRecord>();
  for (const r of records) {
    const key = getWeekStart(r.weekOf).getTime();
    const existing = byWeek.get(key);
    if (!existing) {
      byWeek.set(key, r);
      continue;
    }
    const existingFailed = existing.status === "CHECK_FAILED";
    const currentFailed = r.status === "CHECK_FAILED";
    if (existingFailed && !currentFailed) {
      byWeek.set(key, r); // replace a failed placeholder with any real result
    } else if (existingFailed === currentFailed && r.checkedAt > existing.checkedAt) {
      byWeek.set(key, r); // same "kind" (both failed or both successful) - take the latest
    }
  }

  const asOfWeek = getWeekStart(asOf);

  // current status: latest known week at or before asOfWeek
  let currentStatus: CheckStatus | null = null;
  for (let i = 0; i <= MAX_LOOKBACK_WEEKS; i++) {
    const weekTime = asOfWeek.getTime() - i * WEEK_MS;
    const rec = byWeek.get(weekTime);
    if (rec) {
      currentStatus = rec.status;
      break;
    }
  }

  let lastActiveAt: Date | null = null;
  for (const rec of byWeek.values()) {
    if (rec.status === "ACTIVE" && (!lastActiveAt || rec.checkedAt > lastActiveAt)) {
      lastActiveAt = rec.checkedAt;
    }
  }

  let consecutiveWeeks = 0;
  for (let i = 0; i <= MAX_LOOKBACK_WEEKS; i++) {
    const weekTime = asOfWeek.getTime() - i * WEEK_MS;
    const rec = byWeek.get(weekTime);
    if (!rec || rec.status === "CHECK_FAILED") continue; // unknown - skip, don't break streak
    if (rec.status === "ACTIVE") {
      consecutiveWeeks++;
    } else {
      break; // NOT_DETECTED breaks the streak
    }
  }

  const countActiveInWindow = (weeks: number) => {
    let count = 0;
    for (let i = 0; i < weeks; i++) {
      const weekTime = asOfWeek.getTime() - i * WEEK_MS;
      if (byWeek.get(weekTime)?.status === "ACTIVE") count++;
    }
    return count;
  };

  return {
    currentStatus,
    lastActiveAt,
    consecutiveWeeks,
    activeWeeksLast4: countActiveInWindow(4),
    activeWeeksLast8: countActiveInWindow(8),
    activeWeeksLast12: countActiveInWindow(12),
  };
}
