import { describe, expect, it } from "vitest";
import type { Company } from "@/lib/domain";
import {
  companyEvidenceRecords,
  matchesProductFitFilter,
  parseProductFitFilter,
  productFitForCompany,
  productFitStatuses,
  serializeProductFitFilter,
} from "@/lib/company-product-fit";

type Detail = NonNullable<Company["evidenceDetails"]>[number];

function detail(claim: string, overrides: Partial<Detail> = {}): Detail {
  return {
    id: claim.slice(0, 12),
    type: "infrastructure",
    statementKind: "FACT",
    claim,
    sourceUrl: "https://ri.exemplo.com.br/relatorio-anual-2025",
    collectedAt: "2026-12-12T10:00:00.000Z",
    publishedAt: "2026-11-30T00:00:00.000Z",
    confidence: 90,
    sourceQuality: 90,
    freshnessScore: 90,
    verified: true,
    relevantSolutions: [],
    ...overrides,
  };
}

const SERVERS_50 = detail(
  "A empresa opera 50 servidores virtuais em data center próprio.",
);

describe("companyEvidenceRecords", () => {
  it("tipo desconhecido vira 'other' e não descarta a evidência", () => {
    const [record] = companyEvidenceRecords([
      detail("x", { type: "tipo-legado" }),
    ]);
    expect(record.type).toBe("other");
    expect(record).not.toHaveProperty("id");
  });

  it("evidência sem URL não entra no cálculo", () => {
    expect(companyEvidenceRecords([detail("x", { sourceUrl: "" })])).toEqual(
      [],
    );
  });
});

describe("productFitForCompany", () => {
  it("sem evidências: todos os produtos pendentes, nunca zero/insuficiente", () => {
    const report = productFitForCompany({
      evidenceDetails: undefined,
      purchaseFitScore: 70,
      hasFinancialEvidence: true,
    });
    for (const result of Object.values(report.products)) {
      expect(result.status).toBe("PENDING_QUALIFICATION");
    }
  });

  it("50 servidores comprovados + ICP 50 + evidência financeira confirma Guardicore", () => {
    const report = productFitForCompany({
      evidenceDetails: [SERVERS_50],
      purchaseFitScore: 50,
      hasFinancialEvidence: true,
    });
    expect(report.products.Guardicore.status).toBe("CONFIRMED");
    expect(report.products.Guardicore.metrics[0].sourceUrl).toBe(
      SERVERS_50.sourceUrl,
    );
  });

  it("ICP 49 não confirma", () => {
    const report = productFitForCompany({
      evidenceDetails: [SERVERS_50],
      purchaseFitScore: 49,
      hasFinancialEvidence: true,
    });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
  });

  it("ICP pendente (null) não confirma", () => {
    const report = productFitForCompany({
      evidenceDetails: [SERVERS_50],
      purchaseFitScore: null,
      hasFinancialEvidence: true,
    });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
  });

  it("sem evidência financeira o gate existente é mantido", () => {
    const report = productFitForCompany({
      evidenceDetails: [SERVERS_50],
      purchaseFitScore: 80,
      hasFinancialEvidence: false,
    });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
    expect(report.products.Guardicore.reasons.at(-1)).toMatch(
      /evidência financeira/,
    );
  });

  it("49 servidores continua insuficiente mesmo sem evidência financeira", () => {
    const report = productFitForCompany({
      evidenceDetails: [
        detail("A empresa opera 49 servidores físicos em data center."),
      ],
      purchaseFitScore: 80,
      hasFinancialEvidence: false,
    });
    expect(report.products.Guardicore.status).toBe("INSUFFICIENT");
  });

  it("inferência não verificada não confirma Guardicore", () => {
    const report = productFitForCompany({
      evidenceDetails: [
        { ...SERVERS_50, statementKind: "INFERENCE", verified: false },
      ],
      purchaseFitScore: 80,
      hasFinancialEvidence: true,
    });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
  });

  it("fato não verificado (statementKind FACT) não confirma Guardicore", () => {
    const report = productFitForCompany({
      evidenceDetails: [{ ...SERVERS_50, verified: false }],
      purchaseFitScore: 80,
      hasFinancialEvidence: true,
    });
    expect(report.products.Guardicore.status).toBe("PENDING_QUALIFICATION");
  });

  it("Workforce: 1501 empregados sem usuários comprovados fica pendente", () => {
    const report = productFitForCompany({
      evidenceDetails: [detail("A companhia tem 1.501 funcionários.")],
      purchaseFitScore: 80,
      hasFinancialEvidence: true,
    });
    expect(report.products["Workforce Protector"].status).toBe(
      "PENDING_QUALIFICATION",
    );
  });
});

