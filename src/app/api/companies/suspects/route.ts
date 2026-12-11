import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import {
  buildSuspectReport,
  suspectReportToCsv,
} from "@/lib/suspect-companies";

export const dynamic = "force-dynamic";

/** Só leitura: lista empresas salvas que parecem não ser empresas. */
export async function GET(request: Request) {
  if (!(await getSession()))
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const companies = demoMode ? demoCompanies : await listCompanies();
  const report = buildSuspectReport(companies);
  const format = new URL(request.url).searchParams.get("format");
  if (format === "csv")
    return new NextResponse(suspectReportToCsv(report), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="leads-suspeitos-${report.generatedAt.slice(0, 10)}.csv"`,
        "cache-control": "no-store",
      },
    });
  return NextResponse.json(report, {
    headers: { "cache-control": "no-store" },
  });
}
