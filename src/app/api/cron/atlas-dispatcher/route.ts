import { NextResponse } from "next/server";
import { runAgentTask } from "@/lib/agents/orchestrator";
import {
  agentNames,
  getSaoPauloParts,
  isPausedForWeekend,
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
    if (isPausedForWeekend(agent, now)) {
      results.push({
        agent,
        status: "skipped_weekend",
        detail: "Pesquisa de leads pausada no fim de semana; monitoramento de incidentes segue ativo.",
      });
      continue;
    }
    try {
      const res = await runAgentTask({
        agentName: agent,
        dryRun,
        trigger: "cron-dispatcher",
        idempotencyKey: `cron:${agent}:${sp.dateStr}:h${sp.hour}${dryRun ? ":dry" : ""}`,
      });
      results.push({ agent, status: res.status, detail: res });
    } catch (error) {
      results.push({
        agent,
        status: "skipped_or_failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return NextResponse.json({
    dispatchedAt: now.toISOString(),
    saoPauloWindow: `${sp.dateStr} ${String(sp.hour).padStart(2, "0")}:00 BRT`,
    dryRun,
    results,
  });
}
