import "server-only";

import { desc, eq, gte, isNull, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/db";
import {
  companies,
  companyFeedback,
  intelligenceEvents,
  opportunityScores,
  researchRuns,
  verticals,
} from "@/db/schema";
import { dateInSaoPaulo, solutions, verticalNames } from "@/lib/domain";
import { listAgentStatuses } from "@/lib/agents/orchestrator";

export type OverviewMetricsPayload = {
  mode: "real" | "demo";
  periodDays: number;
  generatedAt: string;
  lastCollectionAt: string | null;
  kpis: {
    eligibleCompanies: number;
    totalCompanies: number;
    avgIcpScore: number | null; // null when 0 evaluated — never 0
    evaluatedIcpCount: number;
    pendingIcpCount: number;
    newOpportunities: number;
    confirmedIncidents: number;
    totalIncidents: number;
    activeRfps: number;
    totalRfps: number;
    healthyAgents: number;
    totalAgents: number;
    monthlyCostUsd: number;
    monthlyBudgetUsd: number;
  };
  operations: {
    humanPrecisionRate: number | null; // null when 0 feedback
    positiveFeedback: number;
    totalFeedback: number;
    duplicationRate: number | null;
    totalDuplicates: number;
    totalDiscovered: number;
    verticalCoverageCount: number;
    totalCanonicalVerticals: number;
    costPerOpportunityUsd: number | null;
  };
  funnel: Array<{ stage: string; count: number; filterStatus?: string }>;
  byVertical: Array<{ vertical: string; total: number; eligible: number }>;
  bySolution: Array<{ solution: string; count: number }>;
  timeSeries: Array<{
    date: string;
    companies: number;
    incidents: number;
    rfps: number;
  }>;
  quotas: {
    searchesToday: number;
    dailySearchQuota: number;
    aiCallsToday: number;
    dailyAiQuota: number;
  };
};

export function computeAverageIcp(scores: Array<number | null | undefined>): {
  avg: number | null;
  evaluatedCount: number;
  pendingCount: number;
} {
  let sum = 0;
  let evaluatedCount = 0;
  let pendingCount = 0;
  for (const s of scores) {
    if (typeof s === "number" && Number.isFinite(s)) {
      sum += s;
      evaluatedCount += 1;
    } else {
      pendingCount += 1;
    }
  }
  return {
    avg: evaluatedCount > 0 ? Math.round((sum / evaluatedCount) * 10) / 10 : null,
    evaluatedCount,
    pendingCount,
  };
}

export function computeHumanPrecision(
  ratings: string[],
): { rate: number | null; positive: number; total: number } {
  const total = ratings.length;
  if (total === 0) return { rate: null, positive: 0, total: 0 };
  const positive = ratings.filter(
    (r) => r === "GOOD_FIT" || r === "APPROVE",
  ).length;
  return {
    rate: Math.round((positive / total) * 1000) / 10,
    positive,
    total,
  };
}

export async function getOverviewAnalytics(
  periodDays = 30,
): Promise<OverviewMetricsPayload | null> {
  if (!isDatabaseConfigured()) return null;

  const db = getDb();
  const safeDays = Math.min(90, Math.max(7, periodDays));
  const now = new Date();
  const since = new Date(now.getTime() - safeDays * 86_400_000);
  const seriesDays = Math.min(14, safeDays);
  const seriesSince = new Date(now.getTime() - (seriesDays - 1) * 86_400_000);

  const [
    companyRows,
    eventRows,
    feedbackRows,
    runRows,
    agentSummary,
    lastRunRows,
  ] = await Promise.all([
    db
      .select({
        id: companies.id,
        status: companies.status,
        qualificationStatus: companies.qualificationStatus,
        solution: companies.suggestedSolution,
        vertical: verticals.name,
        discoveredAt: companies.discoveredAt,
        reviewedAt: companies.reviewedAt,
        purchaseFitScore: opportunityScores.purchaseFitScore,
        hasFinancialEvidence: opportunityScores.hasFinancialEvidence,
      })
      .from(companies)
      .leftJoin(verticals, eq(companies.verticalId, verticals.id))
      .leftJoin(opportunityScores, eq(opportunityScores.companyId, companies.id))
      .where(isNull(companies.deletedAt)),
    db
      .select({
        eventType: intelligenceEvents.eventType,
        verificationStatus: intelligenceEvents.verificationStatus,
        deadlineAt: intelligenceEvents.deadlineAt,
        collectedAt: intelligenceEvents.collectedAt,
      })
      .from(intelligenceEvents)
      .where(gte(intelligenceEvents.collectedAt, since)),
    db
      .select({ rating: companyFeedback.rating })
      .from(companyFeedback)
      .where(gte(companyFeedback.createdAt, since)),
    db
      .select({
        foundCount: researchRuns.foundCount,
        duplicateCount: researchRuns.duplicateCount,
      })
      .from(researchRuns)
      .where(gte(researchRuns.createdAt, since)),
    listAgentStatuses(),
    db
      .select({ completedAt: researchRuns.completedAt, createdAt: researchRuns.createdAt })
      .from(researchRuns)
      .orderBy(desc(researchRuns.createdAt))
      .limit(1),
  ]);

  const isEligible = (row: (typeof companyRows)[number]) =>
    row.qualificationStatus === "READY" &&
    row.purchaseFitScore !== null &&
    row.purchaseFitScore >= 50 &&
    row.hasFinancialEvidence === true;

  const eligibleCompanies = companyRows.filter(isEligible).length;
  const icpStats = computeAverageIcp(companyRows.map((r) => r.purchaseFitScore));
  const newOpportunities = companyRows.filter(
    (r) => r.discoveredAt >= since && isEligible(r),
  ).length;

  const nowMs = now.getTime();
  const incidents = eventRows.filter((e) => e.eventType === "CYBER_INCIDENT");
  const confirmedIncidents = incidents.filter(
    (e) => e.verificationStatus === "VERIFIED",
  ).length;

  const rfps = eventRows.filter((e) => e.eventType === "RFP");
  const activeRfps = rfps.filter(
    (e) =>
      e.verificationStatus === "OPEN" &&
      (!e.deadlineAt || e.deadlineAt.getTime() >= nowMs),
  ).length;

  const healthyAgents = agentSummary.agents.filter(
    (a) => a.status === "idle" || a.status === "running",
  ).length;

  const precision = computeHumanPrecision(feedbackRows.map((f) => f.rating));
  const totalFound = runRows.reduce((s, r) => s + (r.foundCount ?? 0), 0);
  const totalDuplicates = runRows.reduce(
    (s, r) => s + (r.duplicateCount ?? 0),
    0,
  );
  const totalDiscovered = totalFound + totalDuplicates;
  const duplicationRate =
    totalDiscovered > 0
      ? Math.round((totalDuplicates / totalDiscovered) * 1000) / 10
      : null;

  const verticalStatsMap = new Map<
    string,
    { total: number; eligible: number }
  >(verticalNames.map((v) => [v, { total: 0, eligible: 0 }]));
  for (const row of companyRows) {
    if (!row.vertical) continue;
    const entry = verticalStatsMap.get(row.vertical);
    if (!entry) continue;
    entry.total += 1;
    if (isEligible(row)) entry.eligible += 1;
  }
  const byVertical = Array.from(verticalStatsMap.entries()).map(
    ([vertical, stats]) => ({ vertical, ...stats }),
  );
  const verticalCoverageCount = byVertical.filter((v) => v.total > 0).length;

  const bySolution = solutions.map((sol) => ({
    solution: sol,
    count: companyRows.filter((r) => r.solution === sol).length,
  }));

  const validatedCount = companyRows.filter(
    (r) => r.status !== "Nova" || r.reviewedAt !== null,
  ).length;
  const approvedCount = companyRows.filter(
    (r) => r.status === "Aprovada para pesquisar leads",
  ).length;

  const funnel = [
    { stage: "Descoberta", count: companyRows.length },
    { stage: "Validação", count: validatedCount },
    { stage: "Qualificação (ICP 50+)", count: eligibleCompanies },
    {
      stage: "Aprovação",
      count: approvedCount,
      filterStatus: "Aprovada para pesquisar leads",
    },
  ];

  const seriesMap = new Map<
    string,
    { companies: number; incidents: number; rfps: number }
  >();
  for (let i = 0; i < seriesDays; i += 1) {
    const day = dateInSaoPaulo(
      new Date(seriesSince.getTime() + i * 86_400_000),
    );
    seriesMap.set(day, { companies: 0, incidents: 0, rfps: 0 });
  }
  for (const row of companyRows) {
    const d = dateInSaoPaulo(row.discoveredAt);
    const bucket = seriesMap.get(d);
    if (bucket) bucket.companies += 1;
  }
  for (const ev of eventRows) {
    const d = dateInSaoPaulo(ev.collectedAt);
    const bucket = seriesMap.get(d);
    if (!bucket) continue;
    if (ev.eventType === "CYBER_INCIDENT") bucket.incidents += 1;
    if (ev.eventType === "RFP") bucket.rfps += 1;
  }
  const timeSeries = Array.from(seriesMap.entries()).map(([date, counts]) => ({
    date,
    ...counts,
  }));

  const monthlyCostUsd = agentSummary.usage.monthlyCostUsd;
  const costPerOpportunityUsd =
    eligibleCompanies > 0
      ? Math.round((monthlyCostUsd / eligibleCompanies) * 100) / 100
      : null;

  const lastCollectionAt =
    lastRunRows[0]?.completedAt?.toISOString() ??
    lastRunRows[0]?.createdAt?.toISOString() ??
    null;

  return {
    mode: "real",
    periodDays: safeDays,
    generatedAt: now.toISOString(),
    lastCollectionAt,
    kpis: {
      eligibleCompanies,
      totalCompanies: companyRows.length,
      avgIcpScore: icpStats.avg,
      evaluatedIcpCount: icpStats.evaluatedCount,
      pendingIcpCount: icpStats.pendingCount,
      newOpportunities,
      confirmedIncidents,
      totalIncidents: incidents.length,
      activeRfps,
      totalRfps: rfps.length,
      healthyAgents,
      totalAgents: agentSummary.agents.length,
      monthlyCostUsd,
      monthlyBudgetUsd: agentSummary.usage.limits.monthlyBudgetUsd,
    },
    operations: {
      humanPrecisionRate: precision.rate,
      positiveFeedback: precision.positive,
      totalFeedback: precision.total,
      duplicationRate,
      totalDuplicates,
      totalDiscovered,
      verticalCoverageCount,
      totalCanonicalVerticals: verticalNames.length,
      costPerOpportunityUsd,
    },
    funnel,
    byVertical,
    bySolution,
    timeSeries,
    quotas: {
      searchesToday: agentSummary.usage.searchesToday,
      dailySearchQuota: agentSummary.usage.limits.dailySearchQuota,
      aiCallsToday: agentSummary.usage.aiCallsToday,
      dailyAiQuota: agentSummary.usage.limits.dailyAiQuota,
    },
  };
}

export async function recordCompanyFeedback(input: {
  companyId: string;
  rating: "GOOD_FIT" | "FALSE_POSITIVE" | "REJECT" | "APPROVE";
  reason?: string;
  source: "WEB" | "TELEGRAM";
  actor: string;
}) {
  if (!isDatabaseConfigured()) {
    throw new Error("Banco de dados não configurado");
  }
  const db = getDb();
  const [inserted] = await db
    .insert(companyFeedback)
    .values({
      companyId: input.companyId,
      rating: input.rating,
      reason: input.reason?.slice(0, 500) ?? null,
      source: input.source,
      actor: input.actor,
    })
    .returning();
  return inserted;
}

export async function listCompanyFeedback(companyId: string) {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const rows = await db
    .select()
    .from(companyFeedback)
    .where(eq(companyFeedback.companyId, companyId))
    .orderBy(desc(companyFeedback.createdAt))
    .limit(20);
  return rows.map((r) => ({
    id: r.id,
    rating: r.rating,
    reason: r.reason ?? undefined,
    source: r.source,
    actor: r.actor,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getFeedbackSummaryStats() {
  if (!isDatabaseConfigured()) {
    return { positive: 0, total: 0, rate: null as number | null };
  }
  const rows = await getDb()
    .select({
      rating: companyFeedback.rating,
      count: sql<number>`count(*)::int`,
    })
    .from(companyFeedback)
    .groupBy(companyFeedback.rating);
  const total = rows.reduce((s, r) => s + r.count, 0);
  const positive = rows
    .filter((r) => r.rating === "GOOD_FIT" || r.rating === "APPROVE")
    .reduce((s, r) => s + r.count, 0);
  return {
    positive,
    total,
    rate: total > 0 ? Math.round((positive / total) * 1000) / 10 : null,
  };
}
