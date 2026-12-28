import {
  evidenceTypes,
  type EvidenceRecord,
  type EvidenceType,
} from "@/lib/evidence-intelligence";
import type { Company } from "@/lib/domain";
import {
  akamaiProducts,
  evaluateProductFit,
  type AkamaiProduct,
  type ProductFitReport,
  type ProductFitStatus,
} from "@/lib/product-fit";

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
  > &
    Partial<Pick<Company, "name" | "tradeName" | "domain">>,
): ProductFitReport {
  const icpScore =
    company.purchaseFitScore === null || company.purchaseFitScore === undefined
      ? undefined
      : company.purchaseFitScore;
  const report = evaluateProductFit({
    evidence: companyEvidenceRecords(company.evidenceDetails ?? []),
    icpScore,
    company: {
      names: [company.name, company.tradeName].filter((name): name is string =>
        Boolean(name),
      ),
      domain: company.domain,
    },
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

/**
 * Filtro da lista de empresas por fit de produto. Formato da URL:
 * `Produto:STATUS` (ex.: `Guardicore:CONFIRMED`). `OPEN` aceita confirmado
 * ou pendente de qualificação (exclui só o insuficiente).
 */
export type ProductFitFilterStatus = ProductFitStatus | "OPEN";
export type ProductFitFilter = {
  product: AkamaiProduct;
  status: ProductFitFilterStatus;
};

const filterStatuses = new Set<string>([
  "CONFIRMED",
  "PENDING_QUALIFICATION",
  "INSUFFICIENT",
  "OPEN",
]);

export function parseProductFitFilter(
  raw: string | null | undefined,
): ProductFitFilter | null {
  if (!raw) return null;
  const separator = raw.lastIndexOf(":");
  if (separator <= 0) return null;
  const product = raw.slice(0, separator);
  const status = raw.slice(separator + 1);
  if (!(akamaiProducts as readonly string[]).includes(product)) return null;
  if (!filterStatuses.has(status)) return null;
  return {
    product: product as AkamaiProduct,
    status: status as ProductFitFilterStatus,
  };
}

export function serializeProductFitFilter(filter: ProductFitFilter): string {
  return `${filter.product}:${filter.status}`;
}

export function matchesProductFitFilter(
  status: ProductFitStatus,
  filter: ProductFitFilter,
): boolean {
  if (filter.status === "OPEN") return status !== "INSUFFICIENT";
  return status === filter.status;
}

/** Status de cada produto, para colunas de exportação (sem números inventados). */
export function productFitStatuses(
  company: Parameters<typeof productFitForCompany>[0],
): Record<AkamaiProduct, ProductFitStatus> {
  const report = productFitForCompany(company);
  return Object.fromEntries(
    akamaiProducts.map((product) => [product, report.products[product].status]),
  ) as Record<AkamaiProduct, ProductFitStatus>;
}
