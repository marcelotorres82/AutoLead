import "server-only";

import { start } from "workflow/api";
import {
  createResearchRun,
  getResearchRun,
  markResearchRunStartFailed,
  updateResearchRunMetadata,
} from "@/lib/research-run-repository";
import { researchWorkflow } from "@/workflows/research";

/** Outro pedido registrou a pesquisa há pouco e ainda não confirmou o início. */
export class ResearchStartPendingError extends Error {
  constructor() {
    super("A pesquisa ainda está sendo iniciada. Tente de novo em 1 minuto.");
    this.name = "ResearchStartPendingError";
  }
}

export async function enqueueResearch(
  date: string,
  kind: string,
  criteria?: string,
  forceRefresh = false,
) {
  const created = await createResearchRun(date, kind, criteria);
  if (!created.created) {
    // Responder "iniciada" aqui encerraria os reenvios do Telegram sem que
    // nada rodasse, se a função que a registrou morreu antes do start().
    if (created.awaitingStart) throw new ResearchStartPendingError();
    return created.run;
  }
  const runId = created.run.id;
  let workflow: { runId: string };
  try {
    workflow = await start(researchWorkflow, [
      runId,
      date,
      kind,
      criteria,
      forceRefresh,
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Marca que nada rodou: um novo pedido com a mesma chave (reenvio do
    // Telegram, cron diário) reinicia esta execução em vez de só devolvê-la.
    if (await markResearchRunStartFailed(runId, message)) throw error;
    // Já saiu da fila: o workflow foi aceito e está rodando, apesar do erro.
    return (await getResearchRun(runId)) ?? created.run;
  }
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
