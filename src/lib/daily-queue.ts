import "server-only";
import {
  isCurrentQualification,
  type QualificationReport,
} from "@/lib/high-precision";

import { and, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  companies,
  dailyLeadQueue,
  intelligenceEvents,
  opportunityScores,
  sdrIntelligence,
  verticals,
} from "@/db/schema";
import {
  dateInSaoPaulo,
  isForbiddenSectorCompany,
  isValidVerticalClassification,
} from "@/lib/domain";
import {
  mergeWhyNow,
  rankByTrigger,
  selectBestTrigger,
  TRIGGER_WINDOW_DAYS,
  type TriggerEventInput,
  type TriggerSignal,
} from "@/lib/trigger-signals";

export type DailyQueueItem = {
  id: string;
  companyId: string;
  companyName: string;
  verticalId?: string;
  rank: number;
  status: string;
  opportunityScore: number;
  confidenceScore: number;
  recommendedSolution: string;
  whyNow?: string;
};

function isEligibleQueueCompany(company: {
  name?: string;
  companyName?: string;
  tradeName: string | null;
  domain: string | null;
  vertical: string;
  subsegment: string | null;
  description: string | null;
  analysisMetadata: unknown;
}) {
  const name = company.name ?? company.companyName;
  if (!name) return false;
  if (
    !company.subsegment ||
    !isValidVerticalClassification(company.vertical, company.subsegment)
  )
    return false;

  const metadata =
    company.analysisMetadata && typeof company.analysisMetadata === "object"
      ? (company.analysisMetadata as Record<string, unknown>)
      : {};
  if (
    !isCurrentQualification(
      metadata.qualification as QualificationReport | undefined,
    )
  )
    return false;
  const text = (key: string) =>
    typeof metadata[key] === "string" ? metadata[key] : undefined;

  return !isForbiddenSectorCompany({
    name,
    tradeName: company.tradeName ?? undefined,
    domain: company.domain ?? undefined,
    coreBusiness: text("coreBusiness"),
    description: company.description ?? undefined,
    classificationReason: text("classificationReason"),
  }).forbidden;
}

/** Most relevant dated public trigger per account in the last TRIGGER_WINDOW_DAYS. */
async function loadRecentTriggers(
  companyIds: string[],
  now: Date,
): Promise<Map<string, TriggerSignal>> {
  const triggers = new Map<string, TriggerSignal>();
  if (!companyIds.length) return triggers;
  const since = new Date(now.getTime() - TRIGGER_WINDOW_DAYS * 86_400_000);
  const rows = await getDb()
    .select({
      companyId: intelligenceEvents.companyId,
      eventType: intelligenceEvents.eventType,
      verificationStatus: intelligenceEvents.verificationStatus,
      title: intelligenceEvents.title,
      sourceName: intelligenceEvents.sourceName,
      sourceUrl: intelligenceEvents.sourceUrl,
      publishedAt: intelligenceEvents.publishedAt,
      occurredAt: intelligenceEvents.occurredAt,
      deadlineAt: intelligenceEvents.deadlineAt,
    })
    .from(intelligenceEvents)
    .where(
      and(
        inArray(intelligenceEvents.companyId, companyIds),
        or(
          gte(intelligenceEvents.occurredAt, since),
          gte(intelligenceEvents.publishedAt, since),
        ),
      ),
    );
  const byCompany = new Map<string, TriggerEventInput[]>();
  for (const row of rows) {
    if (!row.companyId) continue;
    const list = byCompany.get(row.companyId) ?? [];
    list.push(row);
    byCompany.set(row.companyId, list);
  }
  for (const [companyId, events] of byCompany) {
    const best = selectBestTrigger(events, now);
    if (best) triggers.set(companyId, best);
  }
  return triggers;
}

