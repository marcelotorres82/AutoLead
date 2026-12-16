import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { generateCsv } from "@/lib/csv";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import {
  matchesProductFitFilter,
  parseProductFitFilter,
  productFitStatuses,
} from "@/lib/company-product-fit";
import type { ProductFitStatus } from "@/lib/product-fit";

const fitLabel: Record<ProductFitStatus, string> = {
  CONFIRMED: "Confirmado",
  PENDING_QUALIFICATION: "Pendente",
  INSUFFICIENT: "Insuficiente",
};

function fitColumns(fit: ReturnType<typeof productFitStatuses>) {
  return {
    fit_waap: fitLabel[fit.WAAP],
    fit_api_security: fitLabel[fit["API Security"]],
    fit_guardicore: fitLabel[fit.Guardicore],
    fit_workforce_protector: fitLabel[fit["Workforce Protector"]],
  };
}

export async function GET(request: Request) {
  if (!(await getSession()))
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const allCompanies = demoMode ? demoCompanies : await listCompanies();
  const url = new URL(request.url);
  const selectedIds = new Set(
    url.searchParams.get("ids")?.split(",").filter(Boolean).slice(0, 100) ?? [],
  );
  const q = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
  const vertical = url.searchParams.get("vertical")?.trim() ?? "";
  const subsegment = url.searchParams.get("subsegment")?.trim() ?? "";
  const solution = url.searchParams.get("solution")?.trim() ?? "";
  const status = url.searchParams.get("status")?.trim() ?? "";
  const state = url.searchParams.get("state")?.trim() ?? "";
  const minIcp = Number(url.searchParams.get("minIcp") ?? "0") || 0;
  const minOpportunity =
    Number(url.searchParams.get("minOpportunity") ?? "0") || 0;
  const minConfidence =
    Number(url.searchParams.get("minConfidence") ?? "0") || 0;
  const productFit = parseProductFitFilter(url.searchParams.get("productFit"));

  let companyList = selectedIds.size
    ? allCompanies.filter((company) => selectedIds.has(company.id))
    : allCompanies;

  companyList = companyList.filter((c) => {
    if (
      q &&
      !c.name.toLowerCase().includes(q) &&
      !c.domain.toLowerCase().includes(q)
    )
      return false;
    if (vertical && vertical !== "Todas" && c.vertical !== vertical)
      return false;
    if (subsegment && subsegment !== "Todas" && c.subsegment !== subsegment)
      return false;
    if (solution && solution !== "Todas" && c.solution !== solution)
      return false;
    if (status && status !== "Todos" && c.status !== status) return false;
    if (state && state !== "Todos" && c.state !== state) return false;
    if (minIcp > 0 && (c.purchaseFitScore ?? -1) < minIcp) return false;
    if (minOpportunity > 0 && (c.opportunityScore ?? c.score) < minOpportunity)
      return false;
    if (minConfidence > 0 && (c.confidenceScore ?? 0) < minConfidence)
      return false;
    return true;
  });

  // Fit calculado uma vez por empresa (filtro e colunas usam o mesmo valor).
  const fitById = new Map(
    companyList.map((c) => [c.id, productFitStatuses(c)] as const),
  );
  if (productFit) {
    companyList = companyList.filter((c) =>
      matchesProductFitFilter(
        fitById.get(c.id)![productFit.product],
        productFit,
      ),
    );
  }

  const csv = generateCsv(
    companyList.map((c) => ({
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
      ...fitColumns(fitById.get(c.id)!),
      qualificacao: c.qualificationStatus ?? "NEEDS_RESEARCH",
      evidencias: (c.evidenceDetails ?? []).length,
      fontes: c.sources.map((source) => source.url).join(" | "),
      why_now: c.recommendation,
      status: c.status,
      observacao: c.notes ?? "",
    })),
  );
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="prospect-radar-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
