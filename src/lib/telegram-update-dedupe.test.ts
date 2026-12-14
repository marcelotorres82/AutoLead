import { drizzle } from "drizzle-orm/pg-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

const queries: { sql: string; params: unknown[] }[] = [];
let nextRows: unknown[][] = [];
let databaseConfigured = true;

const db = drizzle(
  async (sql, params) => {
    queries.push({ sql, params });
    return { rows: nextRows.shift() ?? [] };
  },
  { schema },
);

vi.mock("@/db", () => ({
  getDb: () => db,
  isDatabaseConfigured: () => databaseConfigured,
}));

import {
  TELEGRAM_UPDATE_KIND,
  TELEGRAM_UPDATE_TTL_MS,
  claimTelegramUpdate,
  describeErrorSafely,
  finishTelegramUpdate,
  redactTelegramToken,
  releaseTelegramUpdate,
  telegramUpdateKey,
} from "@/lib/telegram-update-dedupe";

beforeEach(() => {
  queries.length = 0;
  nextRows = [];
  databaseConfigured = true;
});

describe("claimTelegramUpdate", () => {
  const now = new Date("2026-12-14T12:00:00.000Z");

  it("reserva um update_id novo com upsert condicional", async () => {
    nextRows = [[["uuid-1"]]];
    const claim = await claimTelegramUpdate("999", 42, now);
    expect(claim).toEqual({ status: "claimed", key: "telegram-update:42" });

    expect(queries).toHaveLength(1);
    const { sql, params } = queries[0];
    expect(sql).toMatch(/insert into "research_cache"/i);
    expect(sql).toMatch(/on conflict \("cache_key"\) do update/i);
    // Só reaproveita reserva vencida.
    expect(sql).toMatch(/where "research_cache"\."expires_at" <= \$\d+/i);
    expect(sql).toMatch(/returning "id"/i);
    expect(params).toContain("telegram-update:42");
    expect(params).toContain(TELEGRAM_UPDATE_KIND);
    expect(params).toContain(
      new Date(now.getTime() + TELEGRAM_UPDATE_TTL_MS).toISOString(),
    );
    expect(params).toContain(now.toISOString());
  });

  it("não guarda o texto da mensagem na reserva", async () => {
    nextRows = [[["uuid-1"]]];
    await claimTelegramUpdate("999", 43, now);
    const stored = queries[0].params.filter(
      (param) => typeof param === "string" && param.startsWith("{"),
    );
    expect(stored.length).toBeGreaterThan(0);
    for (const value of stored) {
      expect(Object.keys(JSON.parse(String(value))).sort()).toEqual([
        "chatId",
        "status",
        "updateId",
      ]);
    }
  });

  it("reserva válida existente (nenhuma linha retornada) é duplicata", async () => {
    nextRows = [[]];
    await expect(claimTelegramUpdate("999", 42, now)).resolves.toEqual({
      status: "duplicate",
      key: "telegram-update:42",
    });
  });

  it("sem banco configurado não deduplica nem consulta", async () => {
    databaseConfigured = false;
    await expect(claimTelegramUpdate("999", 42, now)).resolves.toEqual({
      status: "untracked",
    });
    expect(queries).toHaveLength(0);
  });

  it("propaga erro de banco para o webhook pedir reenvio", async () => {
    const failing = vi
      .spyOn(db, "insert")
      .mockImplementationOnce(() => {
        throw new Error("neon timeout");
      });
    await expect(claimTelegramUpdate("999", 42, now)).rejects.toThrow(
      "neon timeout",
    );
    failing.mockRestore();
  });

  it("chave depende só do update_id", () => {
    expect(telegramUpdateKey(7)).toBe("telegram-update:7");
  });
});

describe("finishTelegramUpdate", () => {
  it("mescla o resultado na reserva", async () => {
    await finishTelegramUpdate("telegram-update:42", "DONE");
    expect(queries[0].sql).toMatch(/update "research_cache"/i);
    expect(queries[0].sql).toMatch(/\|\|/);
    expect(queries[0].params).toContain(JSON.stringify({ status: "DONE" }));
    expect(queries[0].params).toContain("telegram-update:42");
  });

  it("redige token e limita o erro gravado", async () => {
    const token = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
    await finishTelegramUpdate(
      "telegram-update:42",
      "FAILED",
      `https://api.telegram.org/bot${token}/sendMessage ${"x".repeat(500)}`,
    );
    const payload = queries[0].params.find(
      (param) => typeof param === "string" && param.includes("FAILED"),
    );
    const parsed = JSON.parse(String(payload));
    expect(parsed.error).not.toContain("ABCDEFGHIJ");
    expect(parsed.error).toContain("[token]");
    expect(parsed.error.length).toBeLessThanOrEqual(300);
  });

  it("sem banco configurado não faz nada", async () => {
    databaseConfigured = false;
    await finishTelegramUpdate("telegram-update:42", "DONE");
    expect(queries).toHaveLength(0);
  });
});

describe("redactTelegramToken", () => {
  it("mantém mensagens sem token", () => {
    expect(redactTelegramToken("HTTP 502 Bad Gateway")).toBe(
      "HTTP 502 Bad Gateway",
    );
  });
});

describe("releaseTelegramUpdate", () => {
  it("apaga só a reserva do Telegram com a chave dada", async () => {
    await releaseTelegramUpdate("telegram-update:42");
    expect(queries[0].sql).toMatch(/delete from "research_cache"/i);
    expect(queries[0].sql).toMatch(/"cache_key" = \$1 and .*"kind" = \$2/i);
    expect(queries[0].params).toEqual([
      "telegram-update:42",
      TELEGRAM_UPDATE_KIND,
    ]);
  });

  it("sem banco configurado não faz nada", async () => {
    databaseConfigured = false;
    await releaseTelegramUpdate("telegram-update:42");
    expect(queries).toHaveLength(0);
  });
});

describe("describeErrorSafely", () => {
  it("não copia SQL nem parâmetros de erros do Drizzle", () => {
    const error = new Error("Failed query: select 1\nparams: %Acme%", {
      cause: Object.assign(new Error("canceling statement"), {
        code: "57014",
      }),
    });
    error.name = "DrizzleQueryError";
    const described = describeErrorSafely(error);
    expect(described).toBe("DrizzleQueryError:57014");
    expect(described).not.toContain("Acme");
  });

  it("usa status HTTP numérico quando existe", () => {
    const error = Object.assign(new Error("Bad Gateway"), { status: 502 });
    expect(describeErrorSafely(error)).toBe("Error:502");
  });

  it("ignora códigos que parecem texto livre", () => {
    const error = Object.assign(new Error("x"), { code: "Acme Segredo" });
    expect(describeErrorSafely(error)).toBe("Error");
  });

  it("valores que não são Error viram UnknownError", () => {
    expect(describeErrorSafely("feedback Acme")).toBe("UnknownError");
  });
});
