import { describe, expect, it } from "vitest";
import {
  calculateEvidenceFirstScores,
  type EvidenceRecord,
} from "@/lib/evidence-intelligence";
import {
  calculatePurchaseFitScore,
  evaluateCommercialEligibility,
  PURCHASE_FIT_MIN_THRESHOLD,
  PURCHASE_FIT_VERSION,
} from "@/lib/purchase-fit";

function makeEvidence(overrides: Partial<EvidenceRecord>): EvidenceRecord {
  return {
    type: "other",
    statementKind: "FACT",
    claim: "Fato verificável",
    sourceUrl: "https://empresa.com.br/sobre",
    sourceTitle: "Portal oficial",
    publisher: "empresa.com.br",
    publishedAt: "2026-10-15T12:00:00.000Z",
    collectedAt: "2026-12-01T12:00:00.000Z",
    excerpt: "Excerto verificável",
    confidence: 90,
    sourceQuality: 95,
    freshnessScore: 100,
    verified: true,
    relevantSolutions: ["WAAP"],
    ...overrides,
  };
}

describe("purchaseFitScore (ICP determinístico)", () => {
  it("pontua zero em componentes sem evidência e nunca fabrica valores", () => {
    const report = calculatePurchaseFitScore({
      vertical: "Retail",
      recommendedSolution: "WAAP",
      evidence: [],
    });

    expect(report.version).toBe(PURCHASE_FIT_VERSION);
    expect(report.score).toBe(0);
    expect(report.hasFinancialEvidence).toBe(false);
    expect(report.eligible).toBe(false);
    expect(report.qualificationStatus).toBe("NEEDS_RESEARCH");
    expect(report.components.financialCapacity.score).toBe(0);
    expect(report.components.sizeComplexity.score).toBe(0);
    expect(report.components.techMaturity.score).toBe(0);
    expect(report.components.technicalFit.score).toBe(0);
    expect(report.components.techInvestment.score).toBe(0);
  });

  it("classifica NEEDS_RESEARCH quando não há evidência financeira, mesmo com total >= 50", () => {
    const evidence: EvidenceRecord[] = [
      makeEvidence({
        claim: "Mais de 2.500 funcionários e 40 filiais com operação em todo o Brasil",
        sourceUrl: "https://empresa.com.br/institucional",
        sourceQuality: 100,
      }),
      makeEvidence({
        claim: "Opera plataforma digital omnichannel e-commerce em AWS e Kubernetes com microsserviços",
        sourceUrl: "https://empresa.com.br/tecnologia",
        sourceQuality: 100,
      }),
      makeEvidence({
        claim: "Proteção de APIs e segurança de aplicações web com WAAP e Zero Trust em datacenter híbrido",
        sourceUrl: "https://empresa.com.br/seguranca",
        sourceQuality: 100,
        relevantSolutions: ["WAAP", "API Security", "Guardicore"],
      }),
      makeEvidence({
        claim: "Contratação aberta de CISO, AppSec e DevSecOps para transformação digital",
        sourceUrl: "https://empresa.com.br/carreiras",
        sourceQuality: 100,
      }),
      makeEvidence({
        claim: "Novo projeto de modernização e migração para nuvem em andamento",
        sourceUrl: "https://empresa.com.br/noticias/nuvem",
        sourceQuality: 100,
      }),
      makeEvidence({
        claim: "APIs públicas com alto volume de acessos no checkout e portal do cliente",
        sourceUrl: "https://empresa.com.br/developers",
        sourceQuality: 100,
        relevantSolutions: ["API Security", "WAAP"],
      }),
    ];

    const report = calculatePurchaseFitScore({
      vertical: "Retail",
      recommendedSolution: "WAAP",
      evidence,
    });

    expect(report.score).toBeGreaterThanOrEqual(50);
    expect(report.hasFinancialEvidence).toBe(false);
    expect(report.eligible).toBe(false);
    expect(report.qualificationStatus).toBe("NEEDS_RESEARCH");
  });

  it("respeita estritamente a fronteira 49 vs 50 com evidência financeira", () => {
    // 20 (financial) + 12 (size) + 8 (invest) + 9 (fit_exposed_surface) = 49
    const score49Evidence: EvidenceRecord[] = [
      makeEvidence({
        claim: "Faturamento anual de R$ 450 milhões publicado no relatório anual",
        sourceUrl: "https://empresa.com.br/ri",
        sourceQuality: 100,
        relevantSolutions: [],
      }),
      makeEvidence({
        claim: "Mais de 1.200 colaboradores atuando no Brasil",
        sourceUrl: "https://empresa.com.br/sobre",
        sourceQuality: 100,
        relevantSolutions: [],
      }),
      makeEvidence({
        claim: "Investimento em modernização e transformação digital anunciado",
        sourceUrl: "https://empresa.com.br/imprensa",
        sourceQuality: 100,
        relevantSolutions: [],
      }),
      makeEvidence({
        claim: "Alto volume de acessos no checkout e autenticação de clientes",
        sourceUrl: "https://empresa.com.br/loja",
        sourceQuality: 100,
        relevantSolutions: ["WAAP"],
      }),
    ];
    const report49 = calculatePurchaseFitScore({
      vertical: "Retail",
      recommendedSolution: "WAAP",
      evidence: score49Evidence,
    });
    expect(report49.hasFinancialEvidence).toBe(true);
    expect(report49.score).toBe(49);
    expect(report49.eligible).toBe(false);
    expect(report49.qualificationStatus).toBe("NEEDS_RESEARCH");

    // +1 sinal técnico em techMaturity => 49 + 2 = 51 (>= 50), ou ajustando qualidade para exatamente 50
    const report50 = calculatePurchaseFitScore({
      vertical: "Retail",
      recommendedSolution: "WAAP",
      evidence: [
        ...score49Evidence,
        makeEvidence({
          claim: "Plataforma digital em produção para atendimento nacional",
          sourceUrl: "https://empresa.com.br/plataforma",
          sourceQuality: 80,
          freshnessScore: 100,
          relevantSolutions: [],
        }),
      ],
    });
    expect(report50.score).toBeGreaterThanOrEqual(PURCHASE_FIT_MIN_THRESHOLD);
    expect(report50.hasFinancialEvidence).toBe(true);
    expect(report50.eligible).toBe(true);
    expect(report50.qualificationStatus).toBe("READY");
  });

  it("usa rubrica de orçamento e contratação pública para governo e não duplica evidências", () => {
    const singleEvidence = makeEvidence({
      claim:
        "Órgão federal publica edital no PNCP com orçamento aprovado de R$ 80 milhões para segurança de aplicações, cloud e contratação de especialistas",
      sourceUrl: "https://pncp.gov.br/app/editais/12345",
      sourceQuality: 95,
      relevantSolutions: ["WAAP"],
    });

    const report = calculatePurchaseFitScore({
      vertical: "Federal and Central",
      recommendedSolution: "WAAP",
      evidence: [singleEvidence],
    });

    expect(report.sectorType).toBe("public");
    expect(report.hasFinancialEvidence).toBe(true);
    expect(report.components.financialCapacity.score).toBe(20);
    // Mesmo texto não pode ser pontuado novamente em outros componentes
    expect(report.components.sizeComplexity.score).toBe(0);
    expect(report.components.techMaturity.score).toBe(0);
    expect(report.components.technicalFit.score).toBe(0);
    expect(report.components.techInvestment.score).toBe(0);
    expect(report.score).toBe(20);
  });

  it("combina vertical válida, operação no Brasil, gate original e ICP >= 50", () => {
    const richEvidence: EvidenceRecord[] = [
      makeEvidence({
        claim:
          "Receita líquida de R$ 2,1 bilhões divulgada na B3 com expansão nacional",
        sourceUrl: "https://varejobr.com.br/ri",
        sourceQuality: 100,
        relevantSolutions: ["WAAP"],
      }),
      makeEvidence({
        claim:
          "E-commerce e marketplace com portal de login, pagamento e aplicação web com alto tráfego",
        sourceUrl: "https://varejobr.com.br/ecommerce",
        sourceQuality: 100,
        relevantSolutions: ["WAAP"],
      }),
      makeEvidence({
        claim:
          "Mais de 3.000 funcionários em 120 filiais e centros de distribuição no Brasil",
        sourceUrl: "https://varejobr.com.br/institucional",
        sourceQuality: 100,
        relevantSolutions: ["WAAP"],
      }),
      makeEvidence({
        claim:
          "Proteção de aplicações web com WAF e segurança de APIs em arquitetura cloud AWS",
        sourceUrl: "https://valor.globo.com/varejobr-seguranca",
        sourceQuality: 85,
        relevantSolutions: ["WAAP", "API Security"],
      }),
      makeEvidence({
        claim:
          "Vagas abertas para AppSec, DevSecOps e CISO dentro da transformação digital",
        sourceUrl: "https://linkedin.com/company/varejobr",
        sourceQuality: 70,
        relevantSolutions: ["WAAP"],
      }),
      makeEvidence({
        claim:
          "Campanha de promoção e Black Friday no e-commerce com portal de pagamento e aplicação web dedicada",
        sourceUrl: "https://exame.com/varejobr-black-friday",
        sourceQuality: 85,
        relevantSolutions: ["WAAP"],
      }),
    ];

    const evidenceScores = calculateEvidenceFirstScores(richEvidence, [
      {
        type: "application",
        value: "E-commerce",
        sourceUrl: "https://varejobr.com.br/ecommerce",
        detectionMethod: "search",
        confidence: 80,
        detectedAt: "2026-12-01T12:00:00.000Z",
      },
    ]);

    // Válido completo
    const ok = evaluateCommercialEligibility({
      vertical: "Retail",
      subsegment: "Varejo e e-commerce",
      operatesInBrazil: true,
      evidenceScores,
      evidence: richEvidence,
      recommendedSolution: "WAAP",
    });
    expect(ok.eligible).toBe(true);
    expect(ok.qualificationStatus).toBe("READY");

    // Vertical inválida -> rejeitado
    const badVertical = evaluateCommercialEligibility({
      vertical: "Finance",
      subsegment: "Bancos",
      operatesInBrazil: true,
      evidenceScores,
      evidence: richEvidence,
      recommendedSolution: "WAAP",
    });
    expect(badVertical.eligible).toBe(false);
    expect(badVertical.qualificationStatus).toBe("NEEDS_RESEARCH");

    // Sem operação no Brasil -> rejeitado
    const noBrazil = evaluateCommercialEligibility({
      vertical: "Retail",
      subsegment: "Varejo e e-commerce",
      operatesInBrazil: false,
      evidenceScores,
      evidence: richEvidence,
      recommendedSolution: "WAAP",
    });
    expect(noBrazil.eligible).toBe(false);

    // Gate original falhando (opportunity < 65) -> rejeitado mesmo com ICP >= 50
    const lowOpp = evaluateCommercialEligibility({
      vertical: "Retail",
      subsegment: "Varejo e e-commerce",
      operatesInBrazil: true,
      evidenceScores: { ...evidenceScores, opportunityScore: 60 },
      evidence: richEvidence,
      recommendedSolution: "WAAP",
    });
    expect(lowOpp.purchaseFit.eligible).toBe(true);
    expect(lowOpp.originalGate.passed).toBe(false);
    expect(lowOpp.eligible).toBe(false);
  });
});