export async function buildDailyLeadQueue(
  date = dateInSaoPaulo(),
  limit = 30,
  cooldownDays = 90,
) {
  const db = getDb();
  const now = new Date();
  const candidates = await db
    .select({
      companyId: companies.id,
      name: companies.name,
      tradeName: companies.tradeName,
      domain: companies.domain,
      verticalId: companies.verticalId,
      vertical: verticals.name,
      subsegment: companies.subsegment,
      description: companies.description,
      analysisMetadata: companies.analysisMetadata,
      opportunityScore: opportunityScores.opportunityScore,
      confidenceScore: opportunityScores.confidenceScore,
      purchaseFitScore: opportunityScores.purchaseFitScore,
      hasFinancialEvidence: opportunityScores.hasFinancialEvidence,
      recommendedSolution: companies.suggestedSolution,
      whyNow: sdrIntelligence.whyNow,
    })
    .from(companies)
    .innerJoin(verticals, eq(verticals.id, companies.verticalId))
    .innerJoin(opportunityScores, eq(opportunityScores.companyId, companies.id))
    .leftJoin(sdrIntelligence, eq(sdrIntelligence.companyId, companies.id))
    .where(
      and(
        isNull(companies.deletedAt),
        eq(verticals.active, true),
        eq(companies.qualificationStatus, "READY"),
        or(isNull(companies.cooldownUntil), lte(companies.cooldownUntil, now)),
        // Accounts excluded by the user (already worked, event clients, etc.) stay out until the date.
        or(isNull(companies.exclusionUntil), lt(companies.exclusionUntil, date)),
      ),
    )
    .orderBy(
      desc(opportunityScores.opportunityScore),
      desc(opportunityScores.confidenceScore),
    )
    .limit(limit * 8);

  const perVerticalLimit = Math.max(2, Math.ceil(limit / 5));
  const verticalCounts = new Map<string, number>();
  // Gates first (taxonomy, ICP >= 50, financial evidence); triggers only reorder survivors.
  const qualified = candidates
    .filter(isEligibleQueueCompany)
    .filter(
      (candidate) =>
        candidate.purchaseFitScore !== null &&
        candidate.purchaseFitScore !== undefined &&
        candidate.purchaseFitScore >= 50 &&
        candidate.hasFinancialEvidence === true,
    );
  const triggers = await loadRecentTriggers(
    qualified.map((candidate) => candidate.companyId),
    now,
  );
  const selected = rankByTrigger(qualified, triggers)
    .filter((candidate) => {
      const key = candidate.verticalId ?? "unclassified";
      const count = verticalCounts.get(key) ?? 0;
      if (count >= perVerticalLimit) return false;
      verticalCounts.set(key, count + 1);
      return true;
    })
    .slice(0, limit);

  let rank = 1;
  for (const candidate of selected) {
    if (!candidate.recommendedSolution) continue;
    const [inserted] = await db
      .insert(dailyLeadQueue)
      .values({
        queueDate: date,
        companyId: candidate.companyId,
        rank,
        status: "READY",
        opportunityScore: candidate.opportunityScore,
        confidenceScore: candidate.confidenceScore,
        recommendedSolution: candidate.recommendedSolution,
        whyNow: mergeWhyNow(candidate.trigger, candidate.whyNow),
      })
      .onConflictDoNothing({
        target: [dailyLeadQueue.queueDate, dailyLeadQueue.companyId],
      })
      .returning({ id: dailyLeadQueue.id });
    if (!inserted) continue;
    const cooldownUntil = new Date(now.getTime() + cooldownDays * 86_400_000);
    await db
      .update(companies)
      .set({
        lastSuggestedAt: now,
        cooldownUntil,
        timesSuggested: sql`${companies.timesSuggested} + 1`,
        updatedAt: now,
      })
      .where(eq(companies.id, candidate.companyId));
    rank += 1;
  }
  return rank - 1;
}

export async function updateDailyQueueItem(
  id: string,
  input: {
    status: "READY" | "CLAIMED" | "CONTACTED" | "SNOOZED" | "DISMISSED";
    actor?: string;
    outcome?: string;
    note?: string;
  },
) {
  const now = new Date();
  const [updated] = await getDb()
    .update(dailyLeadQueue)
    .set({
      status: input.status,
      claimedBy: input.status === "CLAIMED" ? input.actor : undefined,
      claimedAt: input.status === "CLAIMED" ? now : undefined,
      completedAt: ["CONTACTED", "DISMISSED"].includes(input.status)
        ? now
        : undefined,
      outcome: input.outcome,
      outcomeNote: input.note,
      updatedAt: now,
    })
    .where(eq(dailyLeadQueue.id, id))
    .returning({ companyId: dailyLeadQueue.companyId });
  if (!updated) return false;
  if (input.status === "CONTACTED")
    await getDb()
      .update(companies)
      .set({ lastContactedAt: now, updatedAt: now })
      .where(eq(companies.id, updated.companyId));
  return true;
}

export async function listDailyLeadQueue(
  date = dateInSaoPaulo(),
): Promise<DailyQueueItem[]> {
  const rows = await getDb()
    .select({
      id: dailyLeadQueue.id,
      companyId: dailyLeadQueue.companyId,
      companyName: companies.name,
      tradeName: companies.tradeName,
      domain: companies.domain,
      verticalId: companies.verticalId,
      vertical: verticals.name,
      subsegment: companies.subsegment,
      description: companies.description,
      analysisMetadata: companies.analysisMetadata,
      rank: dailyLeadQueue.rank,
      status: dailyLeadQueue.status,
      opportunityScore: dailyLeadQueue.opportunityScore,
      confidenceScore: dailyLeadQueue.confidenceScore,
      recommendedSolution: dailyLeadQueue.recommendedSolution,
      whyNow: dailyLeadQueue.whyNow,
    })
    .from(dailyLeadQueue)
    .innerJoin(companies, eq(companies.id, dailyLeadQueue.companyId))
    .innerJoin(verticals, eq(verticals.id, companies.verticalId))
    .where(and(eq(dailyLeadQueue.queueDate, date), eq(verticals.active, true)))
    .orderBy(dailyLeadQueue.rank);
  return rows.filter(isEligibleQueueCompany).map((row) => ({
    id: row.id,
    companyId: row.companyId,
    companyName: row.companyName,
    verticalId: row.verticalId ?? undefined,
    rank: row.rank,
    status: row.status,
    opportunityScore: row.opportunityScore,
    confidenceScore: row.confidenceScore,
    recommendedSolution: row.recommendedSolution,
    whyNow: row.whyNow ?? undefined,
  }));
}
