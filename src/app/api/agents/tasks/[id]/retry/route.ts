import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { retryAgentTask } from "@/lib/agents/orchestrator";
import { requestOriginValid } from "@/lib/security";

export const runtime = "nodejs";
export const maxDuration = 60;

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

  const { id } = await context.params;
  try {
    const result = await retryAgentTask(id, session.email);
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Falha ao reexecutar tarefa",
      },
      { status: 409 },
    );
  }
}
