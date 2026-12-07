import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { runAgentTask } from "@/lib/agents/orchestrator";
import { agentNames, type AgentName } from "@/lib/agents/registry";
import { requestOriginValid } from "@/lib/security";

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z
  .object({
    dryRun: z.boolean().optional(),
  })
  .optional();

export async function POST(
  request: Request,
  context: { params: Promise<{ agent: string }> },
) {
  if (!requestOriginValid(request)) {
    return NextResponse.json({ error: "Origem inválida" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const { agent } = await context.params;
  const upper = agent.toUpperCase() as AgentName;
  if (!agentNames.includes(upper)) {
    return NextResponse.json(
      { error: `Agente desconhecido: ${agent}` },
      { status: 400 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  const dryRun = parsed.success ? Boolean(parsed.data?.dryRun) : false;

  try {
    const result = await runAgentTask({
      agentName: upper,
      dryRun,
      actorEmail: session.email,
      trigger: "manual-ui",
    });
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Falha ao executar agente",
      },
      { status: 409 },
    );
  }
}
