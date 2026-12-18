import { beforeEach, describe, expect, it, vi } from "vitest";

const handleTelegramTextMock = vi.fn();
const claimMock = vi.fn();
const finishMock = vi.fn();
const releaseMock = vi.fn();
const sendMessageMock = vi.fn();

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

vi.mock("@/lib/providers/telegram", () => ({
  sendTelegramMessage: (...args: unknown[]) => sendMessageMock(...args),
}));

vi.mock("@/lib/telegram-update-dedupe", async (importOriginal) => ({
  // Mantém as funções puras reais (redação e descrição de erro).
  ...(await importOriginal<typeof import("@/lib/telegram-update-dedupe")>()),
  claimTelegramUpdate: (...args: unknown[]) => claimMock(...args),
  finishTelegramUpdate: (...args: unknown[]) => finishMock(...args),
  releaseTelegramUpdate: (...args: unknown[]) => releaseMock(...args),
}));

import { POST } from "@/app/api/telegram/webhook/route";

function authorizedUpdate(updateId: number, text = "/feedback Acme positivo") {
  return new Request("https://radar.example.com/api/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": "secret_token_1234567890",
    },
    body: JSON.stringify({
      update_id: updateId,
      message: { text, chat: { id: 999888777 } },
    }),
  });
}

beforeEach(() => {
  handleTelegramTextMock.mockReset();
  claimMock.mockReset();
  finishMock.mockReset();
  releaseMock.mockReset();
  releaseMock.mockResolvedValue(undefined);
  sendMessageMock.mockReset();
  claimMock.mockImplementation(async (_chat: string, updateId: number) => ({
    status: "claimed",
    key: `telegram-update:${updateId}`,
  }));
  finishMock.mockResolvedValue(undefined);
  sendMessageMock.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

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
      undefined,
    );
  });

  it("repassa message.date do Telegram para chavear /pesquisar", async () => {
    handleTelegramTextMock.mockClear();
    const req = new Request("https://radar.example.com/api/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "secret_token_1234567890",
      },
      body: JSON.stringify({
        update_id: 4,
        message: {
          text: "/pesquisar geral",
          date: 1797562770,
          chat: { id: 999888777 },
        },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleTelegramTextMock).toHaveBeenCalledWith(
      "999888777",
      "/pesquisar geral",
      4,
      1797562770,
    );
  });

  it("message.date inválido não rejeita o update; cai no relógio", async () => {
    handleTelegramTextMock.mockClear();
    const req = new Request("https://radar.example.com/api/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "secret_token_1234567890",
      },
      body: JSON.stringify({
        update_id: 5,
        message: { text: "/status", date: -1, chat: { id: 999888777 } },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleTelegramTextMock).toHaveBeenCalledWith(
      "999888777",
      "/status",
      5,
      undefined,
    );
  });

  it("marca o update como concluído só depois de executar", async () => {
    let resolveHandler: () => void = () => {};
    handleTelegramTextMock.mockImplementationOnce(
      () => new Promise<void>((resolve) => (resolveHandler = resolve)),
    );
    const pending = POST(authorizedUpdate(10));
    await vi.waitFor(() =>
      expect(handleTelegramTextMock).toHaveBeenCalledTimes(1),
    );
    expect(finishMock).not.toHaveBeenCalled();
    resolveHandler();
    const res = await pending;
    expect(res.status).toBe(200);
    expect(claimMock).toHaveBeenCalledWith("999888777", 10, {
      reclaimStale: false,
    });
    expect(finishMock).toHaveBeenCalledWith("telegram-update:10", "DONE");
  });

  it.each([
    ["/feedback Acme positivo", false],
    ["/pause all", false],
    ["/resume all", false],
    ["/status", true],
    ["/empresas 10", true],
    ["/pesquisar Retail", true],
  ])("%s: reclaimStale = %s", async (text, reclaimStale) => {
    await POST(authorizedUpdate(30, text));
    expect(claimMock).toHaveBeenCalledWith("999888777", 30, { reclaimStale });
  });

  it("reenvio enquanto a primeira execução roda: 503 sem executar", async () => {
    claimMock.mockResolvedValueOnce({
      status: "in_flight",
      key: "telegram-update:31",
    });
    const res = await POST(authorizedUpdate(31));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(handleTelegramTextMock).not.toHaveBeenCalled();
    expect(finishMock).not.toHaveBeenCalled();
  });

  it("execução abandonada de /feedback: não repete, marca FAILED e avisa", async () => {
    claimMock.mockResolvedValueOnce({
      status: "abandoned",
      key: "telegram-update:32",
    });
    const res = await POST(authorizedUpdate(32));
    expect(res.status).toBe(200);
    expect(handleTelegramTextMock).not.toHaveBeenCalled();
    expect(finishMock).toHaveBeenCalledWith(
      "telegram-update:32",
      "FAILED",
      "Abandoned",
    );
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
  });

  it("não executa de novo um update_id reenviado pelo Telegram", async () => {
    claimMock.mockResolvedValueOnce({
      status: "duplicate",
      key: "telegram-update:11",
    });
    const res = await POST(authorizedUpdate(11));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, duplicate: true });
    expect(handleTelegramTextMock).not.toHaveBeenCalled();
    expect(finishMock).not.toHaveBeenCalled();
  });

  it("/feedback que falha: responde 200, registra FAILED e avisa sem reenvio", async () => {
    const dbError = new Error(
      "Failed query: select ... ilike $1\nparams: %Acme Segredo%",
      { cause: Object.assign(new Error("timeout"), { code: "57014" }) },
    );
    dbError.name = "DrizzleQueryError";
    handleTelegramTextMock.mockRejectedValueOnce(dbError);
    const res = await POST(authorizedUpdate(12));
    expect(res.status).toBe(200);
    expect(releaseMock).not.toHaveBeenCalled();
    // Só classe e código: nem SQL nem parâmetros (texto do comando).
    expect(finishMock).toHaveBeenCalledWith(
      "telegram-update:12",
      "FAILED",
      "DrizzleQueryError:57014",
    );
    expect(sendMessageMock).toHaveBeenCalledWith(
      "999888777",
      expect.stringContaining("não será repetido automaticamente"),
    );
  });

  it("logs não expõem token do bot nem texto do comando", async () => {
    const dbError = new Error(
      "Failed query: insert ... params: Acme Segredo,motivo X /bot123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ",
      { cause: Object.assign(new Error("x"), { code: "23505" }) },
    );
    dbError.name = "DrizzleQueryError";
    handleTelegramTextMock.mockRejectedValueOnce(dbError);
    await POST(
      authorizedUpdate(18, "/feedback Acme Segredo positivo motivo X"),
    );
    const logged = vi.mocked(console.error).mock.calls.flat().join("\n");
    expect(logged).toContain("DrizzleQueryError:23505");
    expect(logged).not.toContain("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    expect(logged).not.toContain("Acme Segredo");
    expect(logged).not.toContain("motivo X");
  });

  it.each(["/pause all", "/resume all"])(
    "%s que falha: não repete (grava auditoria) e avisa",
    async (text) => {
      handleTelegramTextMock.mockRejectedValueOnce(new Error("502"));
      const res = await POST(authorizedUpdate(21, text));
      expect(res.status).toBe(200);
      expect(releaseMock).not.toHaveBeenCalled();
      expect(finishMock).toHaveBeenCalledWith(
        "telegram-update:21",
        "FAILED",
        "Error",
      );
    },
  );

  it.each(["/empresas 10", "/status", "/pesquisar Retail"])(
    "%s que falha: libera a reserva e responde 500 para o Telegram reenviar",
    async (text) => {
      handleTelegramTextMock.mockRejectedValueOnce(new Error("502"));
      const res = await POST(authorizedUpdate(19, text));
      expect(res.status).toBe(500);
      expect(releaseMock).toHaveBeenCalledWith("telegram-update:19");
      expect(finishMock).not.toHaveBeenCalled();
      expect(sendMessageMock).not.toHaveBeenCalled();
    },
  );

  it("se não conseguir liberar a reserva, cai no caminho sem reenvio", async () => {
    handleTelegramTextMock.mockRejectedValueOnce(new Error("502"));
    releaseMock.mockRejectedValueOnce(new Error("db down"));
    const res = await POST(authorizedUpdate(20, "/status"));
    expect(res.status).toBe(200);
    expect(finishMock).toHaveBeenCalledWith(
      "telegram-update:20",
      "FAILED",
      "Error",
    );
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
  });

  it("aviso ao usuário que também falha não muda a resposta", async () => {
    handleTelegramTextMock.mockRejectedValueOnce(new Error("db down"));
    sendMessageMock.mockRejectedValueOnce(new Error("telegram down"));
    finishMock.mockRejectedValueOnce(new Error("db down"));
    const res = await POST(authorizedUpdate(13));
    expect(res.status).toBe(200);
  });

  it("erro ao reservar: 503 sem executar, para o Telegram reenviar", async () => {
    claimMock.mockRejectedValueOnce(new Error("neon timeout"));
    const res = await POST(authorizedUpdate(14));
    expect(res.status).toBe(503);
    expect(handleTelegramTextMock).not.toHaveBeenCalled();
  });

  it("sem banco: mantém 500 em falha para permitir reenvio", async () => {
    claimMock.mockResolvedValueOnce({ status: "untracked" });
    handleTelegramTextMock.mockRejectedValueOnce(new Error("falhou"));
    const res = await POST(authorizedUpdate(15));
    expect(res.status).toBe(500);
    expect(handleTelegramTextMock).toHaveBeenCalledTimes(1);
    expect(finishMock).not.toHaveBeenCalled();
    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("sem banco e sucesso: não tenta gravar resultado", async () => {
    claimMock.mockResolvedValueOnce({ status: "untracked" });
    const res = await POST(authorizedUpdate(16));
    expect(res.status).toBe(200);
    expect(handleTelegramTextMock).toHaveBeenCalledTimes(1);
    expect(finishMock).not.toHaveBeenCalled();
  });

  it("chat não autorizado não consome reserva", async () => {
    const req = new Request("https://radar.example.com/api/telegram/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "secret_token_1234567890",
      },
      body: JSON.stringify({
        update_id: 17,
        message: { text: "/status", chat: { id: 111222333 } },
      }),
    });
    await POST(req);
    expect(claimMock).not.toHaveBeenCalled();
  });
});
