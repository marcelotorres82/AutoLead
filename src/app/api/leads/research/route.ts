import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { enqueueLeadResearch } from "@/lib/enqueue-lead-research";
import { getLeadResearchContexts } from "@/lib/lead-repository";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { SearchQuotaExceededError } from "@/lib/search-quota";
import { requestOriginValid } from "@/lib/security";

export const runtime = "nodejs";
export const maxDuration = 60;

const requestSchema = z.object({
  companyIds: z.array(z.string().uuid()).min(1).max(5),
});

export async function POST(request: Request) {
  const session = await getSession();
  if (!session)
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  if (!requestOriginValid(request))
    return NextResponse.json({ error: "Origem inválida" }, { status: 403 });
  const ip = getClientIp(request);
  const rate = checkRateLimit(
    `leads-research:${session.email}:${ip}`,
    10,
    15 * 60_000,
  );
  if (!rate.allowed)
    return NextResponse.json(
      {
        error: "Limite de pesquisas de leads atingido. Aguarde alguns minutos.",
      },
      { status: 429 },
    );
  const parsed = requestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "Selecione entre 1 e 5 empresas válidas" },
      { status: 400 },
    );
  const companyIds = Array.from(new Set(parsed.data.companyIds));
  const contexts = await getLeadResearchContexts(companyIds);
  if (contexts.length !== companyIds.length)
    return NextResponse.json(
      { error: "Uma ou mais empresas não foram encontradas" },
      { status: 404 },
    );
  if (contexts.some((context) => !context.approved))
    return NextResponse.json(
      { error: "Aprove todas as empresas antes de pesquisar leads" },
      { status: 409 },
    );
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const settled = await Promise.allSettled(
    companyIds.map((companyId) => enqueueLeadResearch(companyId, date)),
  );
  const runs = settled.flatMap((item) =>
    item.status === "fulfilled" ? [item.value] : [],
  );
  settled.forEach((item, index) => {
    if (item.status === "rejected")
      console.error(
        JSON.stringify({
          level: "error",
          message: "lead_research_enqueue_failed",
          companyId: companyIds[index],
          error:
            item.reason instanceof Error
              ? item.reason.message
              : String(item.reason),
        }),
      );
  });
  // A quota pode acabar no meio da lista: o que já começou é devolvido.
  if (runs.length) return NextResponse.json({ runs }, { status: 202 });
  const error: unknown = settled.find(
    (item) => item.status === "rejected",
  )?.reason;
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Falha ao iniciar pesquisa de leads",
    },
    { status: error instanceof SearchQuotaExceededError ? 429 : 502 },
  );
}
