import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import {
  listAgentStatuses,
  updateGlobalQuotas,
} from "@/lib/agents/orchestrator";
import { requestOriginValid } from "@/lib/security";

export const runtime = "nodejs";

const quotaUpdateSchema = z.object({
  dailySearchQuota: z.number().int().min(1).max(200),
  dailyAiQuota: z.number().int().min(1).max(100),
  monthlyBudgetUsd: z.number().min(1).max(1000),
});

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const data = await listAgentStatuses();
  return NextResponse.json(data, {
    headers: { "cache-control": "no-store" },
  });
}

export async function PUT(request: Request) {
  if (!requestOriginValid(request)) {
    return NextResponse.json({ error: "Origem inválida" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const parsed = quotaUpdateSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Parâmetros de quota inválidos" },
      { status: 400 },
    );
  }
  try {
    await updateGlobalQuotas(parsed.data, session.email);
    const data = await listAgentStatuses();
    return NextResponse.json({ ok: true, usage: data.usage });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Falha ao atualizar quotas",
      },
      { status: 503 },
    );
  }
}
