import "server-only";
import { eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { getDb } from "@/db";
import {
  companies,
  companyEvidence,
  opportunityScores,
  sources as sourceTable,
  verticals,
} from "@/db/schema";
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
import {
  evidenceIdFor,
  quotedEvidenceForCompany,
  type QuotedEvidence,
} from "@/lib/refresh-evidence";

type RefreshSource = Parameters<typeof buildEvidenceRecord>[0]["result"];

/** Citações ainda não gravadas na ficha, prontas para inserir. */
async function newEvidenceRows(input: {
  companyId: string;
  companyDomain?: string;
  quoted: QuotedEvidence[];
  sourceByUrl: Map<string, RefreshSource>;
}): Promise<Array<typeof companyEvidence.$inferInsert>> {
  if (!input.quoted.length) return [];
  const db = getDb();
  const urls = [...new Set(input.quoted.map((item) => item.sourceUrl))];
  // Fontes são únicas por URL e compartilhadas entre empresas: a gravação é
  // idempotente e pode ficar fora da transação.
  await db
    .insert(sourceTable)
    .values(
      urls.map((url) => {
        const source = input.sourceByUrl.get(url)!;
        const publishedAt = new Date(source.publishedAt ?? "");
        return {
          title: source.title,
          domain: normalizeDomain(url),
          url,
          publishedAt: Number.isFinite(publishedAt.getTime())
            ? publishedAt
            : null,
          accessedAt: new Date(),
          summary: source.content.slice(0, 1500),
          rawMetadata: { provider: source.provider ?? "unknown" },
        };
      }),
    )
    .onConflictDoNothing({ target: sourceTable.url });
  const [sourceRows, existing] = await Promise.all([
    db
      .select({ id: sourceTable.id, url: sourceTable.url })
      .from(sourceTable)
      .where(inArray(sourceTable.url, urls)),
    db
      .select({
        sourceId: companyEvidence.sourceId,
        content: companyEvidence.content,
      })
      .from(companyEvidence)
      .where(eq(companyEvidence.companyId, input.companyId)),
  ]);
  const sourceIdByUrl = new Map(sourceRows.map((row) => [row.url, row.id]));
  const known = new Set(
    existing.map(
      (row) => `${row.sourceId}\n${row.content.replace(/\s+/g, " ").trim()}`,
    ),
  );
  return input.quoted.flatMap((item) => {
    const sourceId = sourceIdByUrl.get(item.sourceUrl);
    if (!sourceId || known.has(`${sourceId}\n${item.quote}`)) return [];
    const record = buildEvidenceRecord({
      claim: item.quote,
      kind: item.kind,
      result: input.sourceByUrl.get(item.sourceUrl)!,
      companyDomain: input.companyDomain,
    });
    return [
      {
        id: evidenceIdFor(input.companyId, item.sourceUrl, item.quote),
        companyId: input.companyId,
        sourceId,
        kind: item.kind,
        content: item.quote,
        evidenceType: record.type,
        statementKind: record.statementKind,
        excerpt: record.excerpt,
        confidence: record.confidence,
        sourceQuality: record.sourceQuality,
        freshnessScore: record.freshnessScore,
        verified: record.verified,
        relevantSolutions: record.relevantSolutions,
        collectedAt: new Date(record.collectedAt),
      },
    ];
  });
}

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
  const sourceByUrl = new Map(sources.map((s) => [s.url, s]));
  const usableEvidence = (match?.evidence ?? []).filter((item) =>
    sourceByUrl.has(item.sourceUrl),
  );
  // Sem evidência nova não há o que reavaliar: gravar aqui zeraria a nota e o
  // ICP de uma empresa que a IA apenas deixou de citar desta vez.
  if (!usableEvidence.length)
    throw new Error(
      "A IA não devolveu evidências desta empresa; qualificação anterior preservada",
    );
  const qualification = qualifyCompany({
    name: company.name,
    domain: company.domain ?? "",
    claims: usableEvidence,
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
  const evidenceRecords = usableEvidence.map((item) =>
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
  const evidenceRows = await newEvidenceRows({
    companyId,
    companyDomain: company.domain ?? undefined,
    quoted: quotedEvidenceForCompany(usableEvidence, sources, {
      names: [company.name, company.tradeName],
      domain: company.domain ?? "",
    }),
    sourceByUrl,
  });
  // Nota e evidências entram juntas (transação no driver neon-http): a ficha
  // nunca mostra uma nota sem as provas que a sustentam.
  const companyUpdate = db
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
  const scoreUpsert = db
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
  const evidenceInserts: BatchItem<"pg">[] = evidenceRows.length
    ? [db.insert(companyEvidence).values(evidenceRows).onConflictDoNothing()]
    : [];
  await db.batch([companyUpdate, scoreUpsert, ...evidenceInserts]);
  return { qualification, purchaseFit, newEvidence: evidenceRows.length };
}
