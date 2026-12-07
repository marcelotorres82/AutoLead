import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { recordAuditLog } from "@/lib/audit-log";
import {
  listCompanyFeedback,
  recordCompanyFeedback,
} from "@/lib/analytics-repository";
import { demoMode } from "@/lib/env";
import { requestOriginValid } from "@/lib/security";

export const runtime = "nodejs";

const feedbackSchema = z.object({
  rating: z.enum(["GOOD_FIT", "FALSE_POSITIVE", "REJECT", "APPROVE"]),
  reason: z.string().max(500).optional(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const { id } = await context.params;
  if (demoMode) {
    return NextResponse.json({ feedback: [], mode: "demo" });
  }
  const feedback = await listCompanyFeedback(id);
  return NextResponse.json({ feedback, mode: "real" });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!requestOriginValid(request)) {
    return NextResponse.json({ error: "Origem inválida" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const parsed = feedbackSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json({ error: "Feedback inválido" }, { status: 400 });
  }
  const { id } = await context.params;
  if (demoMode) {
    return NextResponse.json({
      mode: "demo",
      feedback: {
        id: crypto.randomUUID(),
        companyId: id,
        ...parsed.data,
        source: "WEB",
        actor: session.email,
        createdAt: new Date().toISOString(),
      },
    });
  }
  try {
    const saved = await recordCompanyFeedback({
      companyId: id,
      rating: parsed.data.rating,
      reason: parsed.data.reason,
      source: "WEB",
      actor: session.email,
    });
    await recordAuditLog({
      actorEmail: session.email,
      action: "COMPANY_FEEDBACK_RECORDED",
      entity: "companies",
      entityId: id,
      metadata: parsed.data,
    });
    return NextResponse.json({ feedback: saved }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Falha ao registrar feedback",
      },
      { status: 503 },
    );
  }
}
