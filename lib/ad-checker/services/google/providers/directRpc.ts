/**
 * Free, unofficial provider - talks directly to the internal RPC endpoint behind
 * adstransparency.google.com (see lib/ad-checker/services/google/client.ts for the
 * full rationale and risks). Default provider because it's free, but it can get
 * blocked under heavy use (HTTP 429 -> redirected to /sorry/). See providers/serpapi.ts
 * for the paid fallback and services/google/index.ts for how the two are wired together.
 */
import { throttledSearchCreatives, type RawCreative } from "../client";
import { sleep } from "@/lib/ad-checker/sleep";
import type {
  DetectedAdResult,
  PlatformCheckResult,
  PlatformProvider,
  PublisherIdentifiers,
} from "@/lib/ad-checker/services/shared/types";
import { extractDomain } from "@/lib/ad-checker/services/shared/types";
import { classifyAds, isBlockOrRateLimitError, isLikelyMatch } from "../shared";

const FORMAT_NAMES: Record<number, string> = { 1: "IMAGE", 2: "TEXT", 3: "VIDEO" };

function toDetectedAd(c: RawCreative, sourceUrl: string): DetectedAdResult {
  return {
    externalAdId: c.creativeId,
    advertiserId: c.advertiserId,
    advertiserName: c.advertiserName,
    firstSeen: c.firstShownSec ? new Date(c.firstShownSec * 1000) : undefined,
    lastSeen: c.lastShownSec ? new Date(c.lastShownSec * 1000) : undefined,
    landingDomain: c.domain,
    format: c.formatCode ? FORMAT_NAMES[c.formatCode] ?? String(c.formatCode) : undefined,
    sourceUrl,
    rawMetadata: c.raw,
  };
}

function buildSourceUrl(opts: { domain?: string; advertiserId?: string }): string {
  const params = new URLSearchParams({ region: "US" });
  if (opts.domain) params.set("domain", opts.domain);
  if (opts.advertiserId) params.set("advertiser", opts.advertiserId);
  return `https://adstransparency.google.com/?${params.toString()}`;
}

// Retrying helps for a one-off network blip or a transient 5xx, but is pointless
// (and mildly counterproductive) against a rate-limit/block response - that needs a
// cooldown measured in minutes, not a 2-4s backoff. Fail fast in that case instead.
async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isBlockOrRateLimitError(err)) break;
      if (attempt < retries) await sleep(2000 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function checkPublisher(publisher: PublisherIdentifiers): Promise<PlatformCheckResult> {
  const start = Date.now();
  const domain = extractDomain(publisher.domain) ?? extractDomain(publisher.website);
  const advertiserId = publisher.googleAdvertiserId ?? undefined;

  if (!domain && !advertiserId) {
    return {
      status: "CHECK_FAILED",
      provider: "google-direct-rpc",
      error: "No usable identifier: publisher has neither a domain/website nor a googleAdvertiserId",
      ads: [],
      executionMeta: { durationMs: Date.now() - start },
    };
  }

  const queryUsed = advertiserId ? `advertiserId:${advertiserId}` : `domain:${domain}`;
  const sourceUrl = buildSourceUrl({ domain, advertiserId });

  try {
    const result = await withRetry(() =>
      throttledSearchCreatives(
        advertiserId ? { advertiserIds: [advertiserId], pageSize: 40 } : { domain, pageSize: 40 },
      ),
    );

    // Advertiser-ID search is authoritative; domain search needs a name-match filter
    // to reject unrelated advertisers that merely link to the same domain.
    const publisherNames = [publisher.name, publisher.companyName].filter((n): n is string => !!n);
    const relevantCreatives = advertiserId
      ? result.creatives
      : result.creatives.filter((c) => isLikelyMatch(c.advertiserName, publisherNames));

    const ads = relevantCreatives.map((c) => toDetectedAd(c, sourceUrl));
    const { status, activeAds } = classifyAds(ads);

    return {
      status,
      provider: "google-direct-rpc",
      queryUsed,
      adCount: ads.length,
      sourceUrl,
      ads: activeAds.length > 0 ? activeAds : ads.slice(0, 10), // keep some history even if stale
      executionMeta: {
        durationMs: Date.now() - start,
        rawResultCount: result.creatives.length,
        matchedAfterNameFilter: relevantCreatives.length,
      },
    };
  } catch (err) {
    return {
      status: "CHECK_FAILED",
      provider: "google-direct-rpc",
      queryUsed,
      sourceUrl,
      error: err instanceof Error ? err.message : String(err),
      ads: [],
      executionMeta: { durationMs: Date.now() - start },
    };
  }
}

export const directRpcProvider: PlatformProvider = {
  name: "google-direct-rpc",
  checkPublisher,
};
