/**
 * Official Meta Ad Library API (ads_archive via Graph API).
 *
 * Requires:
 *   1. A Meta Developer app
 *   2. Identity verification (government ID, 1-3 business days) at facebook.com/ID
 *   3. An access token with the `ads_read` permission
 *
 * KNOWN LIMITATION (per current Meta documentation): this API reliably covers
 *   - political/social-issue ads globally (7-year window), and
 *   - ALL ad types (including plain commercial ads) ONLY for ads reached in the UK/EU
 *     (1-year window).
 * A US-based (or other non-EU) publisher running ordinary commercial ads may show
 * up as NOT_DETECTED here even while actively advertising, because that data is
 * simply outside this API's documented scope - not because the check failed and
 * not because they aren't advertising. This is why scrapecreators.ts is the
 * default provider; this one is kept as a fully-official, free alternative for
 * teams whose publishers are UK/EU-focused, or who want to layer it in for
 * cross-verification.
 *
 * Requires META_ACCESS_TOKEN in env.
 */

import { sleep } from "@/lib/ad-checker/sleep";
import type {
  DetectedAdResult,
  PlatformCheckResult,
  PlatformProvider,
  PublisherIdentifiers,
} from "@/lib/ad-checker/services/shared/types";

const API_VERSION = "v21.0";
const BASE_URL = `https://graph.facebook.com/${API_VERSION}/ads_archive`;

// Ad reach countries to query. Defaults to UK+EU because that's the only scope
// where this API reliably returns commercial (non-political) ads. Override via env
// if your publishers are political/issue advertisers reaching other countries.
const DEFAULT_COUNTRIES = (process.env.META_GRAPH_API_COUNTRIES ?? "GB,DE,FR,IE,NL,ES,IT").split(",");

interface GraphAdItem {
  id: string;
  page_id?: string;
  page_name?: string;
  ad_delivery_start_time?: string;
  ad_delivery_stop_time?: string;
  ad_snapshot_url?: string;
  publisher_platforms?: string[];
}

interface GraphResponse {
  data?: GraphAdItem[];
  error?: { message: string; type: string; code: number };
  paging?: { next?: string };
}

function accessToken(): string {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token) {
    throw new Error(
      "META_ACCESS_TOKEN is not set. Create a Meta Developer app, verify your identity at " +
        "facebook.com/ID, generate a token with ads_read, and set META_ACCESS_TOKEN in .env.",
    );
  }
  return token;
}

function toDetectedAd(ad: GraphAdItem): DetectedAdResult {
  return {
    externalAdId: ad.id,
    advertiserId: ad.page_id,
    advertiserName: ad.page_name,
    status: ad.ad_delivery_stop_time ? "INACTIVE" : "ACTIVE",
    firstSeen: ad.ad_delivery_start_time ? new Date(ad.ad_delivery_start_time) : undefined,
    lastSeen: ad.ad_delivery_stop_time ? new Date(ad.ad_delivery_stop_time) : undefined,
    sourceUrl: ad.ad_snapshot_url,
    format: ad.publisher_platforms?.join(","),
    rawMetadata: ad,
  };
}

let lastCallAt = 0;
const MIN_INTERVAL_MS = 3000; // published limit is 200 calls/token/hour
async function throttle() {
  const elapsed = Date.now() - lastCallAt;
  if (elapsed < MIN_INTERVAL_MS) await sleep(MIN_INTERVAL_MS - elapsed);
  lastCallAt = Date.now();
}

async function checkPublisher(publisher: PublisherIdentifiers): Promise<PlatformCheckResult> {
  const start = Date.now();
  const searchTerm = publisher.facebookPageId ?? publisher.companyName ?? publisher.name;

  if (!searchTerm) {
    return {
      status: "CHECK_FAILED",
      provider: "meta-graph-api",
      error: "No usable identifier: publisher has no Facebook page ID, company name, or name",
      ads: [],
      executionMeta: { durationMs: Date.now() - start },
    };
  }

  try {
    await throttle();
    const params = new URLSearchParams({
      access_token: accessToken(),
      ad_type: "ALL",
      ad_reached_countries: JSON.stringify(DEFAULT_COUNTRIES),
      ad_active_status: "ACTIVE",
      fields: "id,page_id,page_name,ad_delivery_start_time,ad_delivery_stop_time,ad_snapshot_url,publisher_platforms",
      limit: "50",
    });
    if (publisher.facebookPageId) {
      params.set("search_page_ids", JSON.stringify([publisher.facebookPageId]));
    } else {
      params.set("search_terms", searchTerm);
    }

    const res = await fetch(`${BASE_URL}?${params.toString()}`);
    const data = (await res.json()) as GraphResponse;

    if (data.error) {
      throw new Error(`${data.error.type} (${data.error.code}): ${data.error.message}`);
    }

    const items = data.data ?? [];
    const ads = items.map(toDetectedAd);
    const sourceUrl = `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&q=${encodeURIComponent(
      searchTerm,
    )}`;

    return {
      status: ads.length > 0 ? "ACTIVE" : "NOT_DETECTED",
      provider: "meta-graph-api",
      queryUsed: publisher.facebookPageId ? `pageId:${publisher.facebookPageId}` : `searchTerm:${searchTerm}`,
      adCount: ads.length,
      sourceUrl,
      ads,
      executionMeta: { durationMs: Date.now() - start, httpStatus: res.status },
    };
  } catch (err) {
    return {
      status: "CHECK_FAILED",
      provider: "meta-graph-api",
      error: err instanceof Error ? err.message : String(err),
      ads: [],
      executionMeta: { durationMs: Date.now() - start },
    };
  }
}

export const graphApiProvider: PlatformProvider = {
  name: "meta-graph-api",
  checkPublisher,
};
