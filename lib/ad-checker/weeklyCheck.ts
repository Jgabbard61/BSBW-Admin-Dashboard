import { adCheckerPrisma } from "@/lib/ad-checker/db";
import { metaProvider } from "@/lib/ad-checker/services/meta";
import { googleProvider } from "@/lib/ad-checker/services/google";
import { computePlatformActivity, getWeekStart } from "@/lib/ad-checker/activity";
import type { PlatformCheckResult, PublisherIdentifiers } from "@/lib/ad-checker/services/shared/types";
import type { CheckStatus as PrismaCheckStatus, Platform } from "@/lib/generated/ad-checker-client";

export interface WeeklyRunSummary {
  runId: string;
  publishersChecked: number;
  meta: { active: number; notDetected: number; failed: number };
  google: { active: number; notDetected: number; failed: number };
  activeBoth: number;
  durationMs: number;
}

async function saveCheckResult(
  publisherId: string,
  platform: Platform,
  result: PlatformCheckResult,
  weekOf: Date,
  runId: string,
) {
  const check = await adCheckerPrisma.adCheck.create({
    data: {
      publisherId,
      platform,
      status: result.status as PrismaCheckStatus,
      weekOf,
      adsFound: result.status === "ACTIVE",
      adCount: result.adCount,
      provider: result.provider,
      queryUsed: result.queryUsed,
      error: result.error,
      sourceUrl: result.sourceUrl,
      executionMeta: result.executionMeta as object | undefined,
      runId,
    },
  });

  if (result.ads.length > 0) {
    await adCheckerPrisma.detectedAd.createMany({
      data: result.ads.map((ad) => ({
        publisherId,
        checkId: check.id,
        platform,
        externalAdId: ad.externalAdId,
        advertiserId: ad.advertiserId,
        advertiserName: ad.advertiserName,
        status: ad.status,
        firstSeen: ad.firstSeen,
        lastSeen: ad.lastSeen,
        landingDomain: ad.landingDomain,
        landingUrl: ad.landingUrl,
        format: ad.format,
        sourceUrl: ad.sourceUrl,
        rawMetadata: ad.rawMetadata as object | undefined,
      })),
    });
  }

  return check;
}

async function recomputeActivity(publisherId: string, asOf: Date) {
  const [metaChecks, googleChecks] = await Promise.all([
    adCheckerPrisma.adCheck.findMany({
      where: { publisherId, platform: "META" },
      select: { weekOf: true, status: true, checkedAt: true },
    }),
    adCheckerPrisma.adCheck.findMany({
      where: { publisherId, platform: "GOOGLE" },
      select: { weekOf: true, status: true, checkedAt: true },
    }),
  ]);

  const meta = computePlatformActivity(metaChecks, asOf);
  const google = computePlatformActivity(googleChecks, asOf);

  await adCheckerPrisma.publisherActivity.upsert({
    where: { publisherId },
    create: {
      publisherId,
      metaCurrentStatus: meta.currentStatus,
      metaLastActiveAt: meta.lastActiveAt,
      metaConsecutiveWeeks: meta.consecutiveWeeks,
      metaActiveWeeksLast4: meta.activeWeeksLast4,
      metaActiveWeeksLast8: meta.activeWeeksLast8,
      metaActiveWeeksLast12: meta.activeWeeksLast12,
      googleCurrentStatus: google.currentStatus,
      googleLastActiveAt: google.lastActiveAt,
      googleConsecutiveWeeks: google.consecutiveWeeks,
      googleActiveWeeksLast4: google.activeWeeksLast4,
      googleActiveWeeksLast8: google.activeWeeksLast8,
      googleActiveWeeksLast12: google.activeWeeksLast12,
    },
    update: {
      metaCurrentStatus: meta.currentStatus,
      metaLastActiveAt: meta.lastActiveAt,
      metaConsecutiveWeeks: meta.consecutiveWeeks,
      metaActiveWeeksLast4: meta.activeWeeksLast4,
      metaActiveWeeksLast8: meta.activeWeeksLast8,
      metaActiveWeeksLast12: meta.activeWeeksLast12,
      googleCurrentStatus: google.currentStatus,
      googleLastActiveAt: google.lastActiveAt,
      googleConsecutiveWeeks: google.consecutiveWeeks,
      googleActiveWeeksLast4: google.activeWeeksLast4,
      googleActiveWeeksLast8: google.activeWeeksLast8,
      googleActiveWeeksLast12: google.activeWeeksLast12,
    },
  });

  return { meta: meta.currentStatus, google: google.currentStatus };
}

export async function runWeeklyCheck(triggeredBy: "manual" | "cron" | "cli" = "manual"): Promise<WeeklyRunSummary> {
  const start = Date.now();
  const now = new Date();
  const weekOf = getWeekStart(now);

  const run = await adCheckerPrisma.checkRun.create({ data: { triggeredBy } });

  const publishers = await adCheckerPrisma.publisher.findMany({ where: { isActive: true } });

  const tally = {
    meta: { active: 0, notDetected: 0, failed: 0 },
    google: { active: 0, notDetected: 0, failed: 0 },
    activeBoth: 0,
  };

  for (const publisher of publishers) {
    const identifiers: PublisherIdentifiers = publisher;

    const [metaResult, googleResult] = await Promise.all([
      metaProvider.checkPublisher(identifiers).catch(
        (err): PlatformCheckResult => ({
          status: "CHECK_FAILED",
          provider: "meta",
          error: err instanceof Error ? err.message : String(err),
          ads: [],
        }),
      ),
      googleProvider.checkPublisher(identifiers).catch(
        (err): PlatformCheckResult => ({
          status: "CHECK_FAILED",
          provider: "google",
          error: err instanceof Error ? err.message : String(err),
          ads: [],
        }),
      ),
    ]);

    await saveCheckResult(publisher.id, "META", metaResult, weekOf, run.id);
    await saveCheckResult(publisher.id, "GOOGLE", googleResult, weekOf, run.id);
    await recomputeActivity(publisher.id, now);

    if (metaResult.status === "ACTIVE") tally.meta.active++;
    else if (metaResult.status === "NOT_DETECTED") tally.meta.notDetected++;
    else tally.meta.failed++;

    if (googleResult.status === "ACTIVE") tally.google.active++;
    else if (googleResult.status === "NOT_DETECTED") tally.google.notDetected++;
    else tally.google.failed++;

    if (metaResult.status === "ACTIVE" && googleResult.status === "ACTIVE") tally.activeBoth++;
  }

  const durationMs = Date.now() - start;

  await adCheckerPrisma.checkRun.update({
    where: { id: run.id },
    data: {
      finishedAt: new Date(),
      publishersChecked: publishers.length,
      metaActive: tally.meta.active,
      metaNotDetected: tally.meta.notDetected,
      metaFailed: tally.meta.failed,
      googleActive: tally.google.active,
      googleNotDetected: tally.google.notDetected,
      googleFailed: tally.google.failed,
      activeBoth: tally.activeBoth,
      summary: { ...tally, durationMs, publishersChecked: publishers.length },
    },
  });

  return { runId: run.id, publishersChecked: publishers.length, ...tally, durationMs };
}
