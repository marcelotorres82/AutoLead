import { describe, expect, it } from "vitest";
import {
  parseTelegramCommand,
  resolveTelegramVertical,
} from "@/lib/telegram-command";

const verticals = [
  "Retail",
  "Business Services",
  "State, Regional and Local",
  "Federal and Central",
  "Education",
  "Hospitality",
  "Non-Profit",
  "Other Media",
  "Video Media",
];

describe("comandos do Telegram", () => {
  it("limita a quantidade de empresas", () => {
    expect(parseTelegramCommand("/empresas 100")).toEqual({
      type: "list",
      limit: 30,
    });
  });

  it("aceita vertical com espaços e quantidade", () => {
    expect(parseTelegramCommand("/vertical Business Services 12")).toEqual({
      type: "vertical",
      query: "Business Services",
      limit: 12,
    });
  });

  it("aceita pesquisa geral e pesquisa por vertical", () => {
    expect(parseTelegramCommand("/pesquisar geral")).toEqual({
      type: "research",
      query: undefined,
    });
    expect(parseTelegramCommand("pesquisar educação")).toEqual({
      type: "research",
      query: "educação",
    });
  });

  it("resolve aliases em português e agrupa Government", () => {
    expect(resolveTelegramVertical("varejo", verticals)).toEqual(["Retail"]);
    expect(resolveTelegramVertical("Government", verticals)).toEqual([
      "State, Regional and Local",
      "Federal and Central",
    ]);
  });

  it("interpreta novos comandos Atlas (/status, /radar, /rfp, /incidentes, /pause, /resume, /feedback)", () => {
    expect(parseTelegramCommand("/status")).toEqual({ type: "status" });
    expect(parseTelegramCommand("/radar 15")).toEqual({
      type: "radar",
      limit: 15,
    });
    expect(parseTelegramCommand("/rfp 5")).toEqual({ type: "rfp", limit: 5 });
    expect(parseTelegramCommand("/incidentes 8")).toEqual({
      type: "incidents",
      limit: 8,
    });
    expect(parseTelegramCommand("/pause sentinel")).toEqual({
      type: "pause",
      target: "SENTINEL",
    });
    expect(parseTelegramCommand("/pause all")).toEqual({
      type: "pause",
      target: "ALL",
    });
    expect(parseTelegramCommand("/resume hunter")).toEqual({
      type: "resume",
      target: "HUNTER",
    });
    expect(
      parseTelegramCommand("/feedback Aurora positivo excelente fit de API"),
    ).toEqual({
      type: "feedback",
      companyQuery: "Aurora",
      rating: "GOOD_FIT",
      reason: "excelente fit de API",
    });
    expect(parseTelegramCommand("/feedback Empresa X negativo fora de escopo")).toEqual({
      type: "feedback",
      companyQuery: "Empresa X",
      rating: "FALSE_POSITIVE",
      reason: "fora de escopo",
    });
  });

  it("bloqueia comandos perigosos de shell, SQL ou deploy via chat", () => {
    expect(parseTelegramCommand("/shell ls -la").type).toBe("forbidden");
    expect(parseTelegramCommand("/sql SELECT * FROM users").type).toBe(
      "forbidden",
    );
    expect(parseTelegramCommand("/deploy production").type).toBe("forbidden");
    expect(parseTelegramCommand("teste; DROP TABLE companies").type).toBe(
      "forbidden",
    );
  });
});
