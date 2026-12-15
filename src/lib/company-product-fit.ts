import {
  evidenceTypes,
  type EvidenceRecord,
  type EvidenceType,
} from "@/lib/evidence-intelligence";
import type { Company } from "@/lib/domain";
import { evaluateProductFit, type ProductFitReport } from "@/lib/product-fit";

const knownTypes = new Set<string>(evidenceTypes);

/**
 * Converte as evidências já gravadas da empresa para o formato do motor de
 * fit por produto. Nada é inventado: tipos desconhecidos viram "other" e
 * evidências sem URL ficam de fora (não podem decidir nada).
 */
export function companyEvidenceRecords(
  details: NonNullable<Company["evidenceDetails"]>,
): EvidenceRecord[] {
  return details
    .filter((item) => item.sourceUrl)
    .map((item) => ({
      type: knownTypes.has(item.type) ? (item.type as EvidenceType) : "other",
      statementKind: item.statementKind,
      claim: item.claim,
      sourceUrl: item.sourceUrl,
      sourceTitle: item.sourceTitle,
      publisher: item.publisher,
      publishedAt: item.publishedAt,
      collectedAt: item.collectedAt,
      excerpt: item.excerpt,
      confidence: item.confidence,
      sourceQuality: item.sourceQuality,
      freshnessScore: item.freshnessScore,
      verified: item.verified,
      relevantSolutions: item.relevantSolutions,
    }));
}

/**
 * Fit por produto calculado a partir das evidências gravadas (somente
 * leitura, sem migração). Mantém os gates existentes: ICP >= 50 e evidência
 * financeira verificável; sem eles, nenhum produto aparece como confirmado.
 */
export function productFitForCompany(
  company: Pick<
    Company,
    "evidenceDetails" | "purchaseFitScore" | "hasFinancialEvidence"
  >,
): ProductFitReport {
  const icpScore =
    company.purchaseFitScore === null || company.purchaseFitScore === undefined
      ? undefined
      : company.purchaseFitScore;
  const report = evaluateProductFit({
    evidence: companyEvidenceRecords(company.evidenceDetails ?? []),
    icpScore,
  });
  if (icpScore === undefined || company.hasFinancialEvidence === true) {
    return report;
  }
  const products = { ...report.products };
  for (const key of Object.keys(products) as Array<keyof typeof products>) {
    const result = products[key];
    if (result.status !== "CONFIRMED") continue;
    products[key] = {
      ...result,
      status: "PENDING_QUALIFICATION",
      reasons: [
        ...result.reasons,
        "Sem evidência financeira verificável; fit não confirmado.",
      ],
    };
  }
  return { ...report, products };
}
