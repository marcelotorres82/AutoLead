import "server-only";

import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/db";
import {
  agentControls,
  agentTasks,
  companies,
  companyEvidence,
  engineeringBacklog,
  opportunityScores,
  researchRuns,
  sources,
  technicalSignals,
  verticals,
} from "@/db/schema";
import { recordAuditLog } from "@/lib/audit-log";
import { dateInSaoPaulo, type Solution } from "@/lib/domain";
import { enqueueResearch } from "@/lib/enqueue-research";
import {
  insertAgentTaskWithinQuota,
  researchSearchesSql,
} from "@/lib/search-quota";
import { env, integrationStatus } from "@/lib/env";
import {
  calculateEvidenceFirstScores,
  passesEvidenceGate,
  recommendedSolutionFromScores,
  type EvidenceRecord,
} from "@/lib/evidence-intelligence";
import {
  buildHunterSearchQueries,
  buildSentinelSearchQueries,
  fetchPncpRfps,
  fetchPncpSearchRfps,
  parseCyberIncidentFromSource,
  parseRfpFromSearchResult,
  type IntelligenceEventRecord,
} from "@/lib/intelligence-events";
import { upsertIntelligenceEvents } from "@/lib/intelligence-repository";
import { MultiSearchProvider } from "@/lib/providers/multi-search";
import { fetchBrazilCyberHeadlines } from "@/lib/providers/gdelt";
import { calculatePurchaseFitScore } from "@/lib/purchase-fit";
import {
  AGENT_DEFINITIONS,
  agentNames,
  checkQuotaGuard,
  computeNextRunIso,
  GLOBAL_DEFAULT_LIMITS,
  hasRequiredAgentIntegrations,
  type AgentName,
  type AgentOperationalStatus,
  type AgentStatusView,
  type AgentTaskView,
} from "@/lib/agents/registry";

const LEASE_TTL_MS = 10 * 60_000;

function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/(?:Bearer|token|key|secret|password)[=:\s]+\S+/gi, "[REDACTED]")
    .slice(0, 320);
}

function isAgentConfigured(agentName: AgentName): boolean {
  return hasRequiredAgentIntegrations(agentName, integrationStatus());
}

export async function getGlobalUsageMetrics(): Promise<{
  searchesToday: number;
  aiCallsToday: number;
  monthlyCostUsd: number;
  limits: {
    maxSearchesPerRun: number;
    maxAiCallsPerRun: number;
    dailySearchQuota: number;
    dailyAiQuota: number;
    monthlyBudgetUsd: number;
  };
}> {
  const defaults = {
    maxSearchesPerRun: GLOBAL_DEFAULT_LIMITS.maxSearchesPerRun,
    maxAiCallsPerRun: GLOBAL_DEFAULT_LIMITS.maxAiCallsPerRun,
    dailySearchQuota: GLOBAL_DEFAULT_LIMITS.dailySearchQuota,
    dailyAiQuota: GLOBAL_DEFAULT_LIMITS.dailyAiQuota,
    monthlyBudgetUsd: GLOBAL_DEFAULT_LIMITS.monthlyBudgetUsd,
  };

  if (!isDatabaseConfigured()) {
    return {
      searchesToday: 0,
      aiCallsToday: 0,
      monthlyCostUsd: 0,
      limits: defaults,
    };
  }

  const db = getDb();
  const todayStr = dateInSaoPaulo();
  const todayStart = new Date(`${todayStr}T00:00:00-03:00`);
  const monthStart = new Date(`${todayStr.slice(0, 7)}-01T00:00:00-03:00`);

  const [atlasControl, taskToday, runsToday, taskMonth, runsMonth] =
    await Promise.all([
      db
        .select()
        .from(agentControls)
        .where(eq(agentControls.agentName, "ATLAS"))
        .limit(1),
      db
        .select({
          searches: sql<number>`coalesce(sum(${agentTasks.searchCount}), 0)::int`,
          aiCalls: sql<number>`coalesce(sum(${agentTasks.aiCallCount}), 0)::int`,
        })
        .from(agentTasks)
        .where(
          and(
            gte(agentTasks.createdAt, todayStart),
            eq(agentTasks.dryRun, false),
          ),
        ),
      db
        .select({ searches: researchSearchesSql(todayStr) })
        .from(sql`(select 1) as uma_linha`),
      db
        .select({
          cost: sql<number>`coalesce(sum(${agentTasks.estimatedCost}::numeric), 0)::float`,
        })
        .from(agentTasks)
        .where(
          and(
            gte(agentTasks.createdAt, monthStart),
            eq(agentTasks.dryRun, false),
          ),
        ),
      db
        .select({
          cost: sql<number>`coalesce(sum(${researchRuns.estimatedCost}::numeric), 0)::float`,
        })
        .from(researchRuns)
        .where(gte(researchRuns.createdAt, monthStart)),
    ]);

  const ctrl = atlasControl[0];
  return {
    searchesToday:
      (taskToday[0]?.searches ?? 0) + (runsToday[0]?.searches ?? 0),
    aiCallsToday: taskToday[0]?.aiCalls ?? 0,
    monthlyCostUsd: Number(
      ((taskMonth[0]?.cost ?? 0) + (runsMonth[0]?.cost ?? 0)).toFixed(4),
    ),
    limits: {
      maxSearchesPerRun: GLOBAL_DEFAULT_LIMITS.maxSearchesPerRun,
      maxAiCallsPerRun: GLOBAL_DEFAULT_LIMITS.maxAiCallsPerRun,
      dailySearchQuota:
        ctrl?.dailySearchQuota ?? GLOBAL_DEFAULT_LIMITS.dailySearchQuota,
      dailyAiQuota: 0,
      monthlyBudgetUsd: 0,
    },
  };
}

