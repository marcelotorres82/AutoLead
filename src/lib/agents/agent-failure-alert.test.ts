import { afterEach, describe, expect, it, vi } from "vitest";

const sendAlert = vi.fn();

vi.mock("@/lib/telegram", () => ({
  sendDeduplicatedTelegramAlert: sendAlert,
}));

const { env } = await import("@/lib/env");
const { notifyAgentFailure } = await import("@/lib/agents/orchestrator");

const original = {
  token: env.TELEGRAM_BOT_TOKEN,
  chat: env.TELEGRAM_CHAT_ID,
};

afterEach(() => {
  env.TELEGRAM_BOT_TOKEN = original.token;
  env.TELEGRAM_CHAT_ID = original.chat;
  sendAlert.mockReset();
});

describe("aviso de falha de agente no Telegram", () => {
  it("envia um aviso por agente por dia, com texto escapado", async () => {
    env.TELEGRAM_BOT_TOKEN = "123456789:token-de-teste-longo";
    env.TELEGRAM_CHAT_ID = "42";
    sendAlert.mockResolvedValue({ sent: true, duplicate: false });

    const result = await notifyAgentFailure(
      "SENTINEL",
      "Sentinel",
      "falha <html>",
      new Date("2026-12-11T12:00:00Z"),
    );

    expect(result).toEqual({ sent: true });
    expect(sendAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: "agent-failure:SENTINEL:2026-12-11",
        chatId: "42",
        category: "AGENT_FAILURE",
        htmlText: expect.stringContaining("falha &lt;html&gt;"),
      }),
    );
  });

  it("não faz nada sem Telegram configurado e nunca propaga erro", async () => {
    env.TELEGRAM_BOT_TOKEN = undefined;
    expect(await notifyAgentFailure("ARGUS", "Argus", "x")).toEqual({ sent: false });
    expect(sendAlert).not.toHaveBeenCalled();

    env.TELEGRAM_BOT_TOKEN = "123456789:token-de-teste-longo";
    env.TELEGRAM_CHAT_ID = "42";
    sendAlert.mockRejectedValue(new Error("rede"));
    expect(await notifyAgentFailure("ARGUS", "Argus", "x")).toEqual({ sent: false });
  });
});