describe("filtro por fit de produto", () => {
  it("aceita só produto e status conhecidos", () => {
    expect(parseProductFitFilter("Guardicore:CONFIRMED")).toEqual({
      product: "Guardicore",
      status: "CONFIRMED",
    });
    expect(parseProductFitFilter("Workforce Protector:OPEN")).toEqual({
      product: "Workforce Protector",
      status: "OPEN",
    });
    expect(
      parseProductFitFilter("API Security:PENDING_QUALIFICATION")?.status,
    ).toBe("PENDING_QUALIFICATION");
    for (const raw of [
      null,
      "",
      "Guardicore",
      ":CONFIRMED",
      "Firewall:CONFIRMED",
      "WAAP:confirmed",
      "WAAP:YES",
    ]) {
      expect(parseProductFitFilter(raw)).toBeNull();
    }
  });

  it("serializa e lê de volta o mesmo filtro", () => {
    const filter = { product: "API Security", status: "OPEN" } as const;
    expect(parseProductFitFilter(serializeProductFitFilter(filter))).toEqual(
      filter,
    );
  });

  it("OPEN aceita confirmado e pendente, nunca insuficiente", () => {
    const open = { product: "WAAP", status: "OPEN" } as const;
    expect(matchesProductFitFilter("CONFIRMED", open)).toBe(true);
    expect(matchesProductFitFilter("PENDING_QUALIFICATION", open)).toBe(true);
    expect(matchesProductFitFilter("INSUFFICIENT", open)).toBe(false);
    const confirmed = { product: "WAAP", status: "CONFIRMED" } as const;
    expect(matchesProductFitFilter("PENDING_QUALIFICATION", confirmed)).toBe(
      false,
    );
  });

  it("fronteira Guardicore 49/50 no filtro de confirmados", () => {
    const filter = { product: "Guardicore", status: "CONFIRMED" } as const;
    const base = { purchaseFitScore: 70, hasFinancialEvidence: true };
    const with49 = productFitStatuses({
      ...base,
      evidenceDetails: [
        detail(
          "A empresa opera 49 servidores virtuais em data center próprio.",
        ),
      ],
    });
    const with50 = productFitStatuses({
      ...base,
      evidenceDetails: [SERVERS_50],
    });
    expect(matchesProductFitFilter(with49.Guardicore, filter)).toBe(false);
    expect(matchesProductFitFilter(with50.Guardicore, filter)).toBe(true);
  });

  it("ICP abaixo de 50 nunca passa no filtro de confirmados", () => {
    const statuses = productFitStatuses({
      purchaseFitScore: 49,
      hasFinancialEvidence: true,
      evidenceDetails: [SERVERS_50],
    });
    expect(statuses.Guardicore).not.toBe("CONFIRMED");
  });

  it("sem evidências: pendente em todos os produtos (filtro OPEN inclui)", () => {
    const statuses = productFitStatuses({
      purchaseFitScore: undefined,
      hasFinancialEvidence: undefined,
      evidenceDetails: [],
    });
    expect(Object.values(statuses)).toEqual([
      "PENDING_QUALIFICATION",
      "PENDING_QUALIFICATION",
      "PENDING_QUALIFICATION",
      "PENDING_QUALIFICATION",
    ]);
  });
});
