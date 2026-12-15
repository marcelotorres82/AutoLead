import { describe, expect, it, vi } from "vitest";
import {
  TELEGRAM_MAX_MESSAGE_LENGTH,
  deliverTelegramChunks,
  deliveredMessageIds,
  redactTelegramSecrets,
  splitTelegramText,
  telegramTextFingerprint,
  type TelegramFetch,
} from "@/lib/telegram-delivery";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijkl";

type FakeReply = {
  status: number;
  body?: unknown;
  throws?: Error;
};

function fakeTelegram(replies: FakeReply[]) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  let nextId = 100;
  const fetchImpl: TelegramFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    const reply = replies.shift() ?? {
      status: 200,
      body: { ok: true, result: { message_id: nextId++ } },
    };
    if (reply.throws) throw reply.throws;
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
    };
  };
  return { fetchImpl, calls };
}

const noSleep = vi.fn(async () => {});

describe("splitTelegramText", () => {
  it("mantém mensagem curta inteira", () => {
    expect(splitTelegramText("<b>Olá</b>")).toEqual(["<b>Olá</b>"]);
  });

  it("devolve lista vazia para texto vazio", () => {
    expect(splitTelegramText("")).toEqual([]);
  });

  it("divide relatórios longos em quebras de linha, sem passar do limite", () => {
    const line = (i: number) => `${i}. <b>Empresa ${i}</b> · ICP 70 · WAAP`;
    const text = Array.from({ length: 400 }, (_, i) => line(i)).join("\n");
    const chunks = splitTelegramText(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(TELEGRAM_MAX_MESSAGE_LENGTH);
      // Cada parte tem as tags balanceadas, porque nenhuma linha foi partida.
      expect(chunk.match(/<b>/g)?.length).toBe(chunk.match(/<\/b>/g)?.length);
    }
    expect(chunks.join("\n")).toBe(text);
  });

  it("corta linha gigante sem partir tags nem entidades HTML", () => {
    const text = `<b>${"palavra &amp; ".repeat(800)}</b>`;
    const chunks = splitTelegramText(text, 500, 500);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(500);
      expect(chunk).not.toMatch(/[<>]/);
      expect(chunk).not.toMatch(/&(?!amp;)/);
    }
  });

  it("mantém intacta mensagem de uma linha entre 3900 e 4096 caracteres", () => {
    const text = `<b>${"x".repeat(4000)}</b>`;
    expect(text.length).toBeGreaterThan(3900);
    expect(splitTelegramText(text)).toEqual([text]);
  });

  it("linha longa que cabe no limite da Bot API vai inteira e formatada", () => {
    const longLine = `<b>${"y".repeat(4080)}</b>`;
    const text = ["<b>Título</b>", longLine, "fim"].join("\n");
    const chunks = splitTelegramText(text);
    expect(chunks).toEqual(["<b>Título</b>", longLine, "fim"]);
  });

  it("não separa emoji ao cortar linha gigante", () => {
    const text = "a" + "😀".repeat(3000);
    for (const chunk of splitTelegramText(text, 101, 101)) {
      expect(chunk).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(chunk).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
  });

  it("recusa limite absurdo", () => {
    expect(() => splitTelegramText("abc", 5)).toThrow();
  });
});

describe("redactTelegramSecrets", () => {
  it("remove o token de URLs e de mensagens de erro", () => {
    const message = `fetch https://api.telegram.org/bot${TOKEN}/sendMessage falhou; token ${TOKEN}`;
    const redacted = redactTelegramSecrets(message);
    expect(redacted).not.toContain("AAFakeTokenForTestsOnly");
    expect(redacted).toContain("/bot[REDACTED]/sendMessage");
  });

  it("não altera texto sem segredo", () => {
    expect(redactTelegramSecrets("Telegram retornou 400: chat not found")).toBe(
      "Telegram retornou 400: chat not found",
    );
  });
});

