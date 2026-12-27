import "server-only";

import { and, asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { researchRuns, researchStageRuns } from "@/db/schema";
import { insertRunWithinQuota, requeueUnstartedRun } from "@/lib/search-quota";

export type ResearchRunMetadata = {
  criteria?: string;
  stage?: string;
  progress?: number;
  workflowRunId?: string;
  researchType?: "companies" | "leads" | "company-refresh";
  companyId?: string;
  companyName?: string;
  /** O workflow não chegou a iniciar: a execução pode voltar para a fila. */
  startFailed?: boolean;
};

export type ResearchRunView = {
  id: string;
  date: string;
  kind: string;
  status: string;
  provider?: string;
  model?: string;
  searchCount: number;
  foundCount: number;
  duplicateCount: number;
  durationMs?: number;
  estimatedCost: number;
  errors: string[];
  criteria?: string;
  stage: string;
  progress: number;
  createdAt: string;
  completedAt?: string;
  researchType?: "companies" | "leads" | "company-refresh";
  companyId?: string;
  companyName?: string;
  stages?: Array<{
    id: string;
    stage: string;
    status: string;
    attempt: number;
    provider?: string;
    durationMs?: number;
    inputTokens: number;
    outputTokens: number;
    error?: string;
  }>;
};

function toView(
  row: typeof researchRuns.$inferSelect,
  stages: Array<typeof researchStageRuns.$inferSelect> = [],
): ResearchRunView {
  const metadata = (row.metadata ?? {}) as ResearchRunMetadata;
  return {
    id: row.id,
    date: row.runDate,
    kind: row.kind,
    status: row.status,
    provider: row.provider ?? undefined,
    model: row.model ?? undefined,
    searchCount: row.searchCount ?? 0,
    foundCount: row.foundCount ?? 0,
    duplicateCount: row.duplicateCount ?? 0,
    durationMs: row.durationMs ?? undefined,
    estimatedCost: Number(row.estimatedCost ?? 0),
    errors: (row.errors ?? []) as string[],
    criteria: metadata.criteria,
    stage: metadata.stage ?? row.status,
    progress: metadata.progress ?? (row.status === "completed" ? 100 : 0),
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString(),
    researchType: metadata.researchType,
    companyId: metadata.companyId,
    companyName: metadata.companyName,
    stages: stages.map((stage) => ({
      id: stage.id,
      stage: stage.stage,
      status: stage.status,
      attempt: stage.attempt,
      provider: stage.provider ?? undefined,
      durationMs: stage.durationMs ?? undefined,
      inputTokens: stage.inputTokens,
      outputTokens: stage.outputTokens,
      error: stage.errorMessage ?? undefined,
    })),
  };
}

export async function createResearchRun(
  date: string,
  kind: string,
  criteria?: string,
) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(researchRuns)
    .where(and(eq(researchRuns.runDate, date), eq(researchRuns.kind, kind)))
    .limit(1);
  if (existing) {
    const { startFailed } = (existing.metadata ?? {}) as ResearchRunMetadata;
    if (existing.status !== "failed" || startFailed !== true)
      return { run: toView(existing), created: false };
    const requeued = await requeueUnstartedRun({
      id: existing.id,
      date,
      kind,
    });
    // Relê também quando outro reenvio a reiniciou primeiro.
    const run = await getResearchRun(existing.id);
    if (!run) throw new Error("Falha ao reiniciar a pesquisa");
    return { run, created: requeued };
  }
  // Uma execução já registrada volta acima, sem depender da quota.
  const id = await insertRunWithinQuota({
    date,
    kind,
    metadata: { criteria, stage: "queued", progress: 5 },
  });
  const [row] = await db
    .select()
    .from(researchRuns)
    .where(and(eq(researchRuns.runDate, date), eq(researchRuns.kind, kind)))
    .limit(1);
  if (!row) throw new Error("Falha ao registrar a pesquisa");
  return { run: toView(row), created: id !== null };
}

export async function getResearchRun(id: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(researchRuns)
    .where(eq(researchRuns.id, id))
    .limit(1);
  if (!row) return null;
  const stages = await db
    .select()
    .from(researchStageRuns)
    .where(eq(researchStageRuns.researchRunId, id))
    .orderBy(asc(researchStageRuns.startedAt));
  return toView(row, stages);
}

