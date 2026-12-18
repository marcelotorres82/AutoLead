import { beforeEach, describe, expect, it, vi } from "vitest";

const enqueueResearchMock = vi.fn();
const sendTelegramMessageMock = vi.fn();

vi.mock("@/db", () => ({
  getDb: vi.fn(),
  isDatabaseConfigured: () => false,
}));
vi.mock("@/lib/agents/orchestrator", () => ({
  listAgentStatuses: vi.fn(),
  setAgentPaused: vi.fn(),
}));
vi.mock("@/lib/analytics-repository", () => ({
  recordCompanyFeedback: vi.fn(),
}));
vi.mock("@/lib/company-repository", () => ({
  listCompanySummaries: vi.fn(),
}));
vi.mock("@/lib/intelligence-repository", () => ({
  listIntelligenceEvents: vi.fn(),
}));
vi.mock("@/lib/operations-repository", () => ({
  listVerticals: vi.fn(),
}));
vi.mock("@/lib/enqueue-research", () => ({
  enqueueResearch: (...args: unknown[]) => enqueueResearchMock(...args),
}));
vi.mock("@/lib/providers/telegram", () => ({
  escapeTelegramHtml: (value: string) => value,
  formatTelegramCompanies: vi.fn(),
  sendTelegramCompanies: vi.fn(),
  sendTelegramMessage: (...args: unknown[]) => sendTelegramMessageMock(...args),
  sendTelegramParts: vi.fn(),
}));

const { handleTelegramText } = await import("@/lib/telegram");

describe("handleTelegramText /pesquisar", () => {
  beforeEach(() => {
    enqueueResearchMock.mockReset().mockResolvedValue({});
    sendTelegramMessageMock.mockReset().mockResolvedValue({});
    vi.useRealTimers();
  });

  it("chaveia a execução pela data da mensagem, não pelo relógio", async () => {
    // Mensagem às 23:59:30 BRT de 17/12; reenvio processado às 00:05 BRT de 18/12.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T03:05:00Z"));
    const messageDate = Date.UTC(2026, 11, 18, 2, 59, 30) / 1000;

    await handleTelegramText("1", "/pesquisar geral", 42, messageDate);

    expect(enqueueResearchMock).toHaveBeenCalledWith(
      "2026-12-17",
      "telegram-42",
      undefined,
    );
  });

  it("sem message.date usa a data atual em BRT", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));

    await handleTelegramText("1", "/pesquisar geral", 43);

    expect(enqueueResearchMock).toHaveBeenCalledWith(
      "2026-12-18",
      "telegram-43",
      undefined,
    );
  });
});
