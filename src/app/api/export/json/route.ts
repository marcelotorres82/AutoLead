import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import { companiesForExport } from "@/lib/company-filters";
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
  const companyList = companiesForExport(allCompanies, url.searchParams);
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
