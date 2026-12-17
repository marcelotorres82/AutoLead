import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { generateCsv } from "@/lib/csv";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import { productFitStatuses } from "@/lib/company-product-fit";
import { companiesForExport } from "@/lib/company-filters";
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
  // Fit calculado uma vez por empresa (filtro e colunas usam o mesmo valor).
  const fitCache = new Map<string, ReturnType<typeof productFitStatuses>>();
  const fitOf = (c: (typeof allCompanies)[number]) => {
    let fit = fitCache.get(c.id);
    if (!fit) {
      fit = productFitStatuses(c);
      fitCache.set(c.id, fit);
    }
    return fit;
  };
  const companyList = companiesForExport(allCompanies, url.searchParams, fitOf);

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
      ...fitColumns(fitOf(c)),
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
