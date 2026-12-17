/**
 * Live account-balance checks for the two paid providers the Ad Checker uses.
 * Both endpoints were verified live (2026-09-22) as free/lightweight account-info
 * calls, not billable searches:
 *   - ScrapeCreators: GET /v1/account/credit-balance -> { success, creditCount }
 *   - SerpApi:        GET /account.json               -> { plan_searches_left, total_searches_left, ... }
 * Mirrors the rest of this codebase's philosophy: a provider being unreachable or
 * unconfigured is reported as `ok: false` with a message, never thrown.
 */

export interface CreditStatus {
  ok: boolean;
  configured: boolean;
  label: string;
  remaining?: number;
  total?: number;
  message?: string;
}

export async function getScrapeCreatorsCredits(): Promise<CreditStatus> {
  const key = process.env.SCRAPECREATORS_API_KEY;
  if (!key) {
    return { ok: false, configured: false, label: "ScrapeCreators", message: "SCRAPECREATORS_API_KEY not set" };
  }
  try {
    const res = await fetch("https://api.scrapecreators.com/v1/account/credit-balance", {
      headers: { "x-api-key": key },
      cache: "no-store",
    });
    const data = (await res.json()) as { success?: boolean; creditCount?: number; message?: string };
    if (!res.ok || !data.success) {
      return { ok: false, configured: true, label: "ScrapeCreators", message: data.message ?? `HTTP ${res.status}` };
    }
    return { ok: true, configured: true, label: "ScrapeCreators", remaining: data.creditCount };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      label: "ScrapeCreators",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getSerpApiCredits(): Promise<CreditStatus> {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) {
    return { ok: false, configured: false, label: "SerpApi", message: "SERPAPI_API_KEY not set" };
  }
  try {
    const res = await fetch(`https://serpapi.com/account.json?api_key=${encodeURIComponent(key)}`, {
      cache: "no-store",
    });
    const data = (await res.json()) as {
      error?: string;
      total_searches_left?: number;
      searches_per_month?: number;
    };
    if (!res.ok || data.error) {
      return { ok: false, configured: true, label: "SerpApi", message: data.error ?? `HTTP ${res.status}` };
    }
    return {
      ok: true,
      configured: true,
      label: "SerpApi",
      remaining: data.total_searches_left,
      total: data.searches_per_month,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      label: "SerpApi",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
