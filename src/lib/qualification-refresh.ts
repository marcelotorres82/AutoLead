import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { companies, opportunityScores, verticals } from "@/db/schema";
import { env } from "@/lib/env";
import {
  buildEvidenceRecord,
  calculateEvidenceFirstScores,
  passesEvidenceGate,
  recommendedSolutionFromScores,
} from "@/lib/evidence-intelligence";
import {
  qualifyCompany,
  defaultPrecisionPolicy,
  type QualificationReport,
} from "@/lib/high-precision";
import { calculatePurchaseFitScore } from "@/lib/purchase-fit";
import { ExaSearchProvider } from "@/lib/providers/exa";
import { MultiSearchProvider } from "@/lib/providers/multi-search";
import { fallbackAiProvider, hasAiProvider } from "@/lib/providers/ai-chain";
import { sanitizeSearchResult } from "@/lib/external-content";
import { normalizeDomain } from "@/lib/domain";
import { recordRunSearches } from "@/lib/search-quota";
/** Refresh all business evidence, not just the public site's framework fingerprints. */
export async function refreshCompanyQualification(
  companyId: string,
  runId: string,
) {
  // Exa é opcional: sem chave, usa a busca pública gratuita.
  if (!hasAiProvider())
    throw new Error(
      "Integrações de pesquisa incompletas: configure GEMINI_API_KEY ou GROQ_API_KEY",
    );
  const db = getDb();
  const [company] = await db
    .select()
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);
  if (!company || company.deletedAt) throw new Error("Empresa não encontrada");
  const metadata = (company.analysisMetadata ?? {}) as Record<
    string,
    unknown
  > & { qualification?: QualificationReport };
  const policy = metadata.qualification?.policy ?? defaultPrecisionPolicy;
  const search = env.EXA_API_KEY
    ? new ExaSearchProvider()
    : new MultiSearchProvider();
  const name = JSON.stringify(company.name);
  const year = new Date().getFullYear();
  const queries = [
    `${name} site:${company.domain} funcionários integrantes employees headcount`,
    `${name} investimento cloud inteligência artificial transformação digital ${year}`,
    `${name} expansão contratação fusão novos contratos ${year}`,
    `${name} plano estratégia tecnologia IA ${policy.targetYear}`,
  ];
  await recordRunSearches(runId, queries.length);
  const batches = await Promise.allSettled(
    queries.map((q) => search.search(q, 10)),
  );
  const sources = [
    ...new Map(
      batches
        .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
        .map((s) => [s.url, sanitizeSearchResult(s)]),
    ).values(),
  ];
  if (!sources.length)
    throw new Error(
      "Nenhuma fonte retornada; qualificação anterior preservada",
    );
  const candidates = await fallbackAiProvider().analyzeBatch(
    sources,
    `${company.name}; porte acima de ${policy.minEmployeesExclusive} integrantes; projetos ${policy.targetYear}`,
  );
  const match = candidates.find(
    (candidate) =>
      normalizeDomain(candidate.domain) ===
      normalizeDomain(company.domain ?? ""),
  );
  const qualification = qualifyCompany({
    name: company.name,
    domain: company.domain ?? "",
    claims: match?.evidence ?? [],
    sources,
    policy,
  });
  const [verticalRow] = company.verticalId
    ? await db
        .select({ name: verticals.name })
        .from(verticals)
        .where(eq(verticals.id, company.verticalId))
        .limit(1)
    : [];
  const sourceByUrl = new Map(sources.map((s) => [s.url, s]));
  const evidenceRecords = (match?.evidence ?? [])
    .filter((item) => sourceByUrl.has(item.sourceUrl))
    .map((item) =>
      buildEvidenceRecord({
        claim: item.quote ?? item.content,
        kind: item.kind,
        result: sourceByUrl.get(item.sourceUrl)!,
        companyDomain: company.domain ?? undefined,
      }),
    );
  const evidenceScores = calculateEvidenceFirstScores(evidenceRecords, []);
  const recommendedSolution = recommendedSolutionFromScores(evidenceScores);
  const gate = passesEvidenceGate(
    evidenceScores,
    evidenceRecords,
    recommendedSolution,
  );
  const purchaseFit = calculatePurchaseFitScore({
    vertical: verticalRow?.name,
    recommendedSolution,
    evidence: evidenceRecords,
  });
  await db
    .update(companies)
    .set({
      analysisMetadata: { ...metadata, qualification },
      score: qualification.score,
      qualificationStatus:
        qualification.qualified && gate.passed && purchaseFit.eligible
          ? "READY"
          : "NEEDS_RESEARCH",
      updatedAt: new Date(),
    })
    .where(eq(companies.id, companyId));
  await db
    .insert(opportunityScores)
    .values({
      companyId,
      digitalExposureScore: evidenceScores.digitalExposureScore,
      waapScore: evidenceScores.waapScore,
      apiSecurityScore: evidenceScores.apiSecurityScore,
      guardicoreScore: evidenceScores.guardicoreScore,
      confidenceScore: evidenceScores.confidenceScore,
      opportunityScore: evidenceScores.opportunityScore,
      evidenceCount: evidenceScores.evidenceCount,
      independentSourceCount: evidenceScores.independentSourceCount,
      algorithmVersion: evidenceScores.algorithmVersion,
      purchaseFitScore: purchaseFit.score,
      purchaseFitVersion: purchaseFit.version,
      hasFinancialEvidence: purchaseFit.hasFinancialEvidence,
      purchaseFitBreakdown: purchaseFit,
      breakdown: { gate: gate.reasons, purchaseFitReasons: purchaseFit.reasons },
    })
    .onConflictDoUpdate({
      target: opportunityScores.companyId,
      set: {
        digitalExposureScore: evidenceScores.digitalExposureScore,
        waapScore: evidenceScores.waapScore,
        apiSecurityScore: evidenceScores.apiSecurityScore,
        guardicoreScore: evidenceScores.guardicoreScore,
        confidenceScore: evidenceScores.confidenceScore,
        opportunityScore: evidenceScores.opportunityScore,
        evidenceCount: evidenceScores.evidenceCount,
        independentSourceCount: evidenceScores.independentSourceCount,
        purchaseFitScore: purchaseFit.score,
        purchaseFitVersion: purchaseFit.version,
        hasFinancialEvidence: purchaseFit.hasFinancialEvidence,
        purchaseFitBreakdown: purchaseFit,
        breakdown: {
          gate: gate.reasons,
          purchaseFitReasons: purchaseFit.reasons,
        },
        updatedAt: new Date(),
      },
    });
  return { qualification, purchaseFit };
}
