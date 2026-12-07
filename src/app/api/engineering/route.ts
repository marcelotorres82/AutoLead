import { desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/db";
import { engineeringBacklog } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit-log";
import { getSession } from "@/lib/auth";
import { requestOriginValid } from "@/lib/security";

export const runtime = "nodejs";

const createBacklogSchema = z.object({
  title: z.string().min(4).max(200),
  category: z
    .enum(["reliability", "scoring", "security", "ui", "cost", "testing"])
    .default("reliability"),
  severity: z.enum(["low", "medium", "high"]).default("medium"),
  prUrl: z.string().url().optional().or(z.literal("")),
  notes: z.string().max(1000).optional(),
});

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const runnerConnected = Boolean(process.env.ATLAS_CODE_RUNNER_URL);

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        runnerConnected,
        runnerNotice: runnerConnected
          ? "Runner de engenharia conectado em modo isolado (PR obrigatório, sem auto-merge)."
          : "Nenhum runner headless de código está conectado neste ambiente. Revisões geram backlog/relatórios; PRs devem ser revisados manualmente via IDE/GitHub.",
        items: [],
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  const rows = await getDb()
    .select()
    .from(engineeringBacklog)
    .orderBy(desc(engineeringBacklog.createdAt))
    .limit(50);

  return NextResponse.json(
    {
      configured: true,
      runnerConnected,
      runnerNotice: runnerConnected
        ? "Runner de engenharia conectado em modo isolado (PR obrigatório, sem auto-merge)."
        : "Nenhum runner headless de código está conectado neste ambiente. Revisões geram backlog/relatórios; PRs devem ser revisados manualmente via IDE/GitHub.",
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category,
        severity: row.severity,
        status: row.status,
        sourceError: row.sourceError ?? undefined,
        prUrl: row.prUrl ?? undefined,
        ciStatus: row.ciStatus ?? undefined,
        notes: row.notes ?? undefined,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!requestOriginValid(request)) {
    return NextResponse.json({ error: "Origem inválida" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Banco de dados não configurado" },
      { status: 503 },
    );
  }
  const parsed = createBacklogSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json({ error: "Item de backlog inválido" }, { status: 400 });
  }
  const [inserted] = await getDb()
    .insert(engineeringBacklog)
    .values({
      title: parsed.data.title,
      category: parsed.data.category,
      severity: parsed.data.severity,
      status: "OPEN",
      prUrl: parsed.data.prUrl || null,
      notes: parsed.data.notes ?? null,
    })
    .returning();

  await recordAuditLog({
    actorEmail: session.email,
    action: "ENGINEERING_BACKLOG_CREATED",
    entity: "engineering_backlog",
    entityId: inserted.id,
    metadata: { title: inserted.title, category: inserted.category },
  });

  return NextResponse.json({ item: inserted }, { status: 201 });
}
