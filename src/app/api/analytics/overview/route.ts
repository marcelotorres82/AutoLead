import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  computeAverageIcp,
  getOverviewAnalytics,
  type OverviewMetricsPayload,
} from "@/lib/analytics-repository";
import { demoCompanies } from "@/lib/demo-data";
import { dateInSaoPaulo, solutions, verticalNames } from "@/lib/domain";
import { demoMode } from "@/lib/env";
import { GLOBAL_DEFAULT_LIMITS } from "@/lib/agents/registry";

export const runtime = "nodejs";

function buildDemoOverview(periodDays: number): OverviewMetricsPayload {
  const now = new Date();
  const eligible = demoCompanies.filter(
    (c) =>
      c.qualificationStatus === "READY" &&
      (c.purchaseFitScore ?? 0) >= 50 &&
      c.hasFinancialEvidence === true,
  );
  const icp = computeAverageIcp(demoCompanies.map((c) => c.purchaseFitScore));
  const byVertical = verticalNames.map((vertical) => ({
    vertical,
    total: demoCompanies.filter((c) => c.vertical === vertical).length,
    eligible: eligible.filter((c) => c.vertical === vertical).length,
  }));
  const bySolution = solutions.map((solution) => ({
    solution,
    count: demoCompanies.filter((c) => c.solution === solution).length,
  }));
  const days = Math.min(14, periodDays);
  const timeSeries = Array.from({ length: days }, (_, idx) => {
    const d = dateInSaoPaulo(
      new Date(now.getTime() - (days - 1 - idx) * 86_400_000),
    );
    return {
      date: d,
      companies: demoCompanies.filter((c) => c.discoveredAt === d).length,
      incidents: 0,
      rfps: 0,
    };
  });

  return {
    mode: "demo",
    periodDays,
    generatedAt: now.toISOString(),
    lastCollectionAt: null,
    kpis: {
      eligibleCompanies: eligible.length,
      totalCompanies: demoCompanies.length,
      avgIcpScore: icp.avg,
      evaluatedIcpCount: icp.evaluatedCount,
      pendingIcpCount: icp.pendingCount,
      newOpportunities: eligible.length,
      confirmedIncidents: 0,
      totalIncidents: 0,
      activeRfps: 0,
      totalRfps: 0,
      healthyAgents: 0,
      totalAgents: 8,
      monthlyCostUsd: 0,
      monthlyBudgetUsd: GLOBAL_DEFAULT_LIMITS.monthlyBudgetUsd,
    },
    operations: {
      humanPrecisionRate: null,
      positiveFeedback: 0,
      totalFeedback: 0,
      duplicationRate: null,
      totalDuplicates: 0,
      totalDiscovered: demoCompanies.length,
      verticalCoverageCount: byVertical.filter((v) => v.total > 0).length,
      totalCanonicalVerticals: verticalNames.length,
      costPerOpportunityUsd: null,
    },
    funnel: [
      { stage: "Descoberta", count: demoCompanies.length },
      {
        stage: "Validação",
        count: demoCompanies.filter((c) => c.status !== "Nova").length,
      },
      { stage: "Qualificação (ICP 50+)", count: eligible.length },
      {
        stage: "Aprovação",
        count: demoCompanies.filter(
          (c) => c.status === "Aprovada para pesquisar leads",
        ).length,
        filterStatus: "Aprovada para pesquisar leads",
      },
    ],
    byVertical,
    bySolution,
    timeSeries,
    quotas: {
      searchesToday: 0,
      dailySearchQuota: GLOBAL_DEFAULT_LIMITS.dailySearchQuota,
      aiCallsToday: 0,
      dailyAiQuota: GLOBAL_DEFAULT_LIMITS.dailyAiQuota,
    },
  };
}

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const url = new URL(request.url);
  const periodDays = Math.min(
    90,
    Math.max(7, Number(url.searchParams.get("days") ?? "30") || 30),
  );

  if (demoMode) {
    return NextResponse.json(buildDemoOverview(periodDays), {
      headers: { "cache-control": "no-store" },
    });
  }

  const metrics = await getOverviewAnalytics(periodDays);
  if (!metrics) {
    return NextResponse.json(buildDemoOverview(periodDays), {
      headers: { "cache-control": "no-store" },
    });
  }

  return NextResponse.json(metrics, {
    headers: { "cache-control": "no-store" },
  });
}
