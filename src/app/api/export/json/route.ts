import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import { buildCompaniesJson, jsonExportFilename } from "@/lib/company-export";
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
  return NextResponse.json(
    buildCompaniesJson({
      allCompanies,
      personas,
      history,
      params: url.searchParams,
      mode: demoMode ? "demo" : "real",
    }),
    {
      headers: {
        "content-disposition": `attachment; filename="${jsonExportFilename}"`,
        "cache-control": "no-store",
      },
    },
  );
}
