/**
 * Direct client for Google Ads Transparency Center's internal SearchCreatives RPC.
 *
 * IMPORTANT: this is an UNDOCUMENTED, UNOFFICIAL endpoint (there is no public Google
 * API for commercial-ad transparency data - the only official feed is the
 * `google_political_ads` BigQuery dataset, which is political-ads-only). This client
 * calls the same backend that adstransparency.google.com's own frontend calls, and
 * the same one third-party wrappers (SerpApi, Apify, etc.) resell.
 *
 * Known operational risks (observed / documented by independent reverse-engineering
 * writeups, not by Google):
 *  - No official rate limit is published. Empirically, an IP can get blocked after
 *    roughly 60-80 requests and redirected to a /sorry/ CAPTCHA page.
 *  - The field layout (protobuf-JSON, numeric keys) is undocumented and can change
 *    without notice. If Google changes it, calls here will start failing and should
 *    surface as CHECK_FAILED, never as NOT_DETECTED.
 *
 * Because of this fragility, keep provider-swappability in mind: services/google/index.ts
 * exposes the same PlatformProvider contract as Meta, so this client can be replaced by
 * a paid third-party wrapper later without touching the rest of the app.
 */

import { sleep } from "@/lib/ad-checker/sleep";

const ENDPOINT = "https://adstransparency.google.com/anji/_/rpc/SearchService/SearchCreatives?authuser=";

// Google Ads geo-target criteria ID for United States. Override via env if your
// publishers primarily reach a different market.
const DEFAULT_REGION_ID = Number(process.env.GOOGLE_TRANSPARENCY_REGION_ID ?? 2840);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";

export interface RawCreative {
  advertiserId?: string; // "1" - AR...
  creativeId?: string; // "2" - CR...
  formatCode?: number; // "4" - 1=IMAGE, 2=TEXT/HTML, 3=VIDEO (observed)
  firstShownSec?: number; // "6.1"
  lastShownSec?: number; // "7.1"
  advertiserName?: string; // "12"
  domain?: string; // "14"
  raw: unknown;
}

export interface SearchCreativesResult {
  creatives: RawCreative[];
  nextCursor?: string;
}

function buildPayload(opts: {
  domain?: string;
  advertiserIds?: string[];
  query?: string;
  regionId: number;
  pageSize: number;
  cursor?: string;
}): string {
  const body: Record<string, unknown> = {};
  const filters: Record<string, unknown> = { "8": [opts.regionId] };

  if (opts.advertiserIds && opts.advertiserIds.length > 0) {
    filters["13"] = { "1": opts.advertiserIds };
  } else if (opts.domain) {
    filters["12"] = { "1": opts.domain };
  } else if (opts.query) {
    filters["12"] = { "1": opts.query };
  }

  body["2"] = opts.pageSize;
  body["3"] = filters;
  body["7"] = { "1": 1, "2": 0, "3": opts.regionId };
  if (opts.cursor) body["4"] = opts.cursor;

  return JSON.stringify(body);
}

function parseCreative(item: Record<string, unknown>): RawCreative {
  const shown6 = item["6"] as { "1"?: string } | undefined;
  const shown7 = item["7"] as { "1"?: string } | undefined;
  return {
    advertiserId: item["1"] as string | undefined,
    creativeId: item["2"] as string | undefined,
    formatCode: item["4"] as number | undefined,
    firstShownSec: shown6?.["1"] ? Number(shown6["1"]) : undefined,
    lastShownSec: shown7?.["1"] ? Number(shown7["1"]) : undefined,
    advertiserName: item["12"] as string | undefined,
    domain: item["14"] as string | undefined,
    raw: item,
  };
}

export async function searchCreatives(opts: {
  domain?: string;
  advertiserIds?: string[];
  query?: string;
  regionId?: number;
  pageSize?: number;
  cursor?: string;
  timeoutMs?: number;
}): Promise<SearchCreativesResult> {
  const payload = buildPayload({
    domain: opts.domain,
    advertiserIds: opts.advertiserIds,
    query: opts.query,
    regionId: opts.regionId ?? DEFAULT_REGION_ID,
    pageSize: opts.pageSize ?? 40,
    cursor: opts.cursor,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15000);

  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
      },
      body: `f.req=${encodeURIComponent(payload)}`,
      signal: controller.signal,
    });

    if (res.status === 429 || res.status === 503) {
      throw new Error(`RATE_LIMITED: Google Ads Transparency returned HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from Google Ads Transparency`);
    }

    const text = await res.text();
    if (text.includes("/sorry/") || text.includes("g-recaptcha")) {
      throw new Error("BLOCKED: Google Ads Transparency returned a CAPTCHA/anti-bot challenge");
    }

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("PARSE_ERROR: response was not valid JSON - endpoint format may have changed");
    }

    const items = (data["1"] as Record<string, unknown>[] | undefined) ?? [];
    return {
      creatives: items.map(parseCreative),
      nextCursor: data["2"] as string | undefined,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/** Simple in-process throttle so a weekly run of ~100 publishers doesn't trip the ~60-80 req/IP block. */
let lastCallAt = 0;
const MIN_INTERVAL_MS = Number(process.env.GOOGLE_TRANSPARENCY_MIN_INTERVAL_MS ?? 5000);

/**
 * Circuit breaker: once we observe a rate-limit/block response, every request in this
 * process instantly fails for the rest of the cooldown window instead of continuing
 * to hit an endpoint we already know is blocking us. This matters for the weekly job
 * specifically - without it, a block partway through a ~100-publisher run means every
 * remaining publisher still pays the full throttle delay + request timeout only to
 * fail anyway, and repeatedly hitting a blocked IP has no upside and may extend the
 * block. The cooldown length is a guess (Google doesn't document one) - tune via env
 * if you observe blocks clearing faster or slower in practice.
 */
let blockedUntil = 0;
const BLOCK_COOLDOWN_MS = Number(process.env.GOOGLE_TRANSPARENCY_BLOCK_COOLDOWN_MS ?? 30 * 60 * 1000);

function isBlockError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.startsWith("RATE_LIMITED") || msg.startsWith("BLOCKED");
}

export async function throttledSearchCreatives(
  opts: Parameters<typeof searchCreatives>[0],
): Promise<SearchCreativesResult> {
  if (Date.now() < blockedUntil) {
    throw new Error(
      `BLOCKED: Google Ads Transparency is presumed still rate-limited/blocked from an earlier request ` +
        `in this run (cooldown until ${new Date(blockedUntil).toISOString()}) - skipping network call`,
    );
  }

  const elapsed = Date.now() - lastCallAt;
  if (elapsed < MIN_INTERVAL_MS) {
    await sleep(MIN_INTERVAL_MS - elapsed);
  }
  lastCallAt = Date.now();

  try {
    return await searchCreatives(opts);
  } catch (err) {
    if (isBlockError(err)) {
      blockedUntil = Date.now() + BLOCK_COOLDOWN_MS;
    }
    throw err;
  }
}
