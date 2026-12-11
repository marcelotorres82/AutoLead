import { auditStoredCompany } from "@/lib/discovery-source-filter";
import { generateCsv } from "@/lib/csv";

export const suspectReasonLabels: Record<string, string> = {
  non_company_domain: "Site que não é de empresa (fórum, rede social, Q&A)",
  foreign_domain: "Domínio estrangeiro",
  service_subdomain: "Página de serviço (agendamento, login, suporte)",
  forum_or_question_path: "Endereço de fórum ou pergunta",
  question_title: "Nome parece uma pergunta",
  invalid_url: "Endereço inválido",
  sem_dominio: "Sem domínio",
  nome_nao_confirmado_pelo_dominio: "Nome não confirmado pelo domínio",
};

export function suspectReasonLabel(reason: string) {
  return suspectReasonLabels[reason] ?? reason;
}

export type SuspectCompanyInput = {
  id: string;
  name: string;
  domain: string | null;
  description?: string | null;
  classificationSourceUrl?: string | null;
  status?: string | null;
  purchaseFitScore?: number | null;
};

export type SuspectCompany = {
  id: string;
  name: string;
  domain: string;
  status: string;
  purchaseFitScore: number | null;
  reasons: string[];
};

export type SuspectReport = {
  generatedAt: string;
  totalCompanies: number;
  suspectCount: number;
  byReason: Array<{ reason: string; label: string; count: number }>;
  suspects: SuspectCompany[];
};

/** Só lê: monta a lista de empresas suspeitas, sem alterar nada. */
export function buildSuspectReport(
  companies: SuspectCompanyInput[],
  now = new Date(),
): SuspectReport {
  const suspects: SuspectCompany[] = [];
  for (const company of companies) {
    const audit = auditStoredCompany({
      name: company.name,
      domain: company.domain,
      description: company.description,
      sourceUrl: company.classificationSourceUrl,
    });
    if (!audit.suspect) continue;
    suspects.push({
      id: company.id,
      name: company.name,
      domain: company.domain ?? "",
      status: company.status ?? "",
      purchaseFitScore: company.purchaseFitScore ?? null,
      reasons: audit.reasons,
    });
  }
  const counts = new Map<string, number>();
  for (const suspect of suspects)
    for (const reason of suspect.reasons)
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
  const byReason = [...counts]
    .map(([reason, count]) => ({
      reason,
      label: suspectReasonLabel(reason),
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  suspects.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return {
    generatedAt: now.toISOString(),
    totalCompanies: companies.length,
    suspectCount: suspects.length,
    byReason,
    suspects,
  };
}

export function suspectReportToCsv(report: SuspectReport) {
  return generateCsv(
    report.suspects.map((suspect) => ({
      id: suspect.id,
      nome: suspect.name,
      dominio: suspect.domain,
      status: suspect.status,
      icp_purchase_fit: suspect.purchaseFitScore ?? "",
      motivos: suspect.reasons.map(suspectReasonLabel).join(" | "),
    })),
  );
}
