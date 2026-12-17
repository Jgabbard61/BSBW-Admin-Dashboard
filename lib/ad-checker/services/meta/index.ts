import { scrapeCreatorsProvider } from "./providers/scrapecreators";
import { graphApiProvider } from "./providers/graphApi";
import type { PlatformCheckResult, PlatformProvider, PublisherIdentifiers } from "@/lib/ad-checker/services/shared/types";

// Swap the default Meta provider with a single env var - the rest of the app
// (weekly job, API routes, dashboard) only depends on the PlatformProvider contract.
const providers: Record<string, PlatformProvider> = {
  scrapecreators: scrapeCreatorsProvider,
  "graph-api": graphApiProvider,
};

function activeProvider(): PlatformProvider {
  const name = process.env.META_PROVIDER ?? "scrapecreators";
  const provider = providers[name];
  if (!provider) {
    throw new Error(`Unknown META_PROVIDER "${name}". Valid options: ${Object.keys(providers).join(", ")}`);
  }
  return provider;
}

async function checkPublisher(publisher: PublisherIdentifiers): Promise<PlatformCheckResult> {
  return activeProvider().checkPublisher(publisher);
}

export const metaProvider: PlatformProvider & { name: "meta" } = {
  name: "meta",
  checkPublisher,
};