export async function listAgentStatuses(): Promise<{
  agents: AgentStatusView[];
  tasks: AgentTaskView[];
  usage: Awaited<ReturnType<typeof getGlobalUsageMetrics>>;
  configured: boolean;
}> {
  const usage = await getGlobalUsageMetrics();
  const configured = isDatabaseConfigured();
  const now = new Date();

  if (!configured) {
    return {
      configured: false,
      usage,
      tasks: [],
      agents: agentNames.map((name) => {
        const def = AGENT_DEFINITIONS[name];
        return {
          name,
          displayName: def.displayName,
          role: def.role,
          description: def.description,
          scheduleLabel: def.scheduleLabel,
          scheduleCron: def.scheduleCron,
          status: "not_configured",
          paused: false,
          costBearing: def.costBearing,
          lastRunAt: null,
          nextRunAt: computeNextRunIso(name, now),
          lastDurationMs: null,
          lastResultCount: 0,
          lastError: null,
          monthlyCostUsd: 0,
          dailySearchesUsed: 0,
          dailyAiCallsUsed: 0,
          progress: null,
        };
      }),
    };
  }

  const db = getDb();
  const todayStart = new Date(`${dateInSaoPaulo(now)}T00:00:00-03:00`);
  const monthStart = new Date(
    `${dateInSaoPaulo(now).slice(0, 7)}-01T00:00:00-03:00`,
  );

  const [controls, recentTasks, perAgentDaily, perAgentMonth] =
    await Promise.all([
      db.select().from(agentControls),
      db
        .select()
        .from(agentTasks)
        .orderBy(desc(agentTasks.createdAt))
        .limit(40),
      db
        .select({
          agentName: agentTasks.agentName,
          searches: sql<number>`coalesce(sum(${agentTasks.searchCount}), 0)::int`,
          aiCalls: sql<number>`coalesce(sum(${agentTasks.aiCallCount}), 0)::int`,
        })
        .from(agentTasks)
        .where(
          and(
            gte(agentTasks.createdAt, todayStart),
            eq(agentTasks.dryRun, false),
          ),
        )
        .groupBy(agentTasks.agentName),
      db
        .select({
          agentName: agentTasks.agentName,
          cost: sql<number>`coalesce(sum(${agentTasks.estimatedCost}::numeric), 0)::float`,
        })
        .from(agentTasks)
        .where(
          and(
            gte(agentTasks.createdAt, monthStart),
            eq(agentTasks.dryRun, false),
          ),
        )
        .groupBy(agentTasks.agentName),
    ]);

  const controlByAgent = new Map(controls.map((c) => [c.agentName, c]));
  const dailyByAgent = new Map(perAgentDaily.map((d) => [d.agentName, d]));
  const monthByAgent = new Map(perAgentMonth.map((m) => [m.agentName, m]));

  const agents: AgentStatusView[] = agentNames.map((name) => {
    const def = AGENT_DEFINITIONS[name];
    const ctrl = controlByAgent.get(name);
    const activeTask = recentTasks.find(
      (t) => t.agentName === name && t.status === "RUNNING",
    );
    const agentConfigured = isAgentConfigured(name);

    let status: AgentOperationalStatus = "idle";
    if (!agentConfigured) {
      status = "not_configured";
    } else if (ctrl?.paused) {
      status = "paused";
    } else if (activeTask) {
      status = "running";
    } else if (ctrl?.lastStatus === "failed") {
      status = "failed";
    }

    return {
      name,
      displayName: def.displayName,
      role: def.role,
      description: def.description,
      scheduleLabel: def.scheduleLabel,
      scheduleCron: ctrl?.scheduleCron ?? def.scheduleCron,
      status,
      paused: Boolean(ctrl?.paused),
      costBearing: def.costBearing,
      lastRunAt: ctrl?.lastRunAt?.toISOString() ?? null,
      nextRunAt: ctrl?.nextRunAt?.toISOString() ?? computeNextRunIso(name, now),
      lastDurationMs: ctrl?.lastDurationMs ?? null,
      lastResultCount: ctrl?.lastResultCount ?? 0,
      lastError: ctrl?.lastError ?? null,
      monthlyCostUsd: Number((monthByAgent.get(name)?.cost ?? 0).toFixed(4)),
      dailySearchesUsed: dailyByAgent.get(name)?.searches ?? 0,
      dailyAiCallsUsed: dailyByAgent.get(name)?.aiCalls ?? 0,
      progress: null,
    };
  });

  const tasks: AgentTaskView[] = recentTasks.map((t) => ({
    id: t.id,
    agentName: t.agentName as AgentName,
    taskType: t.taskType,
    status: t.status,
    dryRun: t.dryRun,
    attempts: t.attempts,
    maxAttempts: t.maxAttempts,
    searchCount: t.searchCount,
    aiCallCount: t.aiCallCount,
    estimatedCost: Number(t.estimatedCost ?? 0),
    durationMs: t.durationMs ?? null,
    errorMessage: t.errorMessage ?? null,
    scheduledFor: t.scheduledFor.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null,
  }));

  return { agents, tasks, usage, configured: true };
}

