import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { agentControls, agentTasks, researchRuns } from "@/db/schema";
import { GLOBAL_DEFAULT_LIMITS } from "@/lib/agents/registry";

/** Máximo de buscas que cada tipo de pesquisa faz por tentativa. */
export const PLANNED_SEARCHES = {
  companies: 8,
  leads: 5,
  companyRefresh: 4,
} as const;

/**
 * Sem atualização há mais que isto, uma execução na fila ou em andamento é
 * tida como morta: não reserva quota, não bloqueia outra e aparece como falha.
 */
export const RUN_DEAD_AFTER_MS = 60 * 60_000;

const aliveSql = sql`${researchRuns.updatedAt} > now() - ${`${RUN_DEAD_AFTER_MS / 1000} seconds`}::interval`;

/** Execução na fila ou em andamento que ainda dá sinal de vida. */
export const activeRunSql = sql`(${researchRuns.status} in ('queued', 'running') and ${aliveSql})`;

/** Execução ativa cujo `kind` começa com o prefixo. */
export const activeKindSql = (prefix: string) =>
  sql`(${activeRunSql} and starts_with(${researchRuns.kind}, ${prefix}))`;

/** Prefixos de `research_runs.kind`; qualquer outro é pesquisa de empresas. */
export const LEAD_RUN_PREFIX = "leads-";
export const COMPANY_REFRESH_RUN_PREFIX = "company-refresh-";
export const leadRunPrefix = (companyId: string) =>
  `${LEAD_RUN_PREFIX}${companyId}-`;

export function plannedSearchesForKind(kind: string): number {
  if (kind.startsWith(LEAD_RUN_PREFIX)) return PLANNED_SEARCHES.leads;
  if (kind.startsWith(COMPANY_REFRESH_RUN_PREFIX))
    return PLANNED_SEARCHES.companyRefresh;
  return PLANNED_SEARCHES.companies;
}

export class SearchQuotaExceededError extends Error {
  constructor(used: number, limit: number, planned: number) {
    super(
      `Quota diária global de buscas atingida (${used}/${limit}; esta pesquisa precisa de até ${planned}).`,
    );
    this.name = "SearchQuotaExceededError";
  }
}

/**
 * Buscas das pesquisas de uma data. `search_count` só recebe o que já foi
 * buscado; por isso uma pesquisa na fila ou em execução conta pelo máximo
 * planejado. Uma execução morta (`RUN_DEAD_AFTER_MS`) deixa de reservar quota.
 */
export function researchSearchesSql(date: string | SQL) {
  return sql<number>`(select coalesce(sum(case
    when ${activeRunSql}
    then greatest(coalesce(${researchRuns.searchCount}, 0), case
      when ${researchRuns.kind} like ${`${LEAD_RUN_PREFIX}%`} then ${PLANNED_SEARCHES.leads}::int
      when ${researchRuns.kind} like ${`${COMPANY_REFRESH_RUN_PREFIX}%`} then ${PLANNED_SEARCHES.companyRefresh}::int
      else ${PLANNED_SEARCHES.companies}::int end)
    else coalesce(${researchRuns.searchCount}, 0) end), 0)::int
    from ${researchRuns} where ${researchRuns.runDate} = ${date}::date)`;
}

function agentSearchesSql(date: string | SQL) {
  const start = sql`(${date}::date::timestamp at time zone 'America/Sao_Paulo')`;
  return sql<number>`(select coalesce(sum(${agentTasks.searchCount}), 0)::int
    from ${agentTasks} where ${agentTasks.dryRun} = false
      and ${agentTasks.createdAt} >= ${start}
      and ${agentTasks.createdAt} < ${start} + interval '1 day')`;
}

const usedSearchesSql = (date: string | SQL) =>
  sql<number>`(${agentSearchesSql(date)} + ${researchSearchesSql(date)})`;

const dailyLimitSql = sql<number>`coalesce((select ${agentControls.dailySearchQuota}
  from ${agentControls} where ${agentControls.agentName} = 'ATLAS'), ${GLOBAL_DEFAULT_LIMITS.dailySearchQuota}::int)`;

const quotaLockSql = sql`select pg_advisory_xact_lock(hashtext('autolead:daily-search-quota'))`;

