/**
 * SerpApi's Google Ads Transparency Center API (https://serpapi.com/google-ads-transparency-center-api).
 * Paid backup provider - SerpApi runs its own scraping/proxy infrastructure and takes
 * on the IP-block risk as their business, rather than us building and operating our
 * own IP rotation to route around Google's anti-abuse system. Used automatically as a
 * fallback when the free direct-RPC provider (providers/directRpc.ts) reports a
 * block/rate-limit, if SERPAPI_API_KEY is configured - see ../index.ts.
 *
 * Requires SERPAPI_API_KEY (serpapi.com has a free plan capped at 250 searches/month).
 * Live account balance is available via GET serpapi.com/account.json - see
 * lib/ad-checker/credits.ts.
 */
import type {
  DetectedAdResult,
  PlatformCheckResult,
  PlatformProvider,
  PublisherIdentifiers,
} from "@/lib/ad-checker/services/shared/types";
import { extractDomain } from "@/lib/ad-checker/services/shared/types";
import { classifyAds, isLikelyMatch } from "../shared";

const BASE_URL = "https://serpapi.com/search";

interface SerpApiCreative {
  advertiser_id?: string;
  advertiser?: string;
  ad_creative_id?: string;
  format?: string;
  first_shown?: number;
  last_shown?: number;
  details_link?: string;
}

interface SerpApiResponse {
  error?: string;
  search_metadata?: { status?: string };
  search_information?: { results_state?: string };
  advertiser?: { id?: string; name?: string };
  ad_creatives?: SerpApiCreative[];
  serpapi_pagination?: { next_page_token?: string };
}

function apiKey(): string {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) {
    throw new Error(
      "SERPAPI_API_KEY is not set. Sign up at https://serpapi.com (free plan: 250 searches/month) " +
        "and set SERPAPI_API_KEY in your .env file.",
    );
  }
  return key;
}

function toDetectedAd(c: SerpApiCreative): DetectedAdResult {
  return {
    externalAdId: c.ad_creative_id,
    advertiserId: c.advertiser_id,
    advertiserName: c.advertiser,
    firstSeen: c.first_shown ? new Date(c.first_shown * 1000) : undefined,
    lastSeen: c.last_shown ? new Date(c.last_shown * 1000) : undefined,
    format: c.format,
    sourceUrl: c.details_link,
    rawMetadata: c,
  };
}

async function checkPublisher(publisher: PublisherIdentifiers): Promise<PlatformCheckResult> {
  const start = Date.now();
  const domain = extractDomain(publisher.domain) ?? extractDomain(publisher.website);
  const advertiserId = publisher.googleAdvertiserId ?? undefined;

  if (!domain && !advertiserId) {
    return {
      status: "CHECK_FAILED",
      provider: "serpapi-google-ads-transparency",
      error: "No usable identifier: publisher has neither a domain/website nor a googleAdvertiserId",
      ads: [],
      executionMeta: { durationMs: Date.now() - start },
    };
  }

  const queryUsed = advertiserId ? `advertiserId:${advertiserId}` : `domain:${domain}`;

  try {
    const params = new URLSearchParams({
      engine: "google_ads_transparency_center",
      api_key: apiKey(),
      // SerpApi's "region" is a numeric geo-target ID (2840 = US), not an ISO code.
      region: process.env.GOOGLE_TRANSPARENCY_REGION_ID ?? "2840",
    });
    // There is no "domain" parameter on this engine - domain searches go through "text" instead.
    if (advertiserId) params.set("advertiser_id", advertiserId);
    else params.set("text", domain!);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let data: SerpApiResponse;
    try {
      const res = await fetch(`${BASE_URL}?${params.toString()}`, { signal: controller.signal });
      if (res.status === 429) throw new Error("RATE_LIMITED: SerpApi returned HTTP 429");
      if (!res.ok) throw new Error(`HTTP ${res.status} from SerpApi`);
      data = (await res.json()) as SerpApiResponse;
    } finally {
      clearTimeout(timeout);
    }

    // SerpApi represents a genuine "zero ads found" as a *successful* search
    // (search_metadata.status === "Success", results_state "Fully empty") that still
    // carries a human-readable `error` string. Only treat `error` as a real failure
    // when the search itself didn't succeed (e.g. bad API key returns `error` with
    // no search_metadata at all).
    const searchSucceeded = data.search_metadata?.status === "Success";
    if (data.error && !searchSucceeded) {
      throw new Error(`SerpApi error: ${data.error}`);
    }

    const creatives = data.ad_creatives ?? [];
    const publisherNames = [publisher.name, publisher.companyName].filter((n): n is string => !!n);
    const relevant = advertiserId ? creatives : creatives.filter((c) => isLikelyMatch(c.advertiser, publisherNames));

    const sourceUrl = data.advertiser?.id
      ? `https://adstransparency.google.com/advertiser/${data.advertiser.id}`
      : `https://adstransparency.google.com/?domain=${domain}`;

    const ads = relevant.map((c) => ({ ...toDetectedAd(c), sourceUrl: c.details_link ?? sourceUrl }));
    const { status, activeAds } = classifyAds(ads);

    return {
      status,
      provider: "serpapi-google-ads-transparency",
      queryUsed,
      adCount: ads.length,
      sourceUrl,
      ads: activeAds.length > 0 ? activeAds : ads.slice(0, 10),
      executionMeta: { durationMs: Date.now() - start, rawResultCount: creatives.length, matchedAfterNameFilter: relevant.length },
    };
  } catch (err) {
    return {
      status: "CHECK_FAILED",
      provider: "serpapi-google-ads-transparency",
      queryUsed,
      error: err instanceof Error ? err.message : String(err),
      ads: [],
      executionMeta: { durationMs: Date.now() - start },
    };
  }
}

export const serpApiProvider: PlatformProvider = {
  name: "serpapi-google-ads-transparency",
  checkPublisher,
};