export async function setAgentPaused(
  target: AgentName | "ALL",
  paused: boolean,
  actorEmail?: string | null,
) {
  if (!isDatabaseConfigured()) {
    throw new Error("Banco de dados não configurado");
  }
  const db = getDb();
  const targets = target === "ALL" ? [...agentNames] : [target];
  const now = new Date();

  for (const name of targets) {
    await db
      .insert(agentControls)
      .values({
        agentName: name,
        paused,
        scheduleCron: AGENT_DEFINITIONS[name].scheduleCron,
        nextRunAt: new Date(computeNextRunIso(name, now)),
        lastStatus: paused ? "paused" : "idle",
      })
      .onConflictDoUpdate({
        target: agentControls.agentName,
        set: {
          paused,
          lastStatus: paused ? "paused" : "idle",
          updatedAt: now,
        },
      });
  }

  await recordAuditLog({
    actorEmail,
    action: paused ? "AGENT_PAUSED" : "AGENT_RESUMED",
    entity: "agent_controls",
    entityId: target,
    metadata: { targets, paused },
  });

  return { target, paused, updated: targets.length };
}

export async function updateGlobalQuotas(
  input: {
    dailySearchQuota: number;
    dailyAiQuota: number;
    monthlyBudgetUsd: number;
  },
  actorEmail?: string | null,
) {
  if (!isDatabaseConfigured()) {
    throw new Error("Banco de dados não configurado");
  }
  const db = getDb();
  const now = new Date();
  await db
    .insert(agentControls)
    .values({
      agentName: "ATLAS",
      scheduleCron: AGENT_DEFINITIONS.ATLAS.scheduleCron,
      dailySearchQuota: input.dailySearchQuota,
      dailyAiQuota: 0,
      monthlyBudgetUsd: "0.00",
    })
    .onConflictDoUpdate({
      target: agentControls.agentName,
      set: {
        dailySearchQuota: input.dailySearchQuota,
        dailyAiQuota: 0,
        monthlyBudgetUsd: "0.00",
        updatedAt: now,
      },
    });

  await recordAuditLog({
    actorEmail,
    action: "QUOTAS_UPDATED",
    entity: "agent_controls",
    entityId: "ATLAS",
    metadata: input,
  });
}