/**
 * Cria a execução só se ela couber na quota do dia. A trava e o INSERT vão no
 * mesmo batch (transação no neon-http), então pedidos simultâneos não passam
 * juntos pela checagem. Devolve `null` se outra execução já usa a mesma chave
 * (runDate, kind) e lança `SearchQuotaExceededError` se não houver quota.
 * Com `exclusivePrefix`, também devolve `null` se já há uma execução ativa com
 * esse prefixo de `kind` em qualquer data.
 */
export async function insertRunWithinQuota(input: {
  date: string;
  kind: string;
  provider?: string;
  metadata: Record<string, unknown>;
  exclusivePrefix?: string;
}): Promise<string | null> {
  const db = getDb();
  const { date, kind } = input;
  const planned = plannedSearchesForKind(kind);
  const busy = input.exclusivePrefix
    ? sql`exists(select 1 from ${researchRuns}
        where ${activeKindSql(input.exclusivePrefix)})`
    : sql`false`;
  const [, inserted, state] = await db.batch([
    db.execute(quotaLockSql),
    db.execute<{ id: string }>(sql`
      insert into ${researchRuns} (run_date, kind, status, provider, metadata)
      select ${date}::date, ${kind}::text, 'queued', ${input.provider ?? null}::text, ${JSON.stringify(input.metadata)}::jsonb
      where ${usedSearchesSql(date)} + ${planned}::int <= ${dailyLimitSql}
        and not ${busy}
      on conflict (run_date, kind) do nothing
      returning id`),
    db.execute<{ used: number; quota: number; taken: boolean }>(sql`
      select ${usedSearchesSql(date)} as used, ${dailyLimitSql} as quota,
        (${busy} or exists(select 1 from ${researchRuns}
          where ${researchRuns.runDate} = ${date}::date
            and ${researchRuns.kind} = ${kind})) as taken`),
  ]);
  const id = inserted.rows[0]?.id;
  if (id) return id;
  const { used, quota, taken } = state.rows[0];
  if (taken) return null;
  throw new SearchQuotaExceededError(used, quota, planned);
}

/**
 * Registra a tarefa do agente só se as buscas planejadas couberem na quota,
 * sob a mesma trava das pesquisas. `reserved` já entra em `search_count`: a
 * tarefa em andamento conta pelo máximo, e a conclusão grava o valor real. Se
 * o processo morrer, a reserva fica, porque as buscas podem ter sido feitas.
 * Devolve `null` se a chave de idempotência já foi usada.
 */
export async function insertAgentTaskWithinQuota(input: {
  date: string;
  agentName: string;
  taskType: string;
  idempotencyKey: string;
  dryRun: boolean;
  leaseOwner: string;
  leaseExpiresAt: Date;
  startedAt: Date;
  input: Record<string, unknown>;
  /** Buscas que precisam caber na quota; 0 não depende dela. */
  planned: number;
  /** Buscas contadas nesta tarefa (0 quando a pesquisa criada já as conta). */
  reserved: number;
}): Promise<string | null> {
  const db = getDb();
  const { date, planned, idempotencyKey } = input;
  const [, inserted, state] = await db.batch([
    db.execute(quotaLockSql),
    db.execute<{ id: string }>(sql`
      insert into ${agentTasks} (agent_name, task_type, status, idempotency_key,
        dry_run, attempts, lease_owner, lease_expires_at, started_at, input, search_count)
      select ${input.agentName}::text, ${input.taskType}::text, 'RUNNING', ${idempotencyKey}::text,
        ${input.dryRun}::boolean, 1, ${input.leaseOwner}::text,
        ${input.leaseExpiresAt.toISOString()}::timestamptz, ${input.startedAt.toISOString()}::timestamptz,
        ${JSON.stringify(input.input)}::jsonb, ${input.reserved}::int
      where ${planned}::int = 0
        or ${usedSearchesSql(date)} + ${planned}::int <= ${dailyLimitSql}
      on conflict (idempotency_key) do nothing
      returning id`),
    db.execute<{ used: number; quota: number; taken: boolean }>(sql`
      select ${usedSearchesSql(date)} as used, ${dailyLimitSql} as quota,
        exists(select 1 from ${agentTasks}
          where ${agentTasks.idempotencyKey} = ${idempotencyKey}) as taken`),
  ]);
  const id = inserted.rows[0]?.id;
  if (id) return id;
  const { used, quota, taken } = state.rows[0];
  if (taken) return null;
  throw new SearchQuotaExceededError(used, quota, planned);
}

