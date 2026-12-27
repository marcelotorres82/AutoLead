import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regressão (#4): se o workflow não iniciava, o reenvio do Telegram achava a
 * execução já registrada e respondia "Pesquisa iniciada" sem nada rodar.
 */

const start = vi.fn();
const createResearchRun = vi.fn();
const getResearchRun = vi.fn();
const markResearchRunFailed = vi.fn();
const updateResearchRunMetadata = vi.fn();

vi.mock("workflow/api", () => ({ start }));
vi.mock("@/workflows/research", () => ({ researchWorkflow: vi.fn() }));
vi.mock("@/lib/research-run-repository", () => ({
  createResearchRun,
  getResearchRun,
  markResearchRunFailed,
  updateResearchRunMetadata,
}));

const { enqueueResearch } = await import("@/lib/enqueue-research");
const run = { id: "run-1", status: "queued" };

describe("enqueueResearch", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    createResearchRun.mockResolvedValue({ run, created: true });
    start.mockResolvedValue({ runId: "wf-1" });
    getResearchRun.mockResolvedValue(run);
  });

  it("marca a execução cujo workflow não iniciou e propaga o erro", async () => {
    start.mockRejectedValue(new Error("fila fora"));
    await expect(enqueueResearch("2026-12-27", "telegram-1")).rejects.toThrow(
      "fila fora",
    );
    expect(markResearchRunFailed).toHaveBeenCalledWith("run-1", "fila fora", {
      startFailed: true,
    });
  });

  it("não marca falha quando o workflow já iniciou", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    updateResearchRunMetadata.mockRejectedValue(new Error("banco fora"));
    await expect(enqueueResearch("2026-12-27", "telegram-1")).resolves.toBe(
      run,
    );
    expect(markResearchRunFailed).not.toHaveBeenCalled();
  });

  it("execução já em andamento não inicia outro workflow", async () => {
    createResearchRun.mockResolvedValue({ run, created: false });
    await enqueueResearch("2026-12-27", "telegram-1");
    expect(start).not.toHaveBeenCalled();
  });
});
