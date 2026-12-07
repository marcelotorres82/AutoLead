import { describe, expect, it } from "vitest";
import {
  AGENT_DEFINITIONS,
  agentNames,
  checkQuotaGuard,
  computeNextRunIso,
  GLOBAL_DEFAULT_LIMITS,
  selectAgentsDueForWindow,
} from "@/lib/agents/registry";
import {
  computeAverageIcp,
  computeHumanPrecision,
} from "@/lib/analytics-repository";

describe("ATLAS multi-agent registry, quotas, schedules e denominadores", () => {
  it("define todos os 8 agentes lógicos com timezone America/Sao_Paulo", () => {
    expect(agentNames).toHaveLength(8);
    for (const name of agentNames) {
      expect(AGENT_DEFINITIONS[name].timezone).toBe("America/Sao_Paulo");
    }
  });

  it("aplica limites por execução (16 buscas / 3 IA), quota diária (48 / 12) e orçamento mensal", () => {
    expect(GLOBAL_DEFAULT_LIMITS.maxSearchesPerRun).toBe(16);
    expect(GLOBAL_DEFAULT_LIMITS.maxAiCallsPerRun).toBe(3);
    expect(GLOBAL_DEFAULT_LIMITS.dailySearchQuota).toBe(48);
    expect(GLOBAL_DEFAULT_LIMITS.dailyAiQuota).toBe(12);

    // Dentro dos limites
    expect(
      checkQuotaGuard({
        searchesToday: 10,
        aiCallsToday: 2,
        monthlyCostUsd: 5,
        plannedSearches: 16,
        plannedAiCalls: 3,
      }).allowed,
    ).toBe(true);

    // Acima do teto por run
    expect(
      checkQuotaGuard({
        searchesToday: 0,
        aiCallsToday: 0,
        monthlyCostUsd: 0,
        plannedSearches: 17,
        plannedAiCalls: 1,
      }).allowed,
    ).toBe(false);

    // Acima da quota diária global
    expect(
      checkQuotaGuard({
        searchesToday: 40,
        aiCallsToday: 4,
        monthlyCostUsd: 2,
        plannedSearches: 10,
        plannedAiCalls: 1,
      }).allowed,
    ).toBe(false);

    // Orçamento mensal excedido
    expect(
      checkQuotaGuard({
        searchesToday: 0,
        aiCallsToday: 0,
        monthlyCostUsd: 25,
        plannedSearches: 3,
        plannedAiCalls: 0,
      }).allowed,
    ).toBe(false);
  });

  it("seleciona corretamente agentes por janela horária em America/Sao_Paulo", () => {
    // Segunda 06:00 BRT = 09:00 UTC
    const sixAmBrt = new Date("2026-12-07T09:00:00.000Z");
    expect(selectAgentsDueForWindow(sixAmBrt)).toEqual(["SENTINEL", "HUNTER"]);

    // Segunda 07:00 BRT = 10:00 UTC
    const sevenAmBrt = new Date("2026-12-07T10:00:00.000Z");
    expect(selectAgentsDueForWindow(sevenAmBrt)).toEqual([
      "SENTINEL",
      "ARGUS",
      "ORACLE",
    ]);

    // Segunda 08:00 BRT = 11:00 UTC
    const eightAmBrt = new Date("2026-12-07T11:00:00.000Z");
    expect(selectAgentsDueForWindow(eightAmBrt)).toEqual(["SENTINEL", "IRIS"]);

    // 18:00 BRT = 21:00 UTC
    const sixPmBrt = new Date("2026-12-07T21:00:00.000Z");
    expect(selectAgentsDueForWindow(sixPmBrt)).toEqual(["SENTINEL", "ATLAS"]);

    // 22:00 BRT = 01:00 UTC do dia seguinte
    const tenPmBrt = new Date("2026-12-08T01:00:00.000Z");
    expect(selectAgentsDueForWindow(tenPmBrt)).toEqual([
      "SENTINEL",
      "HEPHAESTUS",
      "AEGIS_HERMES",
    ]);

    const next = computeNextRunIso("HUNTER", sixAmBrt);
    expect(new Date(next).getTime()).toBeGreaterThan(sixAmBrt.getTime());
  });

  it("calcula ICP médio apenas sobre scores avaliados e nunca trata vazio como zero", () => {
    const empty = computeAverageIcp([null, undefined, null]);
    expect(empty.avg).toBeNull();
    expect(empty.evaluatedCount).toBe(0);
    expect(empty.pendingCount).toBe(3);

    const mixed = computeAverageIcp([60, null, 80, undefined]);
    expect(mixed.avg).toBe(70);
    expect(mixed.evaluatedCount).toBe(2);
    expect(mixed.pendingCount).toBe(2);
  });

  it("calcula precisão humana com denominador explícito e null quando vazio", () => {
    expect(computeHumanPrecision([]).rate).toBeNull();
    const res = computeHumanPrecision([
      "GOOD_FIT",
      "APPROVE",
      "FALSE_POSITIVE",
      "REJECT",
    ]);
    expect(res.positive).toBe(2);
    expect(res.total).toBe(4);
    expect(res.rate).toBe(50);
  });
});