export async function listResearchRuns(limit = 20) {
  const db = getDb();
  const rows = await db
    .select()
    .from(researchRuns)
    .orderBy(desc(researchRuns.createdAt))
    .limit(limit);
  if (!rows.length) return [];
  const stages = await db
    .select()
    .from(researchStageRuns)
    .where(
      inArray(
        researchStageRuns.researchRunId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(researchStageRuns.startedAt));
  const byRun = new Map<string, typeof stages>();
  for (const stage of stages) {
    const items = byRun.get(stage.researchRunId) ?? [];
    items.push(stage);
    byRun.set(stage.researchRunId, items);
  }
  return rows.map((row) => toView(row, byRun.get(row.id)));
}

export async function findActiveLeadResearchRun(companyId: string) {
  const rows = await getDb()
    .select()
    .from(researchRuns)
    .where(inArray(researchRuns.status, ["queued", "running"]))
    .orderBy(desc(researchRuns.createdAt))
    .limit(100);
  const row = rows.find((item) => {
    const metadata = (item.metadata ?? {}) as ResearchRunMetadata;
    return (
      metadata.researchType === "leads" && metadata.companyId === companyId
    );
  });
  return row ? toView(row) : null;
}

export async function updateResearchRunMetadata(
  id: string,
  patch: ResearchRunMetadata,
) {
  const db = getDb();
  const [row] = await db
    .select({ metadata: researchRuns.metadata })
    .from(researchRuns)
    .where(eq(researchRuns.id, id))
    .limit(1);
  await db
    .update(researchRuns)
    .set({
      metadata: {
        ...((row?.metadata ?? {}) as ResearchRunMetadata),
        ...patch,
      },
      updatedAt: new Date(),
    })
    .where(eq(researchRuns.id, id));
}

/**
 * Marca que o workflow não iniciou, só se a execução ainda está na fila:
 * `start()` pode falhar depois de o workflow ter sido aceito e começado.
 * Devolve `false` se ela já saiu da fila.
 */
export async function markResearchRunStartFailed(id: string, message: string) {
  const patch = { stage: "failed", progress: 100, startFailed: true };
  const updated = await getDb()
    .update(researchRuns)
    .set({
      status: "failed",
      errors: [message],
      metadata: sql`coalesce(${researchRuns.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(researchRuns.id, id), eq(researchRuns.status, "queued")))
    .returning({ id: researchRuns.id });
  return updated.length > 0;
}

export async function markResearchRunFailed(id: string, message: string) {
  const db = getDb();
  const [row] = await db
    .select({ metadata: researchRuns.metadata })
    .from(researchRuns)
    .where(eq(researchRuns.id, id))
    .limit(1);
  await db
    .update(researchRuns)
    .set({
      status: "failed",
      errors: [message],
      metadata: {
        ...((row?.metadata ?? {}) as ResearchRunMetadata),
        stage: "failed",
        progress: 100,
      },
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(researchRuns.id, id));
}

/**
 * Rodadas anteriores de pesquisa de empresas com o mesmo critério (ou sem
 * critério). Serve para variar as buscas e para saber se a última rodada
 * igual trouxe empresas novas.
 */
export async function summarizePreviousCompanyResearch(
  runId: string,
  criteria?: string,
) {
  const db = getDb();
  const requested = criteria?.trim();
  const sameCriteria = requested
    ? sql`trim(${researchRuns.metadata} ->> 'criteria') = ${requested}`
    : sql`trim(coalesce(${researchRuns.metadata} ->> 'criteria', '')) = ''`;
  const companyResearch = sql`coalesce(${researchRuns.metadata} ->> 'researchType', 'companies') = 'companies'`;
  const previous = and(ne(researchRuns.id, runId), sameCriteria, companyResearch);
  const [totals] = await db
    .select({ total: count() })
    .from(researchRuns)
    .where(previous);
  const [last] = await db
    .select({ foundCount: researchRuns.foundCount })
    .from(researchRuns)
    .where(and(previous, eq(researchRuns.status, "completed")))
    .orderBy(desc(researchRuns.completedAt))
    .limit(1);
  return {
    previousRuns: Number(totals?.total ?? 0),
    lastFoundCount: last ? (last.foundCount ?? 0) : null,
  };
}
