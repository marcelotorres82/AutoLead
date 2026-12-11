import { describe, expect, it } from "vitest";
import {
  AGENT_DEFINITIONS,
  agentNames,
  checkQuotaGuard,
  computeNextRunIso,
  GLOBAL_DEFAULT_LIMITS,
  hasRequiredAgentIntegrations,
  isPausedForWeekend,
  selectAgentsDueForWindow,
  WEEKEND_PAUSED_AGENTS,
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

  it("permite buscas gratuitas limitadas e bloqueia IA paga mesmo com override", () => {
    expect(GLOBAL_DEFAULT_LIMITS.maxSearchesPerRun).toBe(16);
    expect(GLOBAL_DEFAULT_LIMITS.maxAiCallsPerRun).toBe(0);
    expect(GLOBAL_DEFAULT_LIMITS.dailySearchQuota).toBe(48);
    expect(GLOBAL_DEFAULT_LIMITS.dailyAiQuota).toBe(0);
    expect(GLOBAL_DEFAULT_LIMITS.monthlyBudgetUsd).toBe(0);
    const base = { searchesToday: 10, aiCallsToday: 0, monthlyCostUsd: 0, plannedSearches: 8, plannedAiCalls: 0 };
    expect(checkQuotaGuard(base).allowed).toBe(true);
    expect(checkQuotaGuard({ ...base, plannedSearches: 17 }).allowed).toBe(false);
    expect(checkQuotaGuard({ ...base, searchesToday: 45 }).allowed).toBe(false);
    expect(checkQuotaGuard({ ...base, plannedAiCalls: 1 }).allowed).toBe(false);
    expect(checkQuotaGuard({ ...base, plannedAiCalls: 1, limits: { maxAiCallsPerRun: 3, dailyAiQuota: 12, monthlyBudgetUsd: 25 } }).allowed).toBe(false);
    expect(checkQuotaGuard({ ...base, monthlyCostUsd: 25 }).allowed).toBe(true);
  });

  it("seleciona uma janela diária por agente em America/Sao_Paulo", () => {
    const slots = [
      [6, "SENTINEL"], [7, "HUNTER"], [8, "ARGUS"], [9, "ORACLE"],
      [10, "IRIS"], [18, "ATLAS"], [21, "HEPHAESTUS"], [22, "AEGIS_HERMES"],
    ] as const;
    for (const [hour, agent] of slots) {
      const date = new Date(`2026-12-07T${String(hour).padStart(2, "0")}:00:00-03:00`);
      expect(selectAgentsDueForWindow(date)).toEqual([agent]);
      expect(AGENT_DEFINITIONS[agent].scheduleCron).toBe(`0 ${hour} * * *`);
      expect(new Date(computeNextRunIso(agent, date)).getTime()).toBe(date.getTime() + 86_400_000);
    }
    expect(selectAgentsDueForWindow(new Date("2026-12-07T12:00:00-03:00"))).toEqual([]);
  });

  it("calcula a próxima execução diária, inclusive no fim de semana", () => {
    // ARGUS pausa no fim de semana: depois de sexta, a próxima execução é segunda.
    expect(computeNextRunIso("ARGUS", new Date("2026-12-11T12:00:00-03:00"))).toBe("2026-12-14T11:00:00.000Z");
    // SENTINEL segue ativo no sábado.
    expect(computeNextRunIso("SENTINEL", new Date("2026-12-11T12:00:00-03:00"))).toBe("2026-12-12T09:00:00.000Z");
    expect(computeNextRunIso("ORACLE", new Date("2026-12-11T08:00:00-03:00"))).toBe("2026-12-11T12:00:00.000Z");
  });

  it("permite ARGUS sem Exa ou Gemini, mas exige banco", () => {
    const allConfigured = {
      database: true,
      exa: true,
      gemini: true,
      telegram: true,
    };
    expect(hasRequiredAgentIntegrations("ARGUS", allConfigured)).toBe(true);
    expect(
      hasRequiredAgentIntegrations("ARGUS", { ...allConfigured, exa: false }),
    ).toBe(true);
    expect(
      hasRequiredAgentIntegrations("ARGUS", {
        ...allConfigured,
        gemini: false,
      }),
    ).toBe(true);
    expect(hasRequiredAgentIntegrations("ARGUS", { ...allConfigured, database: false })).toBe(false);
    expect(
      hasRequiredAgentIntegrations("ARGUS", {
        ...allConfigured,
        gemini: false,
        ai: true,
      }),
    ).toBe(true);
    expect(
      hasRequiredAgentIntegrations("IRIS", {
        ...allConfigured,
        telegram: false,
      }),
    ).toBe(false);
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

  it("pausa a pesquisa de leads no fim de semana e mantém a de incidentes", () => {
    expect([...WEEKEND_PAUSED_AGENTS].sort()).toEqual(["ARGUS", "HUNTER", "ORACLE"]);
    const saturday = new Date("2026-12-12T08:00:00-03:00");
    const sunday = new Date("2026-12-13T23:30:00-03:00");
    const monday = new Date("2026-12-14T08:00:00-03:00");
    for (const agent of ["ARGUS", "HUNTER", "ORACLE"] as const) {
      expect(isPausedForWeekend(agent, saturday)).toBe(true);
      expect(isPausedForWeekend(agent, sunday)).toBe(true);
      expect(isPausedForWeekend(agent, monday)).toBe(false);
    }
    for (const agent of ["SENTINEL", "IRIS", "ATLAS", "HEPHAESTUS", "AEGIS_HERMES"] as const) {
      expect(isPausedForWeekend(agent, saturday)).toBe(false);
    }
    // O fuso de São Paulo decide o dia, não o UTC.
    expect(isPausedForWeekend("ARGUS", new Date("2026-12-12T02:30:00Z"))).toBe(false); // sexta 23:30 BRT
    expect(isPausedForWeekend("ARGUS", new Date("2026-12-12T03:30:00Z"))).toBe(true); // sábado 00:30 BRT
  });
});
