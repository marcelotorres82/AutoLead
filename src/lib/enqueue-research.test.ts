import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regressão (#4): se o workflow não iniciava, o reenvio do Telegram achava a
 * execução já registrada e respondia "Pesquisa iniciada" sem nada rodar.
 */

const start = vi.fn();
const createResearchRun = vi.fn();
const getResearchRun = vi.fn();
const markResearchRunStartFailed = vi.fn();
const updateResearchRunMetadata = vi.fn();

vi.mock("workflow/api", () => ({ start }));
vi.mock("@/workflows/research", () => ({ researchWorkflow: vi.fn() }));
vi.mock("@/lib/research-run-repository", () => ({
  createResearchRun,
  getResearchRun,
  markResearchRunStartFailed,
  updateResearchRunMetadata,
}));

const { enqueueResearch, ResearchStartPendingError } = await import("@/lib/enqueue-research");
const run = { id: "run-1", status: "queued" };

describe("enqueueResearch", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    createResearchRun.mockResolvedValue({ run, created: true });
    start.mockResolvedValue({ runId: "wf-1" });
    getResearchRun.mockResolvedValue(run);
    markResearchRunStartFailed.mockResolvedValue(true);
  });

  it("marca a execução cujo workflow não iniciou e propaga o erro", async () => {
    start.mockRejectedValue(new Error("fila fora"));
    await expect(enqueueResearch("2026-12-27", "telegram-1")).rejects.toThrow(
      "fila fora",
    );
    expect(markResearchRunStartFailed).toHaveBeenCalledWith(
      "run-1",
      "fila fora",
    );
  });

  it("erro do start() com o workflow já rodando não vira falha", async () => {
    const running = { id: "run-1", status: "running" };
    start.mockRejectedValue(new Error("resposta perdida"));
    markResearchRunStartFailed.mockResolvedValue(false);
    getResearchRun.mockResolvedValue(running);
    await expect(enqueueResearch("2026-12-27", "telegram-1")).resolves.toBe(
      running,
    );
  });

  it("não marca falha quando o workflow já iniciou", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    updateResearchRunMetadata.mockRejectedValue(new Error("banco fora"));
    await expect(enqueueResearch("2026-12-27", "telegram-1")).resolves.toBe(
      run,
    );
    expect(markResearchRunStartFailed).not.toHaveBeenCalled();
  });

  it("pedido repetido antes da confirmação do início pede nova tentativa", async () => {
    createResearchRun.mockResolvedValue({
      run,
      created: false,
      awaitingStart: true,
    });
    await expect(
      enqueueResearch("2026-12-27", "telegram-1"),
    ).rejects.toBeInstanceOf(ResearchStartPendingError);
    expect(start).not.toHaveBeenCalled();
  });

  it("execução já em andamento não inicia outro workflow", async () => {
    createResearchRun.mockResolvedValue({ run, created: false });
    await enqueueResearch("2026-12-27", "telegram-1");
    expect(start).not.toHaveBeenCalled();
  });
});
