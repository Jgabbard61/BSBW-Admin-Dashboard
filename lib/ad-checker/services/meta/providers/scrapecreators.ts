/**
 * ScrapeCreators Facebook Ad Library API (https://scrapecreators.com/facebookAdLibrary-api).
 *
 * Chosen as the default Meta provider because it wraps the actual public Ad Library
 * website data (the "All ads" per-Page view), which is NOT restricted to EU/UK the
 * way the official Graph API's ads_archive endpoint is for commercial ads (see
 * providers/graphApi.ts for that limitation). It is a third-party/unofficial
 * wrapper, not a Meta product.
 *
 * Requires SCRAPECREATORS_API_KEY (free tier: 100 credits, no credit card,
 * sign up at https://scrapecreators.com). Live account balance is also available
 * via GET /v1/account/credit-balance - see lib/ad-checker/credits.ts.
 */

import { sleep } from "@/lib/ad-checker/sleep";
import type {
  DetectedAdResult,
  PlatformCheckResult,
  PlatformProvider,
  PublisherIdentifiers,
} from "@/lib/ad-checker/services/shared/types";
import { extractFacebookPageHandle } from "@/lib/ad-checker/services/shared/types";

const BASE_URL = "https://api.scrapecreators.com/v1/facebook/adLibrary";

interface ScrapeCreatorsAd {
  ad_archive_id?: string;
  page_id?: string;
  page_name?: string;
  is_active?: boolean;
  start_date?: number; // unix seconds
  end_date?: number | null;
  publisher_platform?: string[];
  link_url?: string;
  snapshot?: { link_url?: string; page_name?: string; display_format?: string };
}

interface CompanyAdsResponse {
  success: boolean;
  results?: ScrapeCreatorsAd[];
  cursor?: string;
  message?: string;
  error?: string;
  credits_remaining?: number;
  credits_charged?: number;
}

interface SearchCompaniesResponse {
  success: boolean;
  searchResults?: { page_id: string; name: string; page_alias?: string }[];
  message?: string;
  error?: string;
  credits_remaining?: number;
  credits_charged?: number;
}

function apiKey(): string {
  const key = process.env.SCRAPECREATORS_API_KEY;
  if (!key) {
    throw new Error(
      "SCRAPECREATORS_API_KEY is not set. Sign up at https://scrapecreators.com (free, no card) " +
        "and set SCRAPECREATORS_API_KEY in your .env file.",
    );
  }
  return key;
}

interface FetchJsonResult<T> {
  data: T;
  creditsRemaining?: number;
  creditsCharged?: number;
}

