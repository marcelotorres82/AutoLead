import { drizzle } from "drizzle-orm/pg-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

/**
 * Regressão (#4): uma execução cuja função morreu ficava "na fila" para
 * sempre. O reenvio do Telegram respondia "Pesquisa iniciada" sem nada rodar,
 * a empresa não aceitava outra pesquisa de leads e a tela não parava de
 * consultar a execução.
 */

const queries: { sql: string; params: unknown[] }[] = [];
let rows: unknown[][][] = [];
const db = drizzle(
  async (sql, params) => {
    queries.push({ sql, params });
    return { rows: rows.shift() ?? [] };
  },
  { schema },
);
const requeueUnstartedRun = vi.fn();
const insertRunWithinQuota = vi.fn();
vi.mock("@/db", () => ({ getDb: () => db, isDatabaseConfigured: () => true }));
vi.mock("@/lib/search-quota", async (original) => ({
  ...(await original<typeof import("@/lib/search-quota")>()),
  requeueUnstartedRun,
  insertRunWithinQuota,
}));

const {
  confirmRunStarted,
  createResearchRun,
  findActiveLeadResearchRun,
  getResearchRun,
  updateResearchRunMetadata,
} = await import("@/lib/research-run-repository");

/** Linha de `research_runs` na ordem das colunas do schema. */
function row(
  status: string,
  metadata: Record<string, unknown>,
  ageMinutes = 0,
): unknown[] {
  const at = new Date(Date.now() - ageMinutes * 60_000).toISOString();
  return [
    "run-1", "2027-01-02", "telegram-1", status, null, null, 0, 0, 0, "0",
    null, 0, 0, 0, [], metadata, null, at, at,
  ];
}

describe("execuções presas", () => {
  beforeEach(() => {
    queries.length = 0;
    rows = [];
    vi.resetAllMocks();
  });

  it("reinicia a pesquisa na fila cuja função morreu antes do start()", async () => {
    rows = [[row("queued", {}, 5)], [row("queued", {})]];
    requeueUnstartedRun.mockResolvedValue(true);
    await expect(
      createResearchRun("2027-01-02", "telegram-1"),
    ).resolves.toMatchObject({ created: true, awaitingStart: false });
    expect(insertRunWithinQuota).not.toHaveBeenCalled();
  });

  it("registrada há pouco: não reinicia e avisa que o início está pendente", async () => {
    rows = [[row("queued", {})], [row("queued", {})]];
    requeueUnstartedRun.mockResolvedValue(false);
    await expect(
      createResearchRun("2027-01-02", "telegram-1"),
    ).resolves.toMatchObject({ created: false, awaitingStart: true });
  });

  it("workflow confirmado, em andamento ou concluído não reinicia", async () => {
    for (const existing of [
      row("queued", { workflowRunId: "wf-1" }, 5),
      row("running", {}, 5),
      row("completed", {}, 5),
      row("failed", {}, 5),
    ]) {
      rows = [[existing]];
      await expect(
        createResearchRun("2027-01-02", "telegram-1"),
      ).resolves.toMatchObject({ created: false, awaitingStart: false });
    }
    expect(requeueUnstartedRun).not.toHaveBeenCalled();
  });

  it("sem atualização há mais de 1 hora aparece como falha", async () => {
    for (const status of ["queued", "running"]) {
      rows = [[row(status, { stage: "searching" }, 61)]];
      const dead = await getResearchRun("run-1");
      expect(dead).toMatchObject({ status: "failed", stage: "failed" });
      expect(dead?.errors[0]).toContain("Interrompida");
      rows = [[row(status, { stage: "searching" }, 59)]];
      await expect(getResearchRun("run-1")).resolves.toMatchObject({
        status,
        stage: "searching",
        errors: [],
      });
    }
    rows = [[row("completed", {}, 600)]];
    await expect(getResearchRun("run-1")).resolves.toMatchObject({
      status: "completed",
    });
  });

  it("pesquisa de leads morta não bloqueia a empresa", async () => {
    await findActiveLeadResearchRun("c-1");
    // Condição inteira: situação E sinal de vida E empresa.
    expect(queries[0].sql).toMatch(
      /where \(\("research_runs"\."status" in \('queued', 'running'\) and "research_runs"\."updated_at" > now\(\) - \$1::interval\) and starts_with\("research_runs"\."kind", \$2\)\) order by/,
    );
    expect(queries[0].params.slice(0, 2)).toEqual([
      "3600 seconds",
      "leads-c-1-",
    ]);
  });

  it("metadados são juntados num só UPDATE, sem leitura antes", async () => {
    await updateResearchRunMetadata("run-1", { workflowRunId: "wf-1" });
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toMatch(/^update[\s\S]+\|\| \$1::jsonb/);
    expect(queries[0].params[0]).toBe('{"workflowRunId":"wf-1"}');
  });

  it("falha ao gravar o id do workflow iniciado não é lançada", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rows = null as never;
    await expect(confirmRunStarted("run-1", "wf-1")).resolves.toBeNull();
    rows = [];
  });
});
