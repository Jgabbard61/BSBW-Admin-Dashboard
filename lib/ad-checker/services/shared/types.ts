/**
 * Shared contract that every platform integration (Meta, Google, and any future
 * provider) must return. This is what makes providers swappable: the rest of the
 * app (weekly job, DB writes, dashboard) only ever depends on this shape, never
 * on a specific provider's raw response format.
 */

export type CheckStatus = "ACTIVE" | "NOT_DETECTED" | "CHECK_FAILED";

export interface DetectedAdResult {
  externalAdId?: string;
  advertiserId?: string;
  advertiserName?: string;
  status?: string;
  firstSeen?: Date;
  lastSeen?: Date;
  landingDomain?: string;
  landingUrl?: string;
  format?: string;
  sourceUrl?: string;
  rawMetadata?: unknown;
}

export interface PlatformCheckResult {
  status: CheckStatus;
  provider: string;
  queryUsed?: string;
  adCount?: number;
  sourceUrl?: string;
  ads: DetectedAdResult[];
  /** Present only when status === "CHECK_FAILED". Never treat this as "not advertising". */
  error?: string;
  executionMeta?: {
    durationMs: number;
    httpStatus?: number;
    retryCount?: number;
    [key: string]: unknown;
  };
}

/** Minimal publisher identifier shape the services need - subset of the Prisma Publisher model. */
export interface PublisherIdentifiers {
  id: string;
  name: string;
  companyName?: string | null;
  website?: string | null;
  domain?: string | null;
  facebookPageUrl?: string | null;
  facebookPageId?: string | null;
  instagramUrl?: string | null;
  googleAdvertiserId?: string | null;
}

export interface PlatformProvider {
  name: string;
  checkPublisher(publisher: PublisherIdentifiers): Promise<PlatformCheckResult>;
}

export function extractDomain(input?: string | null): string | undefined {
  if (!input) return undefined;
  try {
    const url = input.startsWith("http") ? new URL(input) : new URL(`https://${input}`);
    return url.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return undefined;
  }
}

export function extractFacebookPageHandle(pageUrl?: string | null): string | undefined {
  if (!pageUrl) return undefined;
  try {
    const url = pageUrl.startsWith("http") ? new URL(pageUrl) : new URL(`https://${pageUrl}`);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length === 0) return undefined;
    if (parts[0] === "profile.php") {
      return url.searchParams.get("id") ?? undefined;
    }
    return parts[0];
  } catch {
    return undefined;
  }
}