describe("deliverTelegramChunks", () => {
  it("confirma a entrega com os message_id devolvidos pelo Telegram", async () => {
    const { fetchImpl, calls } = fakeTelegram([]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a", "b"],
      replyMarkup: { keyboard: [] },
      fetchImpl,
      sleep: noSleep,
    });
    expect(result).toEqual({
      delivered: true,
      messageIds: [100, 101],
      requests: 2,
    });
    expect(calls[0].body.reply_markup).toBeUndefined();
    expect(calls[1].body.reply_markup).toEqual({ keyboard: [] });
    expect(calls[0].body.parse_mode).toBe("HTML");
  });

  it("espera o retry_after do 429 e tenta de novo", async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl, calls } = fakeTelegram([
      {
        status: 429,
        body: { ok: false, error_code: 429, parameters: { retry_after: 7 } },
      },
    ]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep,
    });
    expect(result.delivered).toBe(true);
    expect(sleep).toHaveBeenCalledWith(7000);
    expect(calls).toHaveLength(2);
  });

  it("limita espera de 429 a 60 segundos", async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl } = fakeTelegram([
      { status: 429, body: { ok: false, parameters: { retry_after: 3600 } } },
    ]);
    await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep,
      budgetMs: 120_000,
    });
    expect(sleep).toHaveBeenCalledWith(60_000);
  });

  it("repete 5xx e erro de rede com espera crescente", async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl, calls } = fakeTelegram([
      { status: 502, body: null },
      { status: 0, throws: new Error("socket hang up") },
    ]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep,
    });
    expect(result.delivered).toBe(true);
    expect(calls).toHaveLength(3);
    expect(sleep.mock.calls).toEqual([[500], [1000]]);
  });

  it("não repete 400 e devolve erro sem token", async () => {
    const { fetchImpl, calls } = fakeTelegram([
      {
        status: 400,
        body: {
          ok: false,
          description: `Bad Request: chat not found ${TOKEN}`,
        },
      },
    ]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.delivered).toBe(false);
    expect(calls).toHaveLength(1);
    expect(result.error).toContain("chat not found");
    expect(result.error).not.toContain("AAFakeTokenForTestsOnly");
  });

  it("não aceita 200 sem message_id como entrega nem repete o envio", async () => {
    const { fetchImpl, calls } = fakeTelegram([
      { status: 200, body: { ok: true, result: {} } },
    ]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.delivered).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("desiste depois do limite de tentativas e para nas partes seguintes", async () => {
    const { fetchImpl, calls } = fakeTelegram([
      { status: 200, body: { ok: true, result: { message_id: 1 } } },
      { status: 500, body: null },
      { status: 500, body: null },
      { status: 500, body: null },
    ]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a", "b", "c"],
      maxAttemptsPerChunk: 3,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.delivered).toBe(false);
    expect(result.messageIds).toEqual([1]);
    expect(result.error).toMatch(/^Parte 2\/3: Telegram retornou 500/);
    expect(calls).toHaveLength(4);
  });

  it("retoma entrega parcial sem reenviar partes confirmadas", async () => {
    const { fetchImpl, calls } = fakeTelegram([]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a", "b", "c"],
      alreadyDelivered: [1],
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.delivered).toBe(true);
    expect(result.messageIds).toEqual([1, 100, 101]);
    expect(calls.map((call) => call.body.text)).toEqual(["b", "c"]);
  });

  it("não chama a API sem token ou sem conteúdo", async () => {
    const { fetchImpl, calls } = fakeTelegram([]);
    const noToken = await deliverTelegramChunks({
      token: "",
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
    });
    const empty = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: [],
      fetchImpl,
    });
    expect(noToken.delivered).toBe(false);
    expect(empty.delivered).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("limites de tempo e confirmação", () => {
  it("desiste em vez de esperar um retry_after que estoura o tempo da função", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const { fetchImpl, calls } = fakeTelegram([
      { status: 429, body: { ok: false, parameters: { retry_after: 30 } } },
    ]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep,
      now: () => clock,
      budgetMs: 20_000,
    });
    expect(result.delivered).toBe(false);
    expect(sleep).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(result.error).toContain("não cabe no tempo limite");
  });

  it("para de tentar quando o orçamento total acaba entre partes", async () => {
    let clock = 0;
    const { fetchImpl, calls } = fakeTelegram([]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a", "b"],
      fetchImpl: async (url, init) => {
        clock += 15_000;
        return fetchImpl(url, init);
      },
      sleep: noSleep,
      now: () => clock,
      budgetMs: 10_000,
    });
    expect(result.delivered).toBe(false);
    expect(result.messageIds).toEqual([100]);
    expect(calls).toHaveLength(1);
    expect(result.error).toMatch(/^Parte 2\/2: .*tempo limite/);
  });

  it("grava o progresso a cada parte confirmada", async () => {
    const progress: number[][] = [];
    const { fetchImpl } = fakeTelegram([]);
    await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a", "b"],
      fetchImpl,
      sleep: noSleep,
      onChunkDelivered: (ids) => {
        progress.push(ids);
      },
    });
    expect(progress).toEqual([[100], [100, 101]]);
  });

  it("falha ao gravar o progresso não perde a confirmação", async () => {
    const { fetchImpl, calls } = fakeTelegram([]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a", "b"],
      fetchImpl,
      sleep: noSleep,
      onChunkDelivered: () => {
        throw new Error("banco indisponível");
      },
    });
    expect(result).toMatchObject({ delivered: true, messageIds: [100, 101] });
    expect(calls).toHaveLength(2);
  });

  it("marca 200 sem message_id como não confirmado", async () => {
    const { fetchImpl } = fakeTelegram([
      { status: 200, body: { ok: true, result: {} } },
    ]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.unconfirmed).toBe(true);
  });

  it("falha comum não é marcada como não confirmada", async () => {
    const { fetchImpl } = fakeTelegram([{ status: 400, body: { ok: false } }]);
    const result = await deliverTelegramChunks({
      token: TOKEN,
      chatId: "42",
      chunks: ["a"],
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.unconfirmed).toBeUndefined();
  });
});

