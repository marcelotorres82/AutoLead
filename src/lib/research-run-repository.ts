import "server-only";

import { and, asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { researchRuns, researchStageRuns } from "@/db/schema";
import {
  activeRunSql,
  insertRunWithinQuota,
  requeueUnstartedRun,
  RUN_DEAD_AFTER_MS,
} from "@/lib/search-quota";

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

/** Execução que parou sem registrar o fim (função ou workflow morreu). */
function isDeadRun(row: typeof researchRuns.$inferSelect) {
  return (
    ["queued", "running"].includes(row.status) &&
    Date.now() - row.updatedAt.getTime() > RUN_DEAD_AFTER_MS
  );
}

/** Na fila e sem workflow registrado: outro pedido ainda pode estar iniciando. */
function isAwaitingStart(row: typeof researchRuns.$inferSelect) {
  const { workflowRunId } = (row.metadata ?? {}) as ResearchRunMetadata;
  return row.status === "queued" && !workflowRunId;
}

function toView(
  row: typeof researchRuns.$inferSelect,
  stages: Array<typeof researchStageRuns.$inferSelect> = [],
): ResearchRunView {
  const metadata = (row.metadata ?? {}) as ResearchRunMetadata;
  // Só na leitura: se o workflow voltar, o banco segue valendo. Sem isto a
  // tela mostraria "Na fila" e consultaria a execução a cada 3 s para sempre.
  const dead = isDeadRun(row);
  const errors = (row.errors ?? []) as string[];
  return {
    id: row.id,
    date: row.runDate,
    kind: row.kind,
    status: dead ? "failed" : row.status,
    provider: row.provider ?? undefined,
    model: row.model ?? undefined,
    searchCount: row.searchCount ?? 0,
    foundCount: row.foundCount ?? 0,
    duplicateCount: row.duplicateCount ?? 0,
    durationMs: row.durationMs ?? undefined,
    estimatedCost: Number(row.estimatedCost ?? 0),
    errors: dead
      ? ["Interrompida: sem atualização há mais de 1 hora.", ...errors]
      : errors,
    criteria: metadata.criteria,
    stage: dead ? "failed" : (metadata.stage ?? row.status),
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

/**
 * Registra a pesquisa ou devolve a já registrada com a mesma chave. Só quem
 * recebe `created: true` inicia o workflow; `awaitingStart` indica que outro
 * pedido a registrou há pouco e o workflow ainda não está confirmado.
 */
export async function createResearchRun(
  date: string,
  kind: string,
  criteria?: string,
): Promise<{ run: ResearchRunView; created: boolean; awaitingStart: boolean }> {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(researchRuns)
    .where(and(eq(researchRuns.runDate, date), eq(researchRuns.kind, kind)))
    .limit(1);
  if (existing) {
    const { startFailed } = (existing.metadata ?? {}) as ResearchRunMetadata;
    const unstarted =
      isAwaitingStart(existing) ||
      (existing.status === "failed" && startFailed === true);
    if (!unstarted)
      return { run: toView(existing), created: false, awaitingStart: false };
    const requeued = await requeueUnstartedRun({
      id: existing.id,
      date,
      kind,
    });
    // Relê também quando outro reenvio a reiniciou primeiro.
    const [current] = await db
      .select()
      .from(researchRuns)
      .where(eq(researchRuns.id, existing.id))
      .limit(1);
    if (!current) throw new Error("Falha ao reiniciar a pesquisa");
    return {
      run: toView(current),
      created: requeued,
      awaitingStart: !requeued && isAwaitingStart(current),
    };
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
  return {
    run: toView(row),
    created: id !== null,
    awaitingStart: id === null && isAwaitingStart(row),
  };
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

/**
 * Pesquisa de leads em andamento para a empresa. Uma execução morta não conta:
 * ela bloquearia novas pesquisas da mesma empresa para sempre.
 */
export async function findActiveLeadResearchRun(companyId: string) {
  const [row] = await getDb()
    .select()
    .from(researchRuns)
    .where(
      and(
        activeRunSql,
        sql`${researchRuns.metadata} ->> 'researchType' = 'leads'`,
        sql`${researchRuns.metadata} ->> 'companyId' = ${companyId}`,
      ),
    )
    .orderBy(desc(researchRuns.createdAt))
    .limit(1);
  return row ? toView(row) : null;
}

/**
 * Junta `patch` aos metadados num só UPDATE: quem enfileira e o workflow
 * gravam ao mesmo tempo, e ler antes de gravar perderia um dos dois.
 */
export async function updateResearchRunMetadata(
  id: string,
  patch: ResearchRunMetadata,
) {
  await getDb()
    .update(researchRuns)
    .set({
      metadata: sql`coalesce(${researchRuns.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(researchRuns.id, id));
}

/**
 * Grava o id do workflow já iniciado e relê a execução. Nunca lança: falhar
 * aqui marcaria como falha, ou repetiria, uma pesquisa em andamento.
 */
export async function confirmRunStarted(id: string, workflowRunId: string) {
  try {
    await updateResearchRunMetadata(id, { workflowRunId });
    return await getResearchRun(id);
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "research_workflow_id_not_saved",
        runId: id,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
    return null;
  }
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
