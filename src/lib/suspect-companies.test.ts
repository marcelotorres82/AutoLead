import { describe, expect, it } from "vitest";
import {
  buildSuspectReport,
  suspectReportToCsv,
} from "@/lib/suspect-companies";

const template = "atua no mercado brasileiro no segmento de";

describe("relatório de leads suspeitos (só leitura)", () => {
  const companies = [
    {
      id: "1",
      name: "Pq fazer um site com wordpress?",
      domain: "reddit.com",
      description: `Empresa ${template} Logística.`,
      classificationSourceUrl: "https://www.reddit.com/r/brdev/comments/abc/",
      status: "Revisão",
      purchaseFitScore: 15,
    },
    {
      id: "2",
      name: "Agendamento de exames",
      domain: "agendamento.amaissaude.com.br",
      description: `Empresa ${template} Saúde.`,
      status: "Revisão",
      purchaseFitScore: 0,
    },
    {
      id: "3",
      name: "Jamef",
      domain: "jamef.com.br",
      description: "Transportadora de cargas fracionadas.",
      classificationSourceUrl: "https://www.jamef.com.br/sobre",
      status: "Novo",
      purchaseFitScore: 72,
    },
  ];

  it("separa os suspeitos e conta por motivo", () => {
    const report = buildSuspectReport(
      companies,
      new Date("2026-12-11T20:00:00Z"),
    );
    expect(report.totalCompanies).toBe(3);
    expect(report.suspectCount).toBe(2);
    expect(report.suspects.map((s) => s.id).sort()).toEqual(["1", "2"]);
    const reasons = Object.fromEntries(
      report.byReason.map((r) => [r.reason, r.count]),
    );
    expect(reasons.non_company_domain).toBe(1);
    expect(reasons.service_subdomain).toBe(1);
    expect(reasons.question_title).toBe(1);
  });

  it("não marca empresa real", () => {
    const report = buildSuspectReport([companies[2]]);
    expect(report.suspectCount).toBe(0);
  });

  it("gera CSV com nome, domínio e motivos em português", () => {
    const csv = suspectReportToCsv(buildSuspectReport(companies));
    expect(csv).toContain("reddit.com");
    expect(csv).toContain("Página de serviço");
    expect(csv).not.toContain("jamef.com.br");
  });
});
