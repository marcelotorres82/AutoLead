import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { listCompanies } from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { demoMode } from "@/lib/env";
import { buildCompaniesCsv, csvExportFilename } from "@/lib/company-export";

export async function GET(request: Request) {
  if (!(await getSession()))
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const allCompanies = demoMode ? demoCompanies : await listCompanies();
  const url = new URL(request.url);
  const csv = buildCompaniesCsv(allCompanies, url.searchParams);
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${csvExportFilename()}"`,
      "cache-control": "no-store",
    },
  });
}
