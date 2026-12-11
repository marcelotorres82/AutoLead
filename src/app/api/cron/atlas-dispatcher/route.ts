import { NextResponse } from "next/server";
import { AgentPreflightError, runAgentTask } from "@/lib/agents/orchestrator";
import {
  agentNames,
  getSaoPauloParts,
  selectAgentsDueForWindow,
  type AgentName,
} from "@/lib/agents/registry";
import { env } from "@/lib/env";
import { cronAuthorized } from "@/lib/research";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"), env.CRON_SECRET)) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const url = new URL(request.url);
  const dryRun = url.searchParams.get("dryRun") === "true";
  const requestedAgent = url.searchParams.get("agent")?.toUpperCase();
  const now = new Date();
  const sp = getSaoPauloParts(now);

  let targets: AgentName[];
  if (requestedAgent) {
    if (!agentNames.includes(requestedAgent as AgentName)) {
      return NextResponse.json(
        { error: `Agente inválido: ${requestedAgent}` },
        { status: 400 },
      );
    }
    targets = [requestedAgent as AgentName];
  } else {
    targets = selectAgentsDueForWindow(now);
  }

  const results: Array<{
    agent: AgentName;
    status: string;
    detail?: unknown;
    error?: string;
  }> = [];

  for (const agent of targets) {
    try {
      const res = await runAgentTask({
        agentName: agent,
        dryRun,
        trigger: "cron-dispatcher",
        idempotencyKey: `cron:${agent}:${sp.dateStr}:h${sp.hour}${dryRun ? ":dry" : ""}`,
      });
      results.push({ agent, status: res.status, detail: res });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status =
        error instanceof AgentPreflightError ? "skipped" : "failed";
      console.error(
        JSON.stringify({
          level: "error",
          message: "atlas_dispatch_" + status,
          agent,
          error: message,
        }),
      );
      results.push({ agent, status, error: message });
    }
  }

  // A failed run must surface as an error in Vercel's cron logs instead of a silent 200.
  const failed = results.some((result) => result.status === "failed");
  return NextResponse.json(
    {
      dispatchedAt: now.toISOString(),
      saoPauloWindow: `${sp.dateStr} ${String(sp.hour).padStart(2, "0")}:00 BRT`,
      dryRun,
      results,
    },
    { status: failed ? 500 : 200 },
  );
}
