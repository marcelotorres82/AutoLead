import { describe, expect, it, vi } from "vitest";

const handleTelegramTextMock = vi.fn();

vi.mock("@/lib/env", () => ({
  env: {
    TELEGRAM_WEBHOOK_SECRET: "secret_token_1234567890",
    TELEGRAM_CHAT_ID: "999888777",
    TELEGRAM_BOT_TOKEN: "123456:ABCDEF_mock_token_1234567890",
    NEXT_PUBLIC_APP_URL: "https://radar.example.com",
  },
}));

vi.mock("@/lib/telegram", () => ({
  handleTelegramText: (...args: unknown[]) => handleTelegramTextMock(...args),
}));

import { POST } from "@/app/api/telegram/webhook/route";

describe("POST /api/telegram/webhook", () => {
  it("recusa requisição sem secret token válido com 401", async () => {
    const req = new Request("https://radar.example.com/api/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "wrong_secret",
      },
      body: JSON.stringify({
        update_id: 1,
        message: { text: "/status", chat: { id: 999888777 } },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(handleTelegramTextMock).not.toHaveBeenCalled();
  });

  it("ignora chat não autorizado sem executar comandos", async () => {
    handleTelegramTextMock.mockClear();
    const req = new Request("https://radar.example.com/api/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "secret_token_1234567890",
      },
      body: JSON.stringify({
        update_id: 2,
        message: { text: "/status", chat: { id: 111222333 } },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleTelegramTextMock).not.toHaveBeenCalled();
  });

  it("aceita chat autorizado e encaminha comando", async () => {
    handleTelegramTextMock.mockClear();
    const req = new Request("https://radar.example.com/api/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "secret_token_1234567890",
      },
      body: JSON.stringify({
        update_id: 3,
        message: { text: "/status", chat: { id: 999888777 } },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleTelegramTextMock).toHaveBeenCalledWith(
      "999888777",
      "/status",
      3,
    );
  });
});
