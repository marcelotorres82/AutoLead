import type { Company } from "@/lib/domain";
import {
  matchesProductFitFilter,
  parseProductFitFilter,
  productFitStatuses,
  serializeProductFitFilter,
  type ProductFitFilter,
} from "@/lib/company-product-fit";
import type { AkamaiProduct, ProductFitStatus } from "@/lib/product-fit";

/**
 * Filtro único da lista de empresas. A tela, o link de exportação e as
 * rotas CSV/JSON usam as mesmas funções, para que o arquivo exportado traga
 * exatamente as empresas que o usuário vê.
 */
export type QualificationFilter = "all" | "READY" | "REVIEW";

export type CompanyFilters = {
  query: string;
  vertical: string; // "Todas" = sem filtro
  subsegment: string; // "Todas" = sem filtro
  solution: string; // "Todas" = sem filtro
  status: string; // "Todos" = sem filtro
  state: string; // "Todos" = sem filtro
  qualification: QualificationFilter;
  productFit: ProductFitFilter | null;
  minIcp: number;
  minOpportunity: number;
  minConfidence: number;
};

export const defaultCompanyFilters: CompanyFilters = {
  query: "",
  vertical: "Todas",
  subsegment: "Todas",
  solution: "Todas",
  status: "Todos",
  state: "Todos",
  qualification: "all",
  productFit: null,
  minIcp: 0,
  minOpportunity: 0,
  minConfidence: 0,
};

/** Gate existente: READY, ICP >= 50 e evidência financeira verificável. */
export function isCompanyEligible(
  c: Pick<
    Company,
    "qualificationStatus" | "purchaseFitScore" | "hasFinancialEvidence"
  >,
): boolean {
  return (
    c.qualificationStatus === "READY" &&
    c.purchaseFitScore !== null &&
    c.purchaseFitScore !== undefined &&
    c.purchaseFitScore >= 50 &&
    c.hasFinancialEvidence === true
  );
}

function text(params: URLSearchParams, key: string, fallback: string) {
  const value = params.get(key)?.trim();
  return value ? value : fallback;
}