async function runOracleBackfill(): Promise<{
  evaluated: number;
  ready: number;
}> {
  const db = getDb();
  const rows = await db
    .select({
      company: companies,
      verticalName: verticals.name,
      opp: opportunityScores,
    })
    .from(companies)
    .leftJoin(verticals, eq(companies.verticalId, verticals.id))
    .leftJoin(opportunityScores, eq(opportunityScores.companyId, companies.id))
    .where(
      and(
        isNull(companies.deletedAt),
        isNull(opportunityScores.purchaseFitScore),
      ),
    )
    .limit(50);

  let evaluated = 0;
  let ready = 0;

  for (const row of rows) {
    const [evRows, sigRows] = await Promise.all([
      db
        .select({ evidence: companyEvidence, source: sources })
        .from(companyEvidence)
        .innerJoin(sources, eq(companyEvidence.sourceId, sources.id))
        .where(eq(companyEvidence.companyId, row.company.id)),
      db
        .select()
        .from(technicalSignals)
        .where(eq(technicalSignals.companyId, row.company.id)),
    ]);

    const evidenceRecords: EvidenceRecord[] = evRows.map(
      ({ evidence, source }) => ({
        type: (evidence.evidenceType as EvidenceRecord["type"]) ?? "other",
        statementKind:
          (evidence.statementKind as EvidenceRecord["statementKind"]) ?? "FACT",
        claim: evidence.content,
        sourceUrl: source.url,
        sourceTitle: source.title,
        publisher: source.domain,
        publishedAt: source.publishedAt?.toISOString(),
        collectedAt: evidence.collectedAt.toISOString(),
        excerpt: evidence.excerpt ?? undefined,
        confidence: evidence.confidence,
        sourceQuality: evidence.sourceQuality,
        freshnessScore: evidence.freshnessScore,
        verified: evidence.verified,
        relevantSolutions: (evidence.relevantSolutions ?? []).filter(
          (v): v is Solution =>
            ["API Security", "WAAP", "Guardicore"].includes(v),
        ),
      }),
    );

    const signals = sigRows.map((s) => ({
      type: s.type,
      value: s.value,
      sourceUrl: s.sourceUrl,
      detectionMethod:
        (s.detectionMethod as "search" | "website" | "manual") ?? "search",
      confidence: s.confidence,
      detectedAt: s.detectedAt.toISOString(),
    }));

    const scores = calculateEvidenceFirstScores(evidenceRecords, signals);
    const solution = recommendedSolutionFromScores(scores);
    const gate = passesEvidenceGate(scores, evidenceRecords, solution);
    const purchaseFit = calculatePurchaseFitScore({
      vertical: row.verticalName ?? undefined,
      recommendedSolution: solution,
      evidence: evidenceRecords,
      technicalSignals: signals,
    });

    const isReady = gate.passed && purchaseFit.eligible;
    if (isReady) ready += 1;
    evaluated += 1;

    await db
      .insert(opportunityScores)
      .values({
        companyId: row.company.id,
        digitalExposureScore: scores.digitalExposureScore,
        waapScore: scores.waapScore,
        apiSecurityScore: scores.apiSecurityScore,
        guardicoreScore: scores.guardicoreScore,
        confidenceScore: scores.confidenceScore,
        opportunityScore: scores.opportunityScore,
        evidenceCount: scores.evidenceCount,
        independentSourceCount: scores.independentSourceCount,
        algorithmVersion: scores.algorithmVersion,
        purchaseFitScore: purchaseFit.score,
        purchaseFitVersion: purchaseFit.version,
        hasFinancialEvidence: purchaseFit.hasFinancialEvidence,
        purchaseFitBreakdown: purchaseFit,
        breakdown: {
          gate: gate.reasons,
          purchaseFitReasons: purchaseFit.reasons,
        },
      })
      .onConflictDoUpdate({
        target: opportunityScores.companyId,
        set: {
          purchaseFitScore: purchaseFit.score,
          purchaseFitVersion: purchaseFit.version,
          hasFinancialEvidence: purchaseFit.hasFinancialEvidence,
          purchaseFitBreakdown: purchaseFit,
          updatedAt: new Date(),
        },
      });

    await db
      .update(companies)
      .set({
        qualificationStatus: isReady ? "READY" : "NEEDS_RESEARCH",
        updatedAt: new Date(),
      })
      .where(eq(companies.id, row.company.id));
  }

  return { evaluated, ready };
}

