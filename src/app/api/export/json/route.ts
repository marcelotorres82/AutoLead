import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import {
  matchesProductFitFilter,
  parseProductFitFilter,
  productFitForCompany,
} from "@/lib/company-product-fit";
import { listPersonas } from "@/lib/operations-repository";
import { listResearchRuns } from "@/lib/research-run-repository";
export async function GET(request: Request) {
  if (!(await getSession()))
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const [allCompanies, personas, history] = demoMode
    ? [demoCompanies, [], []]
    : await Promise.all([
        listCompanies(),
        listPersonas(),
        listResearchRuns(500),
      ]);
  const url = new URL(request.url);
  const selectedIds = new Set(
    url.searchParams.get("ids")?.split(",").filter(Boolean).slice(0, 100) ?? [],
  );
  const q = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
  const vertical = url.searchParams.get("vertical")?.trim() ?? "";
  const solution = url.searchParams.get("solution")?.trim() ?? "";
  const status = url.searchParams.get("status")?.trim() ?? "";
  const minIcp = Number(url.searchParams.get("minIcp") ?? "0") || 0;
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
    if (solution && solution !== "Todas" && c.solution !== solution)
      return false;
    if (status && status !== "Todos" && c.status !== status) return false;
    if (minIcp > 0 && (c.purchaseFitScore ?? -1) < minIcp) return false;
    if (
      productFit &&
      !matchesProductFitFilter(
        productFitForCompany(c).products[productFit.product].status,
        productFit,
      )
    )
      return false;
    return true;
  });
  const exportedIds = new Set(companyList.map((company) => company.id));
  return NextResponse.json(
    {
      schemaVersion: "2.0",
      exportedAt: new Date().toISOString(),
      filters: { mode: demoMode ? "demo" : "real" },
      companies: companyList,
      evidence: companyList.flatMap(
        (c) =>
          c.evidenceDetails ??
          c.sources.map((source) => ({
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
      personas: personas.filter((persona) =>
        exportedIds.has(persona.companyId),
      ),
      history,
    },
    {
      headers: {
        "content-disposition": `attachment; filename="prospect-radar.json"`,
        "cache-control": "no-store",
      },
    },
  );
}
