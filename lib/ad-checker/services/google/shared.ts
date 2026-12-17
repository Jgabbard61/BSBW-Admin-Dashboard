import type { DetectedAdResult } from "@/lib/ad-checker/services/shared/types";

// An ad whose "last shown" timestamp is more recent than this many days ago counts
// as evidence of *current* activity. Google doesn't expose an is_active boolean -
// this recency heuristic is our own interpretation. Shared by every Google provider
// so "active" means the same thing regardless of which one answered the request.
export const ACTIVE_WINDOW_DAYS = Number(process.env.GOOGLE_ACTIVE_WINDOW_DAYS ?? 10);

const NAME_SUFFIXES =
  /\b(inc|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|pty|s\.?a\.?|s\.?r\.?l\.?|bv|nv)\b\.?/g;

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(NAME_SUFFIXES, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

/**
 * Domain-based search can return ads from unrelated advertisers who merely link to
 * the same domain. When we don't have an authoritative advertiser ID, we filter
 * results down to ones whose advertiser name plausibly matches the publisher's own
 * name, instead of trusting domain overlap alone. Applied by every provider that
 * supports domain search.
 */
export function isLikelyMatch(advertiserName: string | undefined, publisherNames: string[]): boolean {
  if (!advertiserName) return false;
  const normalizedAdvertiser = normalizeName(advertiserName);
  if (!normalizedAdvertiser) return false;
  return publisherNames.some((n) => {
    const normalized = normalizeName(n);
    if (!normalized) return false;
    return normalizedAdvertiser.includes(normalized) || normalized.includes(normalizedAdvertiser);
  });
}

export function classifyAds(ads: DetectedAdResult[]): { status: "ACTIVE" | "NOT_DETECTED"; activeAds: DetectedAdResult[] } {
  const now = Date.now();
  const activeAds = ads.filter(
    (a) => a.lastSeen && now - a.lastSeen.getTime() <= ACTIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  );
  return { status: activeAds.length > 0 ? "ACTIVE" : "NOT_DETECTED", activeAds };
}

export function isBlockOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.startsWith("RATE_LIMITED") || msg.startsWith("BLOCKED");
}