/** Número >= 0 e finito; qualquer outra coisa vira 0 (sem filtro). */
function minimum(params: URLSearchParams, key: string) {
  const value = Number(params.get(key) ?? "0");
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function parseQualification(raw: string | null): QualificationFilter {
  return raw === "READY" || raw === "REVIEW" ? raw : "all";
}

export function parseCompanyFilters(params: URLSearchParams): CompanyFilters {
  return {
    query: params.get("q")?.trim() ?? "",
    vertical: text(params, "vertical", "Todas"),
    subsegment: text(params, "subsegment", "Todas"),
    solution: text(params, "solution", "Todas"),
    status: text(params, "status", "Todos"),
    state: text(params, "state", "Todos"),
    qualification: parseQualification(params.get("qualification")),
    productFit: parseProductFitFilter(params.get("productFit")),
    minIcp: minimum(params, "minIcp"),
    minOpportunity: minimum(params, "minOpportunity"),
    minConfidence: minimum(params, "minConfidence"),
  };
}

/** Só parâmetros ativos e não sensíveis (inverso de `parseCompanyFilters`). */
export function companyFiltersToSearchParams(
  filters: CompanyFilters,
): URLSearchParams {
  const params = new URLSearchParams();
  const query = filters.query.trim();
  if (query) params.set("q", query);
  if (filters.vertical !== "Todas") params.set("vertical", filters.vertical);
  if (filters.subsegment !== "Todas")
    params.set("subsegment", filters.subsegment);
  if (filters.solution !== "Todas") params.set("solution", filters.solution);
  if (filters.status !== "Todos") params.set("status", filters.status);
  if (filters.state !== "Todos") params.set("state", filters.state);
  if (filters.qualification !== "all")
    params.set("qualification", filters.qualification);
  if (filters.productFit)
    params.set("productFit", serializeProductFitFilter(filters.productFit));
  if (filters.minIcp > 0) params.set("minIcp", String(filters.minIcp));
  if (filters.minOpportunity > 0)
    params.set("minOpportunity", String(filters.minOpportunity));
  if (filters.minConfidence > 0)
    params.set("minConfidence", String(filters.minConfidence));
  return params;
}

export const companySorts = [
  "icp",
  "opportunity",
  "confidence",
  "date",
  "name",
] as const;
export type CompanySort = (typeof companySorts)[number];

/** Ordenação padrão da tela; valor ausente ou inválido cai nela. */
export function parseCompanySort(raw: string | null | undefined): CompanySort {
  return (companySorts as readonly string[]).includes(raw ?? "")
    ? (raw as CompanySort)
    : "icp";
}

/** Mesma ordenação da tela (cópia; não altera a lista recebida). */
export function sortCompanies<T extends Company>(
  companies: readonly T[],
  sortBy: CompanySort,
): T[] {
  return companies.slice().sort((a, b) => {
    if (sortBy === "icp")
      return (b.purchaseFitScore ?? -1) - (a.purchaseFitScore ?? -1);
    if (sortBy === "opportunity")
      return (b.opportunityScore ?? b.score) - (a.opportunityScore ?? a.score);
    if (sortBy === "confidence")
      return (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0);
    if (sortBy === "date") return b.discoveredAt.localeCompare(a.discoveredAt);
    return a.name.localeCompare(b.name);
  });
}

type FitLookup = (company: Company) => Record<AkamaiProduct, ProductFitStatus>;

export function matchesCompanyFilters(
  c: Company,
  filters: CompanyFilters,
  fitOf: FitLookup = productFitStatuses,
): boolean {
  const q = filters.query.trim().toLowerCase();
  if (
    q &&
    !c.name.toLowerCase().includes(q) &&
    !c.domain.toLowerCase().includes(q) &&
    !c.vertical.toLowerCase().includes(q)
  )
    return false;
  if (filters.vertical !== "Todas" && c.vertical !== filters.vertical)
    return false;
  if (filters.subsegment !== "Todas" && c.subsegment !== filters.subsegment)
    return false;
  if (filters.solution !== "Todas" && c.solution !== filters.solution)
    return false;
  if (filters.status !== "Todos" && c.status !== filters.status) return false;
  if (filters.state !== "Todos" && c.state !== filters.state) return false;
  if (filters.qualification === "READY" && !isCompanyEligible(c)) return false;
  if (filters.qualification === "REVIEW" && isCompanyEligible(c)) return false;
  // Dado ausente nunca vira zero aprovado: ICP ausente reprova qualquer mínimo.
  if (filters.minIcp > 0 && (c.purchaseFitScore ?? -1) < filters.minIcp)
    return false;
  if (
    filters.minOpportunity > 0 &&
    (c.opportunityScore ?? c.score) < filters.minOpportunity
  )
    return false;
  if (
    filters.minConfidence > 0 &&
    (c.confidenceScore ?? 0) < filters.minConfidence
  )
    return false;
  // Fit por último: é o cálculo mais caro.
  if (
    filters.productFit &&
    !matchesProductFitFilter(
      fitOf(c)[filters.productFit.product],
      filters.productFit,
    )
  )
    return false;
  return true;
}

export function filterCompanies<T extends Company>(
  companies: readonly T[],
  filters: CompanyFilters,
  fitOf?: FitLookup,
): T[] {
  return companies.filter((c) => matchesCompanyFilters(c, filters, fitOf));
}

/**
 * Empresas a exportar: os mesmos filtros e a mesma ordenação (`sort`) da tela. Com `ids` (até 100), os
 * filtros recebidos também se aplicam à seleção, como nas rotas anteriores
 * (a tela envia só `ids` quando há seleção).
 */
export function companiesForExport<T extends Company>(
  companies: readonly T[],
  params: URLSearchParams,
  fitOf?: FitLookup,
): T[] {
  const selectedIds = new Set(
    params.get("ids")?.split(",").filter(Boolean).slice(0, 100) ?? [],
  );
  const scope = selectedIds.size
    ? companies.filter((company) => selectedIds.has(company.id))
    : companies;
  return sortCompanies(
    filterCompanies(scope, parseCompanyFilters(params), fitOf),
    parseCompanySort(params.get("sort")),
  );
}
