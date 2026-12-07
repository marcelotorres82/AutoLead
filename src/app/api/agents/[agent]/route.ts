import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { setAgentPaused } from "@/lib/agents/orchestrator";
import { agentNames, type AgentName } from "@/lib/agents/registry";
import { requestOriginValid } from "@/lib/security";

export const runtime = "nodejs";

const patchSchema = z.object({
  paused: z.boolean(),
});

export async function PATCH(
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
  const upper = agent.toUpperCase();
  if (upper !== "ALL" && !agentNames.includes(upper as AgentName)) {
    return NextResponse.json(
      { error: `Agente desconhecido: ${agent}` },
      { status: 400 },
    );
  }

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Payload inválido" }, { status: 400 });
  }

  try {
    const result = await setAgentPaused(
      upper as AgentName | "ALL",
      parsed.data.paused,
      session.email,
    );
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Falha ao atualizar estado do agente",
      },
      { status: 503 },
    );
  }
}
