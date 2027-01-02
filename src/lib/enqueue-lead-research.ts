import "server-only";

import { start } from "workflow/api";
import { getLeadResearchContexts } from "@/lib/lead-repository";
import {
  confirmRunStarted,
  findActiveLeadResearchRun,
  getResearchRun,
  markResearchRunStartFailed,
} from "@/lib/research-run-repository";
import { insertRunWithinQuota, leadRunPrefix } from "@/lib/search-quota";
import { leadResearchWorkflow } from "@/workflows/leads";

export async function enqueueLeadResearch(companyId: string, date: string) {
  const active = await findActiveLeadResearchRun(companyId);
  if (active) return active;
  const [context] = await getLeadResearchContexts([companyId]);
  if (!context) throw new Error("Empresa não encontrada");
  if (!context.approved)
    throw new Error("A empresa precisa estar aprovada para pesquisar leads");
  const prefix = leadRunPrefix(companyId);
  const runId = await insertRunWithinQuota({
    date,
    kind: `${prefix}${crypto.randomUUID()}`,
    metadata: {
      criteria: `Decisores em ${context.companyName}`,
      researchType: "leads",
      companyId,
      companyName: context.companyName,
      stage: "queued",
      progress: 5,
    },
    exclusivePrefix: prefix,
  });
  // `null`: um pedido simultâneo registrou a pesquisa desta empresa primeiro.
  const run = runId
    ? await getResearchRun(runId)
    : await findActiveLeadResearchRun(companyId);
  if (!run) throw new Error("Falha ao registrar a pesquisa de leads");
  if (!runId) return run;
  let workflow: { runId: string };
  try {
    workflow = await start(leadResearchWorkflow, [runId, companyId]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (await markResearchRunStartFailed(runId, message)) throw error;
    // Já saiu da fila: o workflow foi aceito e está rodando, apesar do erro.
    return (await getResearchRun(runId)) ?? run;
  }
  return (await confirmRunStarted(runId, workflow.runId)) ?? run;
}