async function fetchJson<T extends { credits_remaining?: number; credits_charged?: number }>(
  url: string,
  timeoutMs = 15000,
): Promise<FetchJsonResult<T>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey() },
      signal: controller.signal,
    });
    if (res.status === 429) throw new Error("RATE_LIMITED: ScrapeCreators returned HTTP 429");
    if (res.status === 401 || res.status === 403) {
      throw new Error("AUTH_ERROR: ScrapeCreators rejected the API key (401/403)");
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} from ScrapeCreators: ${body.slice(0, 300)}`);
    }
    const data = (await res.json()) as T;
    return { data, creditsRemaining: data.credits_remaining, creditsCharged: data.credits_charged };
  } finally {
    clearTimeout(timeout);
  }
}

async function resolvePageId(
  publisher: PublisherIdentifiers,
): Promise<{ pageId?: string; creditsRemaining?: number }> {
  if (publisher.facebookPageId) return { pageId: publisher.facebookPageId };

  const handle = extractFacebookPageHandle(publisher.facebookPageUrl);
  const query = handle ?? publisher.companyName ?? publisher.name;
  if (!query) return {};

  try {
    const { data, creditsRemaining } = await fetchJson<SearchCompaniesResponse>(
      `${BASE_URL}/search/companies?query=${encodeURIComponent(query)}`,
    );
    const results = data.searchResults ?? [];
    if (handle) {
      const exact = results.find((r) => r.page_alias?.toLowerCase() === handle.toLowerCase());
      if (exact) return { pageId: exact.page_id, creditsRemaining };
    }
    return { pageId: results[0]?.page_id, creditsRemaining };
  } catch {
    return {};
  }
}

function toDetectedAd(ad: ScrapeCreatorsAd, sourceUrl: string): DetectedAdResult {
  const landingUrl = ad.link_url ?? ad.snapshot?.link_url;
  let landingDomain: string | undefined;
  if (landingUrl) {
    try {
      landingDomain = new URL(landingUrl).hostname.replace(/^www\./, "");
    } catch {
      /* ignore malformed url */
    }
  }
  return {
    externalAdId: ad.ad_archive_id,
    advertiserId: ad.page_id,
    advertiserName: ad.page_name ?? ad.snapshot?.page_name,
    status: ad.is_active ? "ACTIVE" : "INACTIVE",
    firstSeen: ad.start_date ? new Date(ad.start_date * 1000) : undefined,
    lastSeen: ad.end_date ? new Date(ad.end_date * 1000) : undefined,
    landingDomain,
    landingUrl,
    format: ad.snapshot?.display_format ?? ad.publisher_platform?.join(","),
    sourceUrl,
    rawMetadata: ad,
  };
}

function buildSourceUrl(pageId?: string, companyName?: string): string {
  if (pageId) {
    return `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&view_all_page_id=${pageId}`;
  }
  return `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&q=${encodeURIComponent(
    companyName ?? "",
  )}`;
}

let lastCallAt = 0;
const MIN_INTERVAL_MS = Number(process.env.SCRAPECREATORS_MIN_INTERVAL_MS ?? 1000);
async function throttle() {
  const elapsed = Date.now() - lastCallAt;
  if (elapsed < MIN_INTERVAL_MS) await sleep(MIN_INTERVAL_MS - elapsed);
  lastCallAt = Date.now();
}

async function checkPublisher(publisher: PublisherIdentifiers): Promise<PlatformCheckResult> {
  const start = Date.now();

  try {
    const { pageId, creditsRemaining: creditsFromResolve } = await resolvePageId(publisher);
    const companyName = publisher.companyName ?? publisher.name;

    if (!pageId && !companyName) {
      return {
        status: "CHECK_FAILED",
        provider: "scrapecreators",
        error: "No usable identifier: publisher has no Facebook page ID/URL, company name, or name",
        ads: [],
        executionMeta: { durationMs: Date.now() - start, creditsRemaining: creditsFromResolve },
      };
    }

    const sourceUrl = buildSourceUrl(pageId, companyName);
    await throttle();

    const params = new URLSearchParams({ status: "ACTIVE", country: "ALL" });
    if (pageId) params.set("pageId", pageId);
    else params.set("companyName", companyName!);

    const { data, creditsRemaining, creditsCharged } = await fetchJson<CompanyAdsResponse>(
      `${BASE_URL}/company/ads?${params.toString()}`,
    );

    if (!data.success) {
      throw new Error(data.error ?? data.message ?? "ScrapeCreators returned success:false");
    }

    const results = data.results ?? [];
    const ads = results.map((ad) => toDetectedAd(ad, sourceUrl));
    const activeAds = ads.filter((a) => a.status === "ACTIVE");

    return {
      status: activeAds.length > 0 ? "ACTIVE" : "NOT_DETECTED",
      provider: "scrapecreators",
      queryUsed: pageId ? `pageId:${pageId}` : `companyName:${companyName}`,
      adCount: ads.length,
      sourceUrl,
      ads: activeAds.length > 0 ? activeAds : ads.slice(0, 10),
      executionMeta: {
        durationMs: Date.now() - start,
        creditsRemaining: creditsRemaining ?? creditsFromResolve,
        creditsCharged,
      },
    };
  } catch (err) {
    return {
      status: "CHECK_FAILED",
      provider: "scrapecreators",
      error: err instanceof Error ? err.message : String(err),
      ads: [],
      executionMeta: { durationMs: Date.now() - start },
    };
  }
}

export const scrapeCreatorsProvider: PlatformProvider = {
  name: "scrapecreators",
  checkPublisher,
};
