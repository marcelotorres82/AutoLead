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
const { SearchQuotaExceededError } = await import("@/lib/search-quota");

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

  it("sem quota, avisa e encerra em vez de pedir reenvio", async () => {
    enqueueResearchMock.mockRejectedValue(
      new SearchQuotaExceededError(44, 48, 8),
    );

    await handleTelegramText("1", "/pesquisar geral", 44);

    expect(sendTelegramMessageMock).toHaveBeenCalledTimes(1);
    expect(sendTelegramMessageMock.mock.calls[0][1]).toContain("44/48");
    expect(sendTelegramMessageMock.mock.calls[0][1]).not.toContain(
      "Pesquisa iniciada",
    );
  });

  it("pesquisa que já falhou não é anunciada como iniciada", async () => {
    enqueueResearchMock.mockResolvedValue({ status: "failed" });

    await handleTelegramText("1", "/pesquisar geral", 46);

    expect(sendTelegramMessageMock).toHaveBeenCalledTimes(1);
    expect(sendTelegramMessageMock.mock.calls[0][1]).toContain("falhou");
  });

  it("outros erros continuam subindo para o webhook reenviar", async () => {
    enqueueResearchMock.mockRejectedValue(new Error("banco fora"));

    await expect(
      handleTelegramText("1", "/pesquisar geral", 45),
    ).rejects.toThrow("banco fora");
  });
});
