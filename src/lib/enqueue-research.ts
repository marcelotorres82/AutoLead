import "server-only";

import { start } from "workflow/api";
import {
  createResearchRun,
  getResearchRun,
  markResearchRunFailed,
  updateResearchRunMetadata,
} from "@/lib/research-run-repository";
import { researchWorkflow } from "@/workflows/research";

export async function enqueueResearch(
  date: string,
  kind: string,
  criteria?: string,
  forceRefresh = false,
) {
  const created = await createResearchRun(date, kind, criteria);
  if (!created.created) return created.run;
  const runId = created.run.id;
  const workflow = await start(researchWorkflow, [
    runId,
    date,
    kind,
    criteria,
    forceRefresh,
  ]).catch(async (error) => {
    const message = error instanceof Error ? error.message : String(error);
    // Marca que nada rodou: um novo pedido com a mesma chave (reenvio do
    // Telegram, cron diário) reinicia esta execução em vez de só devolvê-la.
    await markResearchRunFailed(runId, message, { startFailed: true });
    throw error;
  });
  try {
    await updateResearchRunMetadata(runId, { workflowRunId: workflow.runId });
    return (await getResearchRun(runId)) ?? created.run;
  } catch (error) {
    // O workflow já está rodando: falhar aqui marcaria como falha, ou
    // repetiria, uma pesquisa em andamento.
    console.error(
      JSON.stringify({
        level: "error",
        message: "research_workflow_id_not_saved",
        runId,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
    return created.run;
  }
}