describe("deliveredMessageIds", () => {
  const fp = telegramTextFingerprint("relatório", "42");

  it("lê ids gravados numa tentativa anterior do mesmo texto", () => {
    expect(
      deliveredMessageIds(
        { delivery: { fingerprint: fp, messageIds: [5, 6] } },
        fp,
      ),
    ).toEqual([5, 6]);
  });

  it("recomeça quando o texto mudou entre as tentativas", () => {
    const other = telegramTextFingerprint("relatório atualizado", "42");
    expect(other).not.toBe(fp);
    expect(
      deliveredMessageIds(
        { delivery: { fingerprint: fp, messageIds: [5] } },
        other,
      ),
    ).toEqual([]);
  });

  it("recomeça quando o chat de destino mudou", () => {
    const otherChat = telegramTextFingerprint("relatório", "99");
    expect(otherChat).not.toBe(fp);
    expect(
      deliveredMessageIds(
        { delivery: { fingerprint: fp, messageIds: [5] } },
        otherChat,
      ),
    ).toEqual([]);
  });

  it("ignora payload ausente ou malformado", () => {
    expect(deliveredMessageIds(null, fp)).toEqual([]);
    expect(deliveredMessageIds({ agentName: "ARGUS" }, fp)).toEqual([]);
    expect(deliveredMessageIds({ delivery: { messageIds: [1] } }, fp)).toEqual(
      [],
    );
    expect(
      deliveredMessageIds(
        { delivery: { fingerprint: fp, messageIds: ["x"] } },
        fp,
      ),
    ).toEqual([]);
    expect(deliveredMessageIds({ delivery: "oops" }, fp)).toEqual([]);
  });
});
