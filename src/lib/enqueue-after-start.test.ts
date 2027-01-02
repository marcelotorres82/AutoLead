import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regressão (#4): uma falha do banco depois do start() marcava como falha uma
 * pesquisa de leads em andamento, e "Atualizar empresa" regravava todos os
 * metadados por cima do que o workflow já tinha salvo.
 */

const start = vi.fn();
const repository = {
  confirmRunStarted: vi.fn(),
  createResearchRun: vi.fn(),
  findActiveLeadResearchRun: vi.fn(),
  markResearchRunFailed: vi.fn(),
  updateResearchRunMetadata: vi.fn(),
};
const company = { id: "c-1", name: "Acme", domain: "acme.example" };
const query = {
  from: () => query,
  where: () => query,
  limit: async () => [company],
};
vi.mock("workflow/api", () => ({ start }));
vi.mock("@/workflows/leads", () => ({ leadResearchWorkflow: vi.fn() }));
vi.mock("@/workflows/company-refresh", () => ({
  companyRefreshWorkflow: vi.fn(),
}));
vi.mock("@/lib/research-run-repository", () => repository);
vi.mock("@/lib/lead-repository", () => ({
  getLeadResearchContexts: async () => [
    { companyName: "Acme", approved: true },
  ],
}));
vi.mock("@/lib/search-quota", () => ({
  LEAD_RUN_PREFIX: "leads-",
  COMPANY_REFRESH_RUN_PREFIX: "company-refresh-",
  insertRunWithinQuota: async () => "run-1",
}));
// Só leitura: um UPDATE direto falharia por não existir aqui.
vi.mock("@/db", () => ({ getDb: () => ({ select: () => query }) }));

const { enqueueLeadResearch } = await import("@/lib/enqueue-lead-research");
const { enqueueCompanyRefresh } = await import("@/lib/enqueue-company-refresh");
const run = { id: "run-1", status: "queued" };

describe("depois do start()", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    start.mockResolvedValue({ runId: "wf-1" });
    repository.createResearchRun.mockResolvedValue({ run, created: true });
    repository.confirmRunStarted.mockResolvedValue(null);
  });

  it("leads: id não gravado não vira falha", async () => {
    await expect(enqueueLeadResearch("c-1", "2027-01-02")).resolves.toBe(run);
    expect(repository.markResearchRunFailed).not.toHaveBeenCalled();
  });

  it("leads: workflow que não inicia é marcado como falha", async () => {
    start.mockRejectedValue(new Error("fila fora"));
    await expect(enqueueLeadResearch("c-1", "2027-01-02")).rejects.toThrow();
    expect(repository.markResearchRunFailed).toHaveBeenCalledWith(
      "run-1",
      "fila fora",
    );
  });

  it("atualizar empresa grava só o id do workflow", async () => {
    await expect(enqueueCompanyRefresh("c-1")).resolves.toEqual({
      runId: "run-1",
      workflowRunId: "wf-1",
    });
    expect(repository.confirmRunStarted).toHaveBeenCalledWith("run-1", "wf-1");
  });
});
