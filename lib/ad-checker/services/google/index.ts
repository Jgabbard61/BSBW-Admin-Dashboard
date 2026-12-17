import { directRpcProvider } from "./providers/directRpc";
import { serpApiProvider } from "./providers/serpapi";
import { isBlockOrRateLimitError } from "./shared";
import type { PlatformCheckResult, PlatformProvider, PublisherIdentifiers } from "@/lib/ad-checker/services/shared/types";

const providers: Record<string, PlatformProvider> = {
  "direct-rpc": directRpcProvider,
  serpapi: serpApiProvider,
};

function primaryProvider(): PlatformProvider {
  const name = process.env.GOOGLE_PROVIDER ?? "direct-rpc";
  const provider = providers[name];
  if (!provider) {
    throw new Error(`Unknown GOOGLE_PROVIDER "${name}". Valid options: ${Object.keys(providers).join(", ")}`);
  }
  return provider;
}

/**
 * The free direct-RPC provider is the default (see providers/directRpc.ts), but it
 * can get blocked. Rather than routing around that block with rotating IPs/proxies -
 * which we'd have to build, pay for, and operate ourselves - we fall back to a paid
 * provider (SerpApi) that already runs that infrastructure as its business. This only
 * engages when the primary provider fails specifically due to a block/rate-limit (not
 * for "no ads found" - that's a real, successful result and must never trigger a
 * second lookup), and only if SERPAPI_API_KEY is configured. With no key configured,
 * a block is reported as CHECK_FAILED exactly as before - never silently
 * reinterpreted as NOT_DETECTED.
 */
async function checkPublisher(publisher: PublisherIdentifiers): Promise<PlatformCheckResult> {
  const primary = primaryProvider();
  const result = await primary.checkPublisher(publisher);

  const shouldFallback =
    result.status === "CHECK_FAILED" &&
    isBlockOrRateLimitError(new Error(result.error ?? "")) &&
    primary !== serpApiProvider &&
    !!process.env.SERPAPI_API_KEY;

  if (!shouldFallback) return result;

  const fallbackResult = await serpApiProvider.checkPublisher(publisher);
  return {
    ...fallbackResult,
    executionMeta: {
      ...fallbackResult.executionMeta,
      durationMs: (fallbackResult.executionMeta?.durationMs ?? 0) + (result.executionMeta?.durationMs ?? 0),
      fallbackFrom: primary.name,
      primaryError: result.error,
    },
  };
}

export const googleProvider: PlatformProvider = {
  name: "google",
  checkPublisher,
};
