import { adCheckerPrisma } from "@/lib/ad-checker/db";
import type { CheckStatus, Platform } from "@/lib/generated/ad-checker-client";

export interface PublisherRow {
  id: string;
  name: string;
  companyName: string | null;
  domain: string | null;
  metaStatus: CheckStatus | null;
  metaAdCount: number | null;
  metaSourceUrl: string | null;
  metaError: string | null;
  metaConsecutiveWeeks: number;
  googleStatus: CheckStatus | null;
  googleAdCount: number | null;
  googleSourceUrl: string | null;
  googleError: string | null;
  googleConsecutiveWeeks: number;
  lastCheckedAt: Date | null;
}

function latestByPlatform(
  checks: { platform: Platform; status: CheckStatus; checkedAt: Date; adCount: number | null; sourceUrl: string | null; error: string | null }[],
  platform: Platform,
) {
  return checks.filter((c) => c.platform === platform).sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime())[0];
}

export async function getPublisherRows(): Promise<PublisherRow[]> {
  const publishers = await adCheckerPrisma.publisher.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    include: {
      activitySnapshot: true,
      adChecks: {
        orderBy: { checkedAt: "desc" },
        take: 10,
        select: { platform: true, status: true, checkedAt: true, adCount: true, sourceUrl: true, error: true },
      },
    },
  });

  return publishers.map((p) => {
    const meta = latestByPlatform(p.adChecks, "META");
    const google = latestByPlatform(p.adChecks, "GOOGLE");
    return {
      id: p.id,
      name: p.name,
      companyName: p.companyName,
      domain: p.domain,
      metaStatus: meta?.status ?? null,
      metaAdCount: meta?.adCount ?? null,
      metaSourceUrl: meta?.sourceUrl ?? null,
      metaError: meta?.error ?? null,
      metaConsecutiveWeeks: p.activitySnapshot?.metaConsecutiveWeeks ?? 0,
      googleStatus: google?.status ?? null,
      googleAdCount: google?.adCount ?? null,
      googleSourceUrl: google?.sourceUrl ?? null,
      googleError: google?.error ?? null,
      googleConsecutiveWeeks: p.activitySnapshot?.googleConsecutiveWeeks ?? 0,
      lastCheckedAt: meta?.checkedAt ?? google?.checkedAt ?? null,
    };
  });
}
