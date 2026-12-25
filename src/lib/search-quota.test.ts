import { drizzle } from "drizzle-orm/pg-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

/**
 * Regressão (#4): só `runAgentTask` checava a quota diária de buscas. As
 * pesquisas manual, de leads, do Telegram, do cron e a atualização de empresa
 * passavam direto, e as que ainda estavam em execução contavam como zero.
 */

type Query = { sql: string; params: unknown[] };
const batches: Query[][] = [];
let inserted: { id: string }[] = [];
let state = { used: 0, quota: 48, taken: false };

const proxy = drizzle(async () => ({ rows: [] }), { schema });
const db = Object.assign(proxy, {
  execute: (query: unknown) => query,
  batch: async (items: never[]) => {
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const dialect = new PgDialect();
    batches.push(items.map((item) => dialect.sqlToQuery(item)));
    return [{ rows: [{}] }, { rows: inserted }, { rows: [state] }];
  },
});
vi.mock("@/db", () => ({ getDb: () => db, isDatabaseConfigured: () => true }));

const {
  insertRunWithinQuota,
  recordRunSearches,
  PLANNED_SEARCHES,
  plannedSearchesForKind,
  SearchQuotaExceededError,
} = await import("@/lib/search-quota");
const { buildLeadSearchQueries } = await import("@/lib/lead-domain");
const { AGENT_DEFINITIONS, GLOBAL_DEFAULT_LIMITS } = await import(
  "@/lib/agents/registry"
);

const input = { date: "2026-12-25", kind: "manual-1", metadata: {} };

describe("quota diária de buscas ao enfileirar", () => {
  beforeEach(() => {
    batches.length = 0;
    inserted = [];
    state = { used: 0, quota: 48, taken: false };
  });

  it("trava antes de inserir, no mesmo batch, e devolve o id", async () => {
    inserted = [{ id: "run-1" }];
    await expect(insertRunWithinQuota(input)).resolves.toBe("run-1");
    expect(batches).toHaveLength(1);
    const [lock, insert] = batches[0];
    expect(lock.sql).toContain("pg_advisory_xact_lock");
    expect(insert.sql).toMatch(/insert into "research_runs"[\s\S]+where[\s\S]+<=/);
    expect(insert.params).toContain(PLANNED_SEARCHES.companies);
  });

  it("recusa com os números da quota quando nada é inserido", async () => {
    state = { used: 41, quota: 48, taken: false };
    const attempt = insertRunWithinQuota(input);
    await expect(attempt).rejects.toBeInstanceOf(SearchQuotaExceededError);
    await expect(attempt).rejects.toThrow("41/48");
  });

  it("chave já usada não é falta de quota", async () => {
    state = { used: 48, quota: 48, taken: true };
    await expect(insertRunWithinQuota(input)).resolves.toBeNull();
  });

  it("nova tentativa sem quota não busca de novo", async () => {
    inserted = [{ id: "run-1" }];
    await expect(recordRunSearches("run-1", 8)).resolves.toBeUndefined();
    expect(batches[0][0].sql).toContain("pg_advisory_xact_lock");
    inserted = [];
    state = { used: 48, quota: 48, taken: false };
    await expect(recordRunSearches("run-1", 8)).rejects.toBeInstanceOf(
      SearchQuotaExceededError,
    );
  });

  it("reserva o máximo de cada tipo de pesquisa", () => {
    expect(plannedSearchesForKind("leads-abc-1")).toBe(PLANNED_SEARCHES.leads);
    expect(plannedSearchesForKind("company-refresh-abc-1")).toBe(
      PLANNED_SEARCHES.companyRefresh,
    );
    for (const kind of ["daily", "manual-1", "telegram-1", "argus-1"])
      expect(plannedSearchesForKind(kind)).toBe(PLANNED_SEARCHES.companies);
  });

  it("o planejado acompanha o que as pesquisas executam", () => {
    const queries = buildLeadSearchQueries({
      companyId: "c1",
      companyName: "Loja Teste",
      domain: "loja-teste.example.com.br",
      solution: "API Security",
      titles: ["CISO"],
    } as unknown as Parameters<typeof buildLeadSearchQueries>[0]);
    expect(queries).toHaveLength(PLANNED_SEARCHES.leads);
    expect(AGENT_DEFINITIONS.ARGUS.defaultMaxSearchesPerRun).toBe(
      PLANNED_SEARCHES.companies,
    );
    for (const planned of Object.values(PLANNED_SEARCHES))
      expect(planned).toBeLessThanOrEqual(
        GLOBAL_DEFAULT_LIMITS.maxSearchesPerRun,
      );
  });
});
