import { generateCsv } from "@/lib/csv";
import type { Company } from "@/lib/domain";
import type { Persona } from "@/lib/operations-types";
import { productFitStatuses } from "@/lib/company-product-fit";
import { companiesForExport } from "@/lib/company-filters";
import type { ProductFitStatus } from "@/lib/product-fit";

/**
 * Montagem dos arquivos de exportação (CSV e JSON) sem dependência de
 * servidor. As rotas `/api/export/*` e o modo demonstração no navegador
 * usam as mesmas funções, para que o arquivo tenha o mesmo formato nos dois
 * casos. No modo demonstração, o navegador exporta o estado local (status
 * alterados, personas criadas), que o servidor não conhece.
 */

type FitStatuses = ReturnType<typeof productFitStatuses>;

const fitLabel: Record<ProductFitStatus, string> = {
  CONFIRMED: "Confirmado",
  PENDING_QUALIFICATION: "Pendente",
  INSUFFICIENT: "Insuficiente",
};

/** Fit calculado uma vez por empresa (filtro e colunas usam o mesmo valor). */
export function cachedFitLookup(): (company: Company) => FitStatuses {
  const cache = new Map<string, FitStatuses>();
  return (company) => {
    let fit = cache.get(company.id);
    if (!fit) {
      fit = productFitStatuses(company);
      cache.set(company.id, fit);
    }
    return fit;
  };
}

export function buildCompaniesCsv(
  allCompanies: readonly Company[],
  params: URLSearchParams,
): string {
  const fitOf = cachedFitLookup();
  const companyList = companiesForExport(allCompanies, params, fitOf);
  return generateCsv(
    companyList.map((c) => {
      const fit = fitOf(c);
      return {
        nome: c.name,
        dominio: c.domain,
        linkedin: c.linkedinUrl ?? "",
        vertical: c.vertical,
        subvertical: c.subsegment,
        estado: c.state,
        solucao: c.solution,
        icp_purchase_fit:
          c.purchaseFitScore !== null && c.purchaseFitScore !== undefined
            ? c.purchaseFitScore
            : "Pendente",
        evidencia_financeira:
          c.hasFinancialEvidence === true
            ? "Sim"
            : c.hasFinancialEvidence === false
              ? "Não"
              : "Pendente",
        score: c.score,
        opportunity: c.opportunityScore ?? c.score,
        confidence: c.confidenceScore ?? 0,
        exposicao_digital: c.digitalExposureScore ?? 0,
        waap: c.waapScore,
        api_security: c.apiScore,
        guardicore: c.guardicoreScore,
        fit_waap: fitLabel[fit.WAAP],
        fit_api_security: fitLabel[fit["API Security"]],
        fit_guardicore: fitLabel[fit.Guardicore],
        fit_workforce_protector: fitLabel[fit["Workforce Protector"]],
        qualificacao: c.qualificationStatus ?? "NEEDS_RESEARCH",
        evidencias: (c.evidenceDetails ?? []).length,
        fontes: c.sources.map((source) => source.url).join(" | "),
        why_now: c.recommendation,
        status: c.status,
        observacao: c.notes ?? "",
      };
    }),
  );
}

export function buildCompaniesJson<H>({
  allCompanies,
  personas,
  history,
  params,
  mode,
  now = new Date(),
}: {
  allCompanies: readonly Company[];
  personas: readonly Persona[];
  history: readonly H[];
  params: URLSearchParams;
  mode: "demo" | "real";
  now?: Date;
}) {
  const companyList = companiesForExport(allCompanies, params);
  const exportedIds = new Set(companyList.map((company) => company.id));
  return {
    schemaVersion: "2.0",
    exportedAt: now.toISOString(),
    filters: { mode },
    companies: companyList,
    // Cada evidência leva o `companyId`: na lista achatada, é o único
    // vínculo com a empresa a que pertence.
    evidence: companyList.flatMap((c) =>
      c.evidenceDetails
        ? c.evidenceDetails.map((evidence) => ({
            ...evidence,
            companyId: c.id,
          }))
        : c.sources.map((source) => ({
            id: source.id,
            companyId: c.id,
            type: "other",
            statementKind: "FACT" as const,
            claim: source.summary,
            sourceUrl: source.url,
            sourceTitle: source.title,
            publisher: source.domain,
            publishedAt: source.publishedAt,
            collectedAt: source.accessedAt,
            confidence: 0,
            sourceQuality: 0,
            freshnessScore: 0,
            verified: false,
            relevantSolutions: [],
          })),
    ),
    technicalSignals: companyList.flatMap((c) =>
      (c.technicalSignals ?? []).map((signal) => ({
        companyId: c.id,
        ...signal,
      })),
    ),
    // Só personas das empresas exportadas (seleção e filtros aplicados).
    personas: personas.filter((persona) => exportedIds.has(persona.companyId)),
    history: [...history],
  };
}

export function csvExportFilename(now = new Date()): string {
  return `prospect-radar-${now.toISOString().slice(0, 10)}.csv`;
}

export const jsonExportFilename = "prospect-radar.json";
