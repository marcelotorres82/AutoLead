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
  TELEGRAM_UPDATE_STALE_MS,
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
  const repeatable = { reclaimStale: true };
  const once = { reclaimStale: false };

  /** Valor ligado ao placeholder que aparece depois de `pattern` na SQL. */
  function boundAfter(query: { sql: string; params: unknown[] }, pattern: RegExp) {
    const match = query.sql.match(
      new RegExp(`${pattern.source}\\s*\\$(\\d+)`, "i"),
    );
    expect(match, `placeholder depois de ${pattern}`).not.toBeNull();
    return query.params[Number(match![1]) - 1];
  }

  it("reserva um update_id novo e limpa reservas vencidas", async () => {
    nextRows = [[["uuid-1"]], []];
    const claim = await claimTelegramUpdate("999", 42, once, now);
    expect(claim).toEqual({ status: "claimed", key: "telegram-update:42" });

    expect(queries).toHaveLength(2);
    const [upsert, purge] = queries;
    expect(upsert.sql).toMatch(/insert into "research_cache"/i);
    expect(upsert.sql).toMatch(/on conflict \("cache_key"\) do update/i);
    expect(upsert.sql).toMatch(/returning "id"/i);
    expect(upsert.params).toContain("telegram-update:42");
    expect(upsert.params).toContain(TELEGRAM_UPDATE_KIND);
    expect(upsert.params).toContain(
      new Date(now.getTime() + TELEGRAM_UPDATE_TTL_MS).toISOString(),
    );
    // Comando não repetível: só reaproveita reserva vencida, comparada a `now`.
    expect(upsert.sql).not.toMatch(/PROCESSING/);
    expect(
      boundAfter(upsert, /where "research_cache"\."expires_at" <=/),
    ).toBe(now.toISOString());

    expect(purge.sql).toMatch(/delete from "research_cache"/i);
    expect(purge.params).toEqual([TELEGRAM_UPDATE_KIND, now.toISOString()]);
  });

  it("comando repetível também reaproveita PROCESSING abandonada", async () => {
    nextRows = [[["uuid-1"]], []];
    await claimTelegramUpdate("999", 42, repeatable, now);
    const [upsert] = queries;
    expect(boundAfter(upsert, /"research_cache"\."expires_at" <=/)).toBe(
      now.toISOString(),
    );
    expect(upsert.sql).toMatch(/->>'status' = 'PROCESSING'/);
    expect(boundAfter(upsert, /"research_cache"\."updated_at" <=/)).toBe(
      new Date(now.getTime() - TELEGRAM_UPDATE_STALE_MS).toISOString(),
    );
  });

  it("falha na limpeza não impede a reserva", async () => {
    let calls = 0;
    const failing = vi.spyOn(db, "delete").mockImplementationOnce(() => {
      calls += 1;
      throw new Error("db down");
    });
    nextRows = [[["uuid-1"]]];
    await expect(claimTelegramUpdate("999", 42, once, now)).resolves.toEqual({
      status: "claimed",
      key: "telegram-update:42",
    });
    expect(calls).toBe(1);
    failing.mockRestore();
  });

  it("não guarda o texto da mensagem na reserva", async () => {
    nextRows = [[["uuid-1"]], []];
    await claimTelegramUpdate("999", 43, once, now);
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

  it("reserva concluída (DONE ou FAILED) é duplicata", async () => {
    for (const status of ["DONE", "FAILED"]) {
      queries.length = 0;
      nextRows = [[], [[status, now.toISOString()]]];
      await expect(
        claimTelegramUpdate("999", 42, repeatable, now),
      ).resolves.toEqual({ status: "duplicate", key: "telegram-update:42" });
      expect(queries[1].sql).toMatch(/select .*->>'status'/i);
    }
  });

  it("PROCESSING recente está em andamento: não é confirmada", async () => {
    nextRows = [[], [["PROCESSING", new Date(now.getTime() - 5_000).toISOString()]]];
    await expect(claimTelegramUpdate("999", 42, once, now)).resolves.toEqual({
      status: "in_flight",
      key: "telegram-update:42",
    });
  });

  it("PROCESSING abandonada de comando não repetível é marcada abandonada", async () => {
    nextRows = [
      [],
      [["PROCESSING", new Date(now.getTime() - 120_000).toISOString()]],
    ];
    await expect(claimTelegramUpdate("999", 42, once, now)).resolves.toEqual({
      status: "abandoned",
      key: "telegram-update:42",
    });
  });

  it("reserva liberada entre as consultas pede reenvio", async () => {
    nextRows = [[], []];
    await expect(claimTelegramUpdate("999", 42, once, now)).resolves.toEqual({
      status: "in_flight",
      key: "telegram-update:42",
    });
  });

  it("sem banco configurado não deduplica nem consulta", async () => {
    databaseConfigured = false;
    await expect(claimTelegramUpdate("999", 42, once, now)).resolves.toEqual({
      status: "untracked",
    });
    expect(queries).toHaveLength(0);
  });

  it("propaga erro de banco para o webhook pedir reenvio", async () => {
    const failing = vi.spyOn(db, "insert").mockImplementationOnce(() => {
      throw new Error("neon timeout");
    });
    await expect(claimTelegramUpdate("999", 42, once, now)).rejects.toThrow(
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