async function runHephaestusReview(): Promise<{ createdItems: number }> {
  const db = getDb();
  // Inspect only sanitized internal task/run failures — never external web text
  const recentFailures = await db
    .select()
    .from(agentTasks)
    .where(eq(agentTasks.status, "FAILED"))
    .orderBy(desc(agentTasks.createdAt))
    .limit(5);

  if (!recentFailures.length) return { createdItems: 0 };

  const firstFailure = recentFailures[0];
  const title = `Investigar falha recorrente no agente ${firstFailure.agentName}`;
  const existing = await db
    .select({ id: engineeringBacklog.id })
    .from(engineeringBacklog)
    .where(
      and(
        eq(engineeringBacklog.title, title),
        inArray(engineeringBacklog.status, ["OPEN", "IN_REVIEW", "PR_OPEN"]),
      ),
    )
    .limit(1);

  if (existing.length) return { createdItems: 0 };

  // Bounded: at most 1 improvement item per cycle
  await db.insert(engineeringBacklog).values({
    title,
    category: "reliability",
    severity: "medium",
    status: "OPEN",
    sourceError: sanitizeErrorMessage(
      firstFailure.errorMessage ?? "Erro não especificado",
    ),
    notes:
      "Gerado automaticamente pelo ciclo isolado HEPHAESTUS a partir de logs sanitizados. Requer revisão e aprovação humana antes de qualquer PR.",
  });
  return { createdItems: 1 };
}

/**
 * Avisa no Telegram quando um agente agendado falha, no máximo uma vez por
 * agente por dia. O Hobby da Vercel guarda logs por só 1 hora, então sem isso
 * uma falha das 6h passa despercebida. Nunca lança erro: o alerta é opcional.
 */
export async function notifyAgentFailure(
  agentName: AgentName,
  displayName: string,
  errorMessage: string,
  failedAt: Date = new Date(),
) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return { sent: false };
  try {
    const { sendDeduplicatedTelegramAlert } = await import("@/lib/telegram");
    const { escapeTelegramHtml } = await import("@/lib/providers/telegram");
    const result = await sendDeduplicatedTelegramAlert({
      dedupeKey: `agent-failure:${agentName}:${dateInSaoPaulo(failedAt)}`,
      chatId: env.TELEGRAM_CHAT_ID,
      category: "AGENT_FAILURE",
      htmlText: [
        `⚠️ <b>${escapeTelegramHtml(displayName)}</b> falhou na execução de hoje.`,
        escapeTelegramHtml(errorMessage.slice(0, 300)),
        "Detalhes em /agents no AutoLead.",
      ].join("\n"),
      payload: { agentName },
    });
    return { sent: result.sent };
  } catch {
    return { sent: false };
  }
}

