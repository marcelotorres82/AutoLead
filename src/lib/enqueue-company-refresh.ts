import "server-only";

import { eq } from "drizzle-orm";
import { start } from "workflow/api";
import { getDb } from "@/db";
import { companies } from "@/db/schema";
import { dateInSaoPaulo } from "@/lib/domain";
import {
  confirmRunStarted,
  markResearchRunStartFailed,
} from "@/lib/research-run-repository";
import {
  COMPANY_REFRESH_RUN_PREFIX,
  insertRunWithinQuota,
} from "@/lib/search-quota";
import { companyRefreshWorkflow } from "@/workflows/company-refresh";

export async function enqueueCompanyRefresh(companyId: string) {
  const db = getDb();
  const [company] = await db
    .select({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
    })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  if (!company) throw new Error("Empresa não encontrada");
  if (!company.domain) throw new Error("Empresa sem domínio oficial");
  const runId = await insertRunWithinQuota({
    date: dateInSaoPaulo(),
    kind: `${COMPANY_REFRESH_RUN_PREFIX}${companyId}-${crypto.randomUUID()}`,
    provider: "deterministic-web",
    metadata: {
      stage: "queued",
      progress: 5,
      researchType: "company-refresh",
      companyId,
      companyName: company.name,
    },
  });
  if (!runId) throw new Error("Falha ao registrar a atualização");
  let workflow: { runId: string };
  try {
    workflow = await start(companyRefreshWorkflow, [companyId, runId]);
  } catch (error) {
    // Sem isto a execução ficaria na fila, reservando quota à toa.
    const message = error instanceof Error ? error.message : String(error);
    if (await markResearchRunStartFailed(runId, message)) throw error;
    // Já saiu da fila: o workflow foi aceito e está rodando, apesar do erro.
    return { runId, workflowRunId: undefined };
  }
  await confirmRunStarted(runId, workflow.runId);
  return { runId, workflowRunId: workflow.runId };
}
