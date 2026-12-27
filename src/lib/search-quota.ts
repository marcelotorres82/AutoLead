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

/** Prefixos de `research_runs.kind`; qualquer outro é pesquisa de empresas. */
export const LEAD_RUN_PREFIX = "leads-";
export const COMPANY_REFRESH_RUN_PREFIX = "company-refresh-";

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
 * planejado. Sem atualização há mais de 1 hora, a execução é tida como morta
 * e deixa de reservar quota.
 */
export function researchSearchesSql(date: string | SQL) {
  return sql<number>`(select coalesce(sum(case
    when ${researchRuns.status} in ('queued', 'running')
      and ${researchRuns.updatedAt} > now() - interval '1 hour'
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
 */
export async function insertRunWithinQuota(input: {
  date: string;
  kind: string;
  provider?: string;
  metadata: Record<string, unknown>;
}): Promise<string | null> {
  const db = getDb();
  const { date, kind } = input;
  const planned = plannedSearchesForKind(kind);
  const [, inserted, state] = await db.batch([
    db.execute(quotaLockSql),
    db.execute<{ id: string }>(sql`
      insert into ${researchRuns} (run_date, kind, status, provider, metadata)
      select ${date}::date, ${kind}::text, 'queued', ${input.provider ?? null}::text, ${JSON.stringify(input.metadata)}::jsonb
      where ${usedSearchesSql(date)} + ${planned}::int <= ${dailyLimitSql}
      on conflict (run_date, kind) do nothing
      returning id`),
    db.execute<{ used: number; quota: number; taken: boolean }>(sql`
      select ${usedSearchesSql(date)} as used, ${dailyLimitSql} as quota,
        exists(select 1 from ${researchRuns}
          where ${researchRuns.runDate} = ${date}::date
            and ${researchRuns.kind} = ${kind}) as taken`),
  ]);
  const id = inserted.rows[0]?.id;
  if (id) return id;
  const { used, quota, taken } = state.rows[0];
  if (taken) return null;
  throw new SearchQuotaExceededError(used, quota, planned);
}

/**
 * Soma buscas ao total da execução, antes de fazê-las. A primeira tentativa
 * usa a reserva feita ao enfileirar; cada nova tentativa do workflow repete as
 * buscas e por isso precisa caber na quota de novo, sob a mesma trava.
 */
export async function recordRunSearches(runId: string, searches: number) {
  const db = getDb();
  const runDate = sql`(select r.run_date from ${researchRuns} r where r.id = ${runId}::uuid)`;
  const [, updated, state] = await db.batch([
    db.execute(quotaLockSql),
    db.execute<{ id: string }>(sql`
      update ${researchRuns}
      set search_count = coalesce(search_count, 0) + ${searches}::int, updated_at = now()
      where id = ${runId}::uuid and (coalesce(search_count, 0) = 0
        or ${usedSearchesSql(runDate)} + ${searches}::int <= ${dailyLimitSql})
      returning id`),
    db.execute<{ used: number; quota: number }>(
      sql`select ${usedSearchesSql(runDate)} as used, ${dailyLimitSql} as quota`,
    ),
  ]);
  if (updated.rows.length) return;
  const { used, quota } = state.rows[0];
  throw new SearchQuotaExceededError(used, quota, searches);
}