export async function runAgentTask(input: {
  agentName: AgentName;
  dryRun?: boolean;
  actorEmail?: string | null;
  trigger?: string;
  idempotencyKey?: string;
}) {
  if (!isDatabaseConfigured()) {
    throw new Error(
      "Banco de dados não configurado; execute somente em ambiente com Neon conectado.",
    );
  }
  const db = getDb();
  const def = AGENT_DEFINITIONS[input.agentName];
  const dryRun = Boolean(input.dryRun);
  const now = new Date();
  if (!dryRun && !isAgentConfigured(input.agentName)) {
    throw new Error(
      `Integrações obrigatórias para ${def.displayName} não configuradas.`,
    );
  }

  // Check pause state
  const [ctrl] = await db
    .select()
    .from(agentControls)
    .where(eq(agentControls.agentName, input.agentName))
    .limit(1);
  if (ctrl?.paused) {
    throw new Error(`Agente ${input.agentName} está pausado.`);
  }

  // Reclaim expired leases before checking lock
  await db
    .update(agentTasks)
    .set({
      status: "FAILED",
      errorMessage: "Lease expirado antes da conclusão",
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(agentTasks.agentName, input.agentName),
        eq(agentTasks.status, "RUNNING"),
        lt(agentTasks.leaseExpiresAt, now),
      ),
    );

  // Prevent concurrent run with active lease
  const [activeLock] = await db
    .select({ id: agentTasks.id })
    .from(agentTasks)
    .where(
      and(
        eq(agentTasks.agentName, input.agentName),
        eq(agentTasks.status, "RUNNING"),
      ),
    )
    .limit(1);
  if (activeLock) {
    throw new Error(
      `Agente ${input.agentName} já possui execução em andamento.`,
    );
  }

  // Check global quotas (skipped in dry-run)
  if (!dryRun) {
    const usage = await getGlobalUsageMetrics();
    const quota = checkQuotaGuard({
      searchesToday: usage.searchesToday,
      aiCallsToday: usage.aiCallsToday,
      monthlyCostUsd: usage.monthlyCostUsd,
      plannedSearches: def.defaultMaxSearchesPerRun,
      plannedAiCalls: def.defaultMaxAiCallsPerRun,
      limits: usage.limits,
    });
    if (!quota.allowed) {
      throw new Error(quota.reason ?? "Quota operacional atingida.");
    }
  }

  const idempotencyKey =
    input.idempotencyKey ??
    `${input.agentName}:${dateInSaoPaulo(now)}:${Date.now()}`;

  // A checagem acima só evita trabalho; quem decide é esta, atômica com o
  // registro. As buscas do ARGUS são reservadas pela pesquisa que ele cria.
  const planned = dryRun ? 0 : def.defaultMaxSearchesPerRun;
  const taskId = await insertAgentTaskWithinQuota({
    date: dateInSaoPaulo(now),
    agentName: input.agentName,
    taskType: input.trigger ?? "manual",
    idempotencyKey,
    dryRun,
    leaseOwner: `atlas-${process.pid}`,
    leaseExpiresAt: new Date(now.getTime() + LEASE_TTL_MS),
    startedAt: now,
    input: { trigger: input.trigger ?? "manual", dryRun },
    planned,
    reserved: input.agentName === "ARGUS" ? 0 : planned,
  });

  if (!taskId) {
    return { status: "duplicate" as const, idempotencyKey };
  }

  const startedMs = Date.now();
  let searchCount = 0;
  const aiCallCount = 0;
  let resultCount = 0;
  let output: Record<string, unknown> = {};

  try {
    if (dryRun) {
      output = {
        dryRun: true,
        message: `Simulação concluída para ${input.agentName} sem chamadas de rede ou notificações.`,
      };
    } else if (input.agentName === "ARGUS") {
      const run = await enqueueResearch(
        dateInSaoPaulo(now),
        `argus-${Date.now()}`,
      );
      searchCount = 0; // Tracked inside researchRuns
      resultCount = run.foundCount;
      output = { researchRunId: run.id, status: run.status };
    } else if (input.agentName === "SENTINEL") {
      const searchProvider = new MultiSearchProvider();
      const query = buildSentinelSearchQueries()[0];
      searchCount = 2;
      const settled = await Promise.allSettled([
        searchProvider.search(query, 12),
        fetchBrazilCyberHeadlines(),
      ]);
      const parsed: IntelligenceEventRecord[] = [];
      const sourceErrors = settled.flatMap((item) =>
        item.status === "rejected" ? [sanitizeErrorMessage(item.reason)] : [],
      );
      for (const item of settled) {
        if (item.status !== "fulfilled") continue;
        for (const result of item.value) {
          const event = parseCyberIncidentFromSource(result, now);
          if (event) parsed.push(event);
        }
      }
      if (settled.every((item) => item.status === "rejected")) {
        throw new Error("SENTINEL: " + sourceErrors.join(" | "));
      }
      const saved = await upsertIntelligenceEvents(parsed);
      resultCount = saved.inserted + saved.updated;
      output = { parsed: parsed.length, sourceErrors, ...saved };
    } else if (input.agentName === "HUNTER") {
      // PNCP is independent of the public web index; a successful empty query is not an outage.
      // The full-text search finds open security notices; the listing is a wider sample.
      const query = buildHunterSearchQueries()[0];
      searchCount = 4;
      const [searchResult, pncpResult, webResult] = await Promise.allSettled([
        fetchPncpSearchRfps({ now }),
        fetchPncpRfps({ daysBack: 7, maxPages: 3, now }),
        new MultiSearchProvider().search(query, 12),
      ]);
      const pncpSearch =
        searchResult.status === "fulfilled"
          ? searchResult.value
          : {
              events: [],
              errors: [sanitizeErrorMessage(searchResult.reason)],
              successfulQueries: 0,
            };
      const pncp =
        pncpResult.status === "fulfilled"
          ? pncpResult.value
          : {
              events: [],
              errors: [sanitizeErrorMessage(pncpResult.reason)],
              successfulPages: 0,
            };
      const byKey = new Map<string, IntelligenceEventRecord>();
      for (const event of [...pncpSearch.events, ...pncp.events]) {
        if (!byKey.has(event.dedupeKey)) byKey.set(event.dedupeKey, event);
      }
      const webErrors =
        webResult.status === "rejected"
          ? [sanitizeErrorMessage(webResult.reason)]
          : [];
      if (webResult.status === "fulfilled") {
        for (const result of webResult.value) {
          const event = parseRfpFromSearchResult(result, now);
          if (event && !byKey.has(event.dedupeKey))
            byKey.set(event.dedupeKey, event);
        }
      }
      const parsed = [...byKey.values()];
      if (
        pncpSearch.successfulQueries === 0 &&
        pncp.successfulPages === 0 &&
        webResult.status === "rejected"
      ) {
        throw new Error(
          "HUNTER: " +
            [...pncpSearch.errors, ...pncp.errors, ...webErrors].join(" | "),
        );
      }
      const saved = await upsertIntelligenceEvents(parsed);
      resultCount = saved.inserted + saved.updated;
      output = {
        pncpSearchCount: pncpSearch.events.length,
        pncpSearchQueries: pncpSearch.successfulQueries,
        pncpSearchErrors: pncpSearch.errors,
        pncpCount: pncp.events.length,
        pncpPages: pncp.successfulPages,
        pncpErrors: pncp.errors,
        webErrors,
        totalParsed: parsed.length,
        ...saved,
      };
    } else if (input.agentName === "ORACLE") {
      const res = await runOracleBackfill();
      resultCount = res.evaluated;
      output = res;
    } else if (input.agentName === "HEPHAESTUS") {
      const res = await runHephaestusReview();
      resultCount = res.createdItems;
      output = res;
    } else if (input.agentName === "IRIS") {
      // Dynamic import to avoid circular deps
      const { sendVerifiedDailyDigest } = await import("@/lib/telegram");
      const res = await sendVerifiedDailyDigest();
      resultCount = res.sent;
      output = res;
    } else if (
      input.agentName === "ATLAS" ||
      input.agentName === "AEGIS_HERMES"
    ) {
      const usage = await getGlobalUsageMetrics();
      output = {
        checkedAt: now.toISOString(),
        searchesToday: usage.searchesToday,
        aiCallsToday: usage.aiCallsToday,
        monthlyCostUsd: usage.monthlyCostUsd,
        integrations: integrationStatus(),
        envConfigured: Boolean(env.DATABASE_URL),
      };
      resultCount = 1;
    }

    const durationMs = Date.now() - startedMs;
    const completedAt = new Date();
    // Conservative cost estimate when provider doesn't return exact billing
    const estimatedCost = 0;

    await db
      .update(agentTasks)
      .set({
        status: "COMPLETED",
        searchCount,
        aiCallCount,
        estimatedCost: String(estimatedCost),
        durationMs,
        output,
        completedAt,
        leaseExpiresAt: null,
        updatedAt: completedAt,
      })
      .where(eq(agentTasks.id, taskId));

    await db
      .insert(agentControls)
      .values({
        agentName: input.agentName,
        scheduleCron: def.scheduleCron,
        lastRunAt: completedAt,
        nextRunAt: new Date(computeNextRunIso(input.agentName, completedAt)),
        lastStatus: "idle",
        lastError: null,
        lastDurationMs: durationMs,
        lastResultCount: resultCount,
      })
      .onConflictDoUpdate({
        target: agentControls.agentName,
        set: {
          lastRunAt: completedAt,
          nextRunAt: new Date(computeNextRunIso(input.agentName, completedAt)),
          lastStatus: "idle",
          lastError: null,
          lastDurationMs: durationMs,
          lastResultCount: resultCount,
          updatedAt: completedAt,
        },
      });

    await recordAuditLog({
      actorEmail: input.actorEmail,
      action: "AGENT_TASK_COMPLETED",
      entity: "agent_tasks",
      entityId: taskId,
      metadata: {
        agentName: input.agentName,
        dryRun,
        durationMs,
        resultCount,
        searchCount,
      },
    });

    return {
      status: "completed" as const,
      taskId,
      dryRun,
      durationMs,
      resultCount,
      output,
    };
  } catch (error) {
    const durationMs = Date.now() - startedMs;
    const sanitized = sanitizeErrorMessage(error);
    const failedAt = new Date();

    await db
      .update(agentTasks)
      .set({
        status: "FAILED",
        searchCount,
        aiCallCount,
        durationMs,
        errorMessage: sanitized,
        completedAt: failedAt,
        leaseExpiresAt: null,
        updatedAt: failedAt,
      })
      .where(eq(agentTasks.id, taskId));

    await db
      .insert(agentControls)
      .values({
        agentName: input.agentName,
        scheduleCron: def.scheduleCron,
        lastRunAt: failedAt,
        nextRunAt: new Date(computeNextRunIso(input.agentName, failedAt)),
        lastStatus: "failed",
        lastError: sanitized,
        lastDurationMs: durationMs,
      })
      .onConflictDoUpdate({
        target: agentControls.agentName,
        set: {
          lastRunAt: failedAt,
          nextRunAt: new Date(computeNextRunIso(input.agentName, failedAt)),
          lastStatus: "failed",
          lastError: sanitized,
          lastDurationMs: durationMs,
          updatedAt: failedAt,
        },
      });

    await recordAuditLog({
      actorEmail: input.actorEmail,
      action: "AGENT_TASK_FAILED",
      entity: "agent_tasks",
      entityId: taskId,
      metadata: { agentName: input.agentName, error: sanitized },
    });

    if (!dryRun) {
      await notifyAgentFailure(
        input.agentName,
        def.displayName,
        sanitized,
        failedAt,
      );
    }

    throw new Error(sanitized);
  }
}

export async function retryAgentTask(
  taskId: string,
  actorEmail?: string | null,
) {
  if (!isDatabaseConfigured()) {
    throw new Error("Banco de dados não configurado");
  }
  const db = getDb();
  const [task] = await db
    .select()
    .from(agentTasks)
    .where(eq(agentTasks.id, taskId))
    .limit(1);
  if (!task) throw new Error("Tarefa não encontrada");
  if (task.status !== "FAILED") {
    throw new Error("Apenas tarefas com falha podem ser reexecutadas");
  }
  if (task.attempts >= task.maxAttempts) {
    throw new Error(
      `Limite máximo de tentativas atingido (${task.attempts}/${task.maxAttempts}).`,
    );
  }
  return runAgentTask({
    agentName: task.agentName as AgentName,
    dryRun: task.dryRun,
    actorEmail,
    trigger: `retry-${task.id.slice(0, 8)}`,
  });
}
