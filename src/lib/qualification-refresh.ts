import "server-only";
import { eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { getDb } from "@/db";
import {
  companies,
  companyEvidence,
  opportunityScores,
  technicalSignals,
  sources as sourceTable,
  verticals,
} from "@/db/schema";
import { env } from "@/lib/env";
import {
  buildEvidenceRecord,
  calculateFreshnessScore,
  calculateEvidenceFirstScores,
  passesEvidenceGate,
  recommendedSolutionFromScores,
  type EvidenceRecord,
  type TechnicalSignal,
} from "@/lib/evidence-intelligence";
import {
  carryCurrentCriteria,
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
  repeatsQuote,
  type QuotedEvidence,
} from "@/lib/refresh-evidence";

type RefreshSource = Parameters<typeof buildEvidenceRecord>[0]["result"];

/** Evidências já gravadas na ficha, com o frescor recalculado para hoje. */
async function storedEvidence(companyId: string): Promise<EvidenceRecord[]> {
  const rows = await getDb()
    .select({ evidence: companyEvidence, source: sourceTable })
    .from(companyEvidence)
    .innerJoin(sourceTable, eq(companyEvidence.sourceId, sourceTable.id))
    .where(eq(companyEvidence.companyId, companyId));
  return rows.map(({ evidence, source }) => ({
    type: evidence.evidenceType as EvidenceRecord["type"],
    statementKind: evidence.statementKind as EvidenceRecord["statementKind"],
    claim: evidence.content,
    sourceUrl: source.url,
    sourceTitle: source.title,
    publisher: source.domain,
    publishedAt: source.publishedAt?.toISOString(),
    collectedAt: evidence.collectedAt.toISOString(),
    excerpt: evidence.excerpt ?? undefined,
    confidence: evidence.confidence,
    sourceQuality: evidence.sourceQuality,
    freshnessScore: calculateFreshnessScore(source.publishedAt?.toISOString()),
    verified: evidence.verified,
    relevantSolutions: (evidence.relevantSolutions ??
      []) as EvidenceRecord["relevantSolutions"],
  }));
}

/** Linhas prontas para inserir, com a fonte de cada citação já gravada. */
async function evidenceRowsFor(
  companyId: string,
  items: Array<{ item: QuotedEvidence; record: EvidenceRecord }>,
  sourceByUrl: Map<string, RefreshSource>,
): Promise<Array<typeof companyEvidence.$inferInsert>> {
  if (!items.length) return [];
  const db = getDb();
  const urls = [...new Set(items.map(({ item }) => item.sourceUrl))];
  // Fontes são únicas por URL e compartilhadas entre empresas: a gravação é
  // idempotente e pode ficar fora da transação.
  await db
    .insert(sourceTable)
    .values(
      urls.map((url) => {
        const source = sourceByUrl.get(url)!;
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
  const sourceRows = await db
    .select({ id: sourceTable.id, url: sourceTable.url })
    .from(sourceTable)
    .where(inArray(sourceTable.url, urls));
  const sourceIdByUrl = new Map(sourceRows.map((row) => [row.url, row.id]));
  return items.map(({ item, record }) => {
    const sourceId = sourceIdByUrl.get(item.sourceUrl);
    if (!sourceId) throw new Error("Falha ao registrar a fonte da evidência");
    return {
      id: evidenceIdFor(companyId, item.sourceUrl, item.quote),
      companyId,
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
    };
  });
}

const MAX_WRITE_ATTEMPTS = 5;

/** A guarda da transação divide por zero quando a ficha mudou. */
function evidenceChanged(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause)
    if (/division by zero/i.test(current.message)) return true;
  return false;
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
  const quoted = quotedEvidenceForCompany(match?.evidence ?? [], sources, {
    names: [company.name, company.tradeName],
    domain: company.domain ?? "",
  });
  // Sem citação comprovada não há o que reavaliar. O provedor de IA preenche
  // evidência vazia com um texto padrão, então contar itens não basta: gravar
  // aqui zeraria a nota e o ICP da empresa.
  if (!quoted.length)
    throw new Error(
      "A IA não devolveu citação comprovada desta empresa; qualificação anterior preservada",
    );
  const evaluated = qualifyCompany({
    name: company.name,
    domain: company.domain ?? "",
    claims: quoted,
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
  // Outra atualização da mesma empresa pode gravar evidência entre a leitura e
  // a escrita. A transação então falha e tudo é recalculado com a ficha atual.
  const reevaluate = async () => {
    const [current] = await db
      .select({ analysisMetadata: companies.analysisMetadata })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);
    const currentMetadata = (current?.analysisMetadata ??
      {}) as typeof metadata;
    const qualification = carryCurrentCriteria(
      currentMetadata.qualification,
      evaluated,
    );
    const [stored, signalRows] = await Promise.all([
      storedEvidence(companyId),
      db
        .select()
        .from(technicalSignals)
        .where(eq(technicalSignals.companyId, companyId)),
    ]);
    const fresh = quoted
      .filter(
        (item) =>
          !stored.some(
            (known) =>
              known.sourceUrl === item.sourceUrl &&
              repeatsQuote(item.quote, known.claim),
          ),
      )
      .map((item) => ({
        item,
        record: buildEvidenceRecord({
          claim: item.quote,
          kind: item.kind,
          result: sourceByUrl.get(item.sourceUrl)!,
          companyDomain: company.domain ?? undefined,
        }),
      }));
    // Nota e ICP saem de tudo o que está na ficha, não só do que a IA citou hoje.
    const evidenceRecords = [...stored, ...fresh.map(({ record }) => record)];
    const signals = signalRows.map((signal) => ({
      type: signal.type,
      value: signal.value,
      sourceUrl: signal.sourceUrl,
      detectionMethod:
        signal.detectionMethod as TechnicalSignal["detectionMethod"],
      confidence: signal.confidence,
      detectedAt: signal.detectedAt.toISOString(),
    }));
    const evidenceScores = calculateEvidenceFirstScores(
      evidenceRecords,
      signals,
    );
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
      technicalSignals: signals,
    });
    const evidenceRows = await evidenceRowsFor(companyId, fresh, sourceByUrl);
    // Nota e evidências entram juntas (transação no driver neon-http): a ficha
    // nunca mostra uma nota sem as provas que a sustentam.
    const companyUpdate = db
      .update(companies)
      .set({
        analysisMetadata: { ...currentMetadata, qualification },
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
        breakdown: {
          gate: gate.reasons,
          purchaseFitReasons: purchaseFit.reasons,
        },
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
    // Vem depois do update de `companies`, que trava a linha: aqui a contagem já
    // enxerga o que uma atualização concorrente confirmou.
    const guard = db
      .select({
        ok: sql`1 / (case when count(*) = ${stored.length} then 1 else 0 end)`,
      })
      .from(companyEvidence)
      .where(eq(companyEvidence.companyId, companyId));
    await db.batch([companyUpdate, guard, scoreUpsert, ...evidenceInserts]);
    return { qualification, purchaseFit, newEvidence: evidenceRows.length };
  };
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await reevaluate();
    } catch (error) {
      if (!evidenceChanged(error) || attempt === MAX_WRITE_ATTEMPTS)
        throw error;
    }
  }
}
