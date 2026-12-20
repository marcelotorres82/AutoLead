import { describe, expect, it } from "vitest";
import { demoCompanies } from "@/lib/demo-data";
import type { Company } from "@/lib/domain";
import type { Persona } from "@/lib/operations-types";
import {
  buildCompaniesCsv,
  buildCompaniesJson,
  csvExportFilename,
} from "@/lib/company-export";

const persona = (id: string, companyId: string): Persona => ({
  id,
  name: `Persona ${id}`,
  title: "CISO",
  companyId,
  seniority: "Diretoria",
  area: "Segurança",
  solution: "WAAP",
  priority: 1,
  role: "Decisor",
  lushaCreditUsed: false,
  sentToSalesloft: false,
  reviewStatus: "Aprovado",
});

function csvLines(csv: string) {
  return csv.replace(/^\uFEFF/, "").split("\r\n");
}

describe("buildCompaniesCsv", () => {
  it("mantém o cabeçalho das colunas exportadas", () => {
    const [header] = csvLines(
      buildCompaniesCsv(demoCompanies, new URLSearchParams()),
    );
    expect(header).toBe(
      [
        "nome",
        "dominio",
        "linkedin",
        "vertical",
        "subvertical",
        "estado",
        "solucao",
        "icp_purchase_fit",
        "evidencia_financeira",
        "score",
        "opportunity",
        "confidence",
        "exposicao_digital",
        "waap",
        "api_security",
        "guardicore",
        "fit_waap",
        "fit_api_security",
        "fit_guardicore",
        "fit_workforce_protector",
        "qualificacao",
        "evidencias",
        "fontes",
        "why_now",
        "status",
        "observacao",
      ]
        .map((h) => `"${h}"`)
        .join(","),
    );
  });

  it("exporta o status alterado localmente (modo demonstração)", () => {
    const local: Company[] = demoCompanies.map((c) =>
      c.id === "demo-verde" ? { ...c, status: "Pausada" } : c,
    );
    const csv = buildCompaniesCsv(
      local,
      new URLSearchParams({ ids: "demo-verde" }),
    );
    const lines = csvLines(csv);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("Fundação Verde Amanhã");
    expect(lines[1]).toContain('"Pausada"');
    // O status original do arquivo de demonstração não vaza.
    const original = demoCompanies.find((c) => c.id === "demo-verde")!.status;
    expect(original).not.toBe("Pausada");
  });

  it("aplica filtros e seleção como a tela", () => {
    const csv = buildCompaniesCsv(
      demoCompanies,
      new URLSearchParams({ qualification: "REVIEW" }),
    );
    expect(csv).toContain("Fundação Verde Amanhã");
    expect(csv).not.toContain("Aurora Mercado Digital");
  });

  it("lista vazia gera só o BOM", () => {
    expect(
      buildCompaniesCsv(
        demoCompanies,
        new URLSearchParams({ ids: "inexistente" }),
      ),
    ).toBe("\uFEFF");
  });

  it("nome de arquivo usa a data ISO", () => {
    expect(csvExportFilename(new Date("2026-12-20T03:00:00Z"))).toBe(
      "prospect-radar-2026-12-20.csv",
    );
  });
});

describe("buildCompaniesJson", () => {
  it("exporta só personas das empresas exportadas, incluindo as criadas localmente", () => {
    const json = buildCompaniesJson({
      allCompanies: demoCompanies,
      personas: [persona("a", "demo-verde"), persona("b", "demo-aurora")],
      history: [],
      params: new URLSearchParams({ ids: "demo-verde" }),
      mode: "demo",
      now: new Date("2026-12-20T00:00:00Z"),
    });
    expect(json.schemaVersion).toBe("2.0");
    expect(json.exportedAt).toBe("2026-12-20T00:00:00.000Z");
    expect(json.filters).toEqual({ mode: "demo" });
    expect(json.companies.map((c) => c.id)).toEqual(["demo-verde"]);
    expect(json.personas.map((p) => p.id)).toEqual(["a"]);
    expect(json.history).toEqual([]);
  });

  it("evidências e sinais técnicos pertencem só às empresas exportadas", () => {
    const json = buildCompaniesJson({
      allCompanies: demoCompanies,
      personas: [],
      history: [],
      params: new URLSearchParams({ ids: "demo-aurora" }),
      mode: "real",
    });
    expect(json.evidence.length).toBeGreaterThan(0);
    expect(json.evidence.every((e) => e.companyId === "demo-aurora")).toBe(
      true,
    );
    expect(
      json.technicalSignals.every((s) => s.companyId === "demo-aurora"),
    ).toBe(true);
  });

  it("sem evidenceDetails, converte as fontes em evidência não verificada", () => {
    const base = demoCompanies[0];
    const company: Company = { ...base, evidenceDetails: undefined };
    const json = buildCompaniesJson({
      allCompanies: [company],
      personas: [],
      history: [],
      params: new URLSearchParams({ ids: company.id }),
      mode: "real",
    });
    expect(json.evidence).toHaveLength(company.sources.length);
    expect(json.evidence.every((e) => e.verified === false)).toBe(true);
  });
});

describe("buildCompaniesJson com evidenceDetails", () => {
  it("cada evidência leva o companyId da empresa exportada", () => {
    const base = demoCompanies[0];
    const evidence = {
      id: "ev-1",
      type: "technology",
      statementKind: "FACT" as const,
      claim: "Portal web público",
      sourceUrl: "https://example.com/portal",
      collectedAt: "2026-12-01T00:00:00.000Z",
      confidence: 80,
      sourceQuality: 70,
      freshnessScore: 90,
      verified: true,
      relevantSolutions: ["WAAP" as const],
    };
    const company = {
      ...base,
      id: "com-evidencia",
      evidenceDetails: [evidence],
    } as Company;
    const json = buildCompaniesJson({
      allCompanies: [company],
      personas: [],
      history: [],
      params: new URLSearchParams({ ids: "com-evidencia" }),
      mode: "real",
    });
    expect(json.evidence).toEqual([
      { ...evidence, companyId: "com-evidencia" },
    ]);
  });
});