/**
 * As rotas que enfileiram duram no máximo 60 s (`maxDuration`). Passado isso,
 * uma execução na fila sem `workflowRunId` é de uma função que morreu no meio.
 */
const START_ABANDONED_AFTER = "60 seconds";

/**
 * Devolve à fila uma execução cujo workflow nunca iniciou, se ela couber na
 * quota: `start()` falhou ou a função morreu antes de chamá-lo. O UPDATE condicional garante que só um de vários reenvios a reinicie.
 * Devolve `false` se ela não está (ou não está mais) nesse estado.
 */
export async function requeueUnstartedRun(run: {
  id: string;
  date: string;
  kind: string;
}): Promise<boolean> {
  const db = getDb();
  const planned = plannedSearchesForKind(run.kind);
  const unstarted = sql`${researchRuns.id} = ${run.id}::uuid
    and coalesce(${researchRuns.searchCount}, 0) = 0
    and ((${researchRuns.status} = 'failed'
        and ${researchRuns.metadata} ->> 'startFailed' = 'true')
      or (${researchRuns.status} = 'queued'
        and ${researchRuns.metadata} ->> 'workflowRunId' is null
        and ${researchRuns.updatedAt} <= now() - ${START_ABANDONED_AFTER}::interval))`;
  // Ainda na fila, ela já conta no total usado: não pode contar duas vezes.
  const extra = sql`case when ${activeRunSql} then 0 else ${planned}::int end`;
  const [, updated, state] = await db.batch([
    db.execute(quotaLockSql),
    db.execute<{ id: string }>(sql`
      update ${researchRuns}
      set status = 'queued', errors = '[]'::jsonb, completed_at = null, updated_at = now(),
        metadata = (metadata - 'startFailed') || '{"stage":"queued","progress":5}'::jsonb
      where ${unstarted}
        and ${usedSearchesSql(run.date)} + ${extra} <= ${dailyLimitSql}
      returning id`),
    db.execute<{ used: number; quota: number; unstarted: boolean }>(sql`
      select ${usedSearchesSql(run.date)} as used, ${dailyLimitSql} as quota,
        exists(select 1 from ${researchRuns} where ${unstarted}) as unstarted`),
  ]);
  if (updated.rows.length) return true;
  const { used, quota, unstarted: waiting } = state.rows[0];
  if (!waiting) return false;
  throw new SearchQuotaExceededError(used, quota, planned);
}

/**
 * Soma buscas ao total da execução, antes de fazê-las, se couberem na quota.
 * Na primeira tentativa a execução ativa já conta pelo máximo planejado; cada
 * nova tentativa do workflow repete as buscas e precisa caber de novo. A
 * primeira também é conferida: uma execução dada como morta perde a reserva, e
 * outra pode tê-la usado antes de o workflow voltar.
 */
export async function recordRunSearches(runId: string, searches: number) {
  const db = getDb();
  const runDate = sql`(select r.run_date from ${researchRuns} r where r.id = ${runId}::uuid)`;
  const [, updated, state] = await db.batch([
    db.execute(quotaLockSql),
    db.execute<{ id: string }>(sql`
      update ${researchRuns}
      set search_count = coalesce(search_count, 0) + ${searches}::int, updated_at = now()
      where id = ${runId}::uuid
        and ${usedSearchesSql(runDate)} + case
          when ${activeRunSql} and coalesce(${researchRuns.searchCount}, 0) = 0
          then 0 else ${searches}::int end <= ${dailyLimitSql}
      returning id`),
    db.execute<{ used: number; quota: number }>(
      sql`select ${usedSearchesSql(runDate)} as used, ${dailyLimitSql} as quota`,
    ),
  ]);
  if (updated.rows.length) return;
  const { used, quota } = state.rows[0];
  throw new SearchQuotaExceededError(used, quota, searches);
}
