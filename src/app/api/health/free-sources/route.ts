import { NextResponse } from "next/server";
import { PublicWebSearchProvider } from "@/lib/providers/public-search";
import { fetchBrazilCyberHeadlines } from "@/lib/providers/gdelt";
import { fetchPncpRfps } from "@/lib/intelligence-events";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

// Fixed read-only probes; no database, credentials, user data or arbitrary URL input.
// Preview is protected by Vercel Authentication; production always returns 404.
export async function GET() {
  if (process.env.VERCEL_ENV !== "preview" || !process.env.ATLAS_PREVIEW_DATABASE_URL) {
    return new NextResponse(null, { status: 404 });
  }
  const [web, cyber, pncp] = await Promise.allSettled([
    new PublicWebSearchProvider().search("empresas brasileiras plataforma digital ecommerce", 5),
    fetchBrazilCyberHeadlines(),
    fetchPncpRfps({ maxPages: 1, daysBack: 7 }),
  ]);
  const describe = (result: PromiseSettledResult<unknown[]>) =>
    result.status === "fulfilled" ? { ok: true, count: result.value.length } : { ok: false, count: 0 };
  return NextResponse.json({
    preview: true,
    web: describe(web),
    cyber: describe(cyber),
    pncp: pncp.status === "fulfilled" ? {
      ok: pncp.value.successfulPages > 0, count: pncp.value.events.length,
      pages: pncp.value.successfulPages,
    } : { ok: false, count: 0, pages: 0 },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
