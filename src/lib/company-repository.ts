import "server-only";
import {
  qualifyCompany,
  policyForCriteria,
  isCurrentQualification,
  type QualificationReport,
} from "@/lib/high-precision";

import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { getDb } from "@/db";
import {
  companies,
  companyAliases,
  companyEvidence,
  companyStatusHistory,
  evidenceAudits,
  opportunityScores,
  researchRunCompanies,
  solutionScores,
  sdrIntelligence,
  sources,
  sourceFetches,
  technicalSignals,
  users,
  verticals,
} from "@/db/schema";
import {
  calculateScore,
  dateInSaoPaulo,
  extractEmployeeLimit,
  extractEmployeeUpperBound,
  findDuplicate,
  hasBrazilOperationEvidence,
  isForbiddenSectorCompany,
  isValidVerticalClassification,
  normalizeDomain,
  normalizeName,
  scoreBreakdownSchema,
  verifiedLinkedInCompanyUrl,
  type AnalyzedCompany,
  type Company,
  type CompanyStatus,
  type ScoreBreakdown,
} from "@/lib/domain";
import {
  buildEvidenceRecord,
  calculateEvidenceFirstScores,
  detectTechnicalSignals,
  passesEvidenceGate,
  recommendedSolutionFromScores,
} from "@/lib/evidence-intelligence";
import {
  calculatePurchaseFitScore,
  purchaseFitReportSchema,
  type PurchaseFitReport,
} from "@/lib/purchase-fit";
import { SDRIntelligenceEngine } from "@/lib/prospect-pipeline";
import { env } from "@/lib/env";
import type { SearchResult } from "@/lib/providers/types";
import type { CompanyInventoryItem } from "@/lib/providers/types";
import { withResearchStage } from "@/lib/research-stage-repository";
import { refreshCompanyWebsiteIntelligence } from "@/lib/website-intelligence-repository";

type AnalysisMetadata = {
  qualification?: QualificationReport;
  apiScore: number;
  waapScore: number;
  guardicoreScore: number;
  breakdown: ScoreBreakdown;
  titles: string[];
  navigatorQuery: string;
  tags: string[];
  criteriaMatch?: "compatible" | "uncertain" | "incompatible";
  criteriaReason?: string;
  criteriaConfidence?: number;
  coreBusiness?: string;
  classificationReason?: string;
  classificationSourceUrl?: string;
};

const emptyBreakdown: ScoreBreakdown = {
  verticalFit: 0,
  sizeComplexity: 0,
  digitalPresence: 0,
  transactionalChannels: 0,
  recentSignals: 0,
  solutionFit: 0,
  evidenceQuality: 0,
};

export async function listCompanyInventory(): Promise<CompanyInventoryItem[]> {
  const db = getDb();
  const [companyRows, aliasRows] = await Promise.all([
    db
      .select({
        id: companies.id,
        name: companies.name,
        tradeName: companies.tradeName,
        domain: companies.domain,
      })
      .from(companies)
      .where(isNull(companies.deletedAt)),
    db
      .select({
        companyId: companyAliases.companyId,
        alias: companyAliases.alias,
      })
      .from(companyAliases),
  ]);
  const aliasesByCompany = new Map<string, string[]>();
  for (const row of aliasRows) {
    const items = aliasesByCompany.get(row.companyId) ?? [];
    items.push(row.alias);
    aliasesByCompany.set(row.companyId, items);
  }
  return companyRows.map((row) => ({
    name: row.name,
    tradeName: row.tradeName ?? undefined,
    domain: row.domain ?? "",
    aliases: aliasesByCompany.get(row.id) ?? [],
  }));
}

export async function listCompanies(): Promise<Company[]> {
  const db = getDb();
  const rows = await db
    .select({ company: companies, vertical: verticals.name })
    .from(companies)
    .leftJoin(verticals, eq(companies.verticalId, verticals.id))
    .where(isNull(companies.deletedAt))
    .orderBy(desc(companies.discoveredAt), desc(companies.score))
    .limit(500);
  if (!rows.length) return [];
  const ids = rows.map(({ company }) => company.id);
  const [
    evidenceRows,
    scoreRows,
    opportunityRows,
    signalRows,
    fetchRows,
    auditRows,
  ] = await Promise.all([
    db
      .select({ evidence: companyEvidence, source: sources })
      .from(companyEvidence)
      .innerJoin(sources, eq(companyEvidence.sourceId, sources.id))
      .where(inArray(companyEvidence.companyId, ids)),
    db
      .select()
      .from(solutionScores)
      .where(inArray(solutionScores.companyId, ids)),
    db
      .select()
      .from(opportunityScores)
      .where(inArray(opportunityScores.companyId, ids)),
    db
      .select()
      .from(technicalSignals)
      .where(inArray(technicalSignals.companyId, ids)),
    db
      .select()
      .from(sourceFetches)
      .where(inArray(sourceFetches.companyId, ids)),
    db
      .select()
      .from(evidenceAudits)
      .where(inArray(evidenceAudits.companyId, ids)),
  ]);
  const evidenceByCompany = new Map<string, typeof evidenceRows>();
  for (const row of evidenceRows) {
    const items = evidenceByCompany.get(row.evidence.companyId) ?? [];
    items.push(row);
    evidenceByCompany.set(row.evidence.companyId, items);
  }
  const scoresByCompany = new Map<string, Map<string, number>>();
  for (const score of scoreRows) {
    const values = scoresByCompany.get(score.companyId) ?? new Map();
    values.set(score.solution, score.score);
    scoresByCompany.set(score.companyId, values);
  }
  const opportunityByCompany = new Map(
    opportunityRows.map((row) => [row.companyId, row]),
  );
  const signalsByCompany = new Map<string, typeof signalRows>();
  for (const signal of signalRows) {
    const items = signalsByCompany.get(signal.companyId) ?? [];
    items.push(signal);
    signalsByCompany.set(signal.companyId, items);
  }
  const fetchesByCompany = new Map<string, typeof fetchRows>();
  for (const fetch of fetchRows) {
    const items = fetchesByCompany.get(fetch.companyId) ?? [];
    items.push(fetch);
    fetchesByCompany.set(fetch.companyId, items);
  }
  const latestAuditByCompany = new Map<string, (typeof auditRows)[number]>();
  for (const audit of auditRows) {
    const current = latestAuditByCompany.get(audit.companyId);
    if (!current || audit.createdAt > current.createdAt)
      latestAuditByCompany.set(audit.companyId, audit);
  }

  return rows.map(({ company, vertical }) => {
    const metadata = (company.analysisMetadata ??
      {}) as Partial<AnalysisMetadata>;
    const breakdown = scoreBreakdownSchema
      .catch(emptyBreakdown)
      .parse(metadata.breakdown);
    const companyEvidenceRows = evidenceByCompany.get(company.id) ?? [];
    const uniqueSources = Array.from(
      new Map(
        companyEvidenceRows.map(({ source }) => [source.id, source]),
      ).values(),
    );
    const scores = scoresByCompany.get(company.id) ?? new Map();
    const evidenceFirst = opportunityByCompany.get(company.id);
    const websiteFetches = (fetchesByCompany.get(company.id) ?? []).sort(
      (a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime(),
    );
    const latestAudit = latestAuditByCompany.get(company.id);
    const valuesByKind = (kind: string) =>
      companyEvidenceRows
        .filter(({ evidence }) => evidence.kind === kind)
        .map(({ evidence }) => evidence.content);

    return {
      id: company.id,
      name: company.name,
      tradeName: company.tradeName ?? undefined,
      domain: company.domain ?? "",
      vertical: vertical ?? "Não confirmado",
      subsegment: company.subsegment ?? "Não confirmado",
      coreBusiness: metadata.coreBusiness,
      classificationReason: metadata.classificationReason,
      classificationSourceUrl: metadata.classificationSourceUrl,
      city: company.city ?? "Não informado",
      state: company.state ?? "Não informado",
      country: company.country ?? "Brasil",
      size: company.size ?? "Não informado",
      employees: company.employeeRange ?? undefined,
      linkedinUrl: company.linkedinUrl ?? undefined,
      criteriaMatch: metadata.criteriaMatch,
      criteriaReason: metadata.criteriaReason,
      criteriaConfidence: metadata.criteriaConfidence,
      description: company.description ?? "Sem descrição disponível.",
      solution: company.suggestedSolution ?? "WAAP",
      score: company.score,
      apiScore: scores.get("API Security") ?? metadata.apiScore ?? 0,
      waapScore: scores.get("WAAP") ?? metadata.waapScore ?? 0,
      guardicoreScore:
        scores.get("Guardicore") ?? metadata.guardicoreScore ?? 0,
      breakdown,
      recommendation: company.recommendation ?? "Validar manualmente.",
      confirmedFacts: valuesByKind("fact"),
      commercialSignals: valuesByKind("signal"),
      hypotheses: valuesByKind("hypothesis"),
      evidenceDetails: companyEvidenceRows.map(({ evidence, source }) => ({
        id: evidence.id,
        type: evidence.evidenceType,
        statementKind: evidence.statementKind as
          "FACT" | "INFERENCE" | "UNKNOWN",
        claim: evidence.content,
        sourceUrl: source.url,
        sourceTitle: source.title,
        publisher: source.domain,
        publishedAt: source.publishedAt?.toISOString(),
        collectedAt: evidence.collectedAt.toISOString(),
        excerpt: evidence.excerpt ?? undefined,
        confidence: evidence.confidence,
        sourceQuality: evidence.sourceQuality,
        freshnessScore: evidence.freshnessScore,
        verified: evidence.verified,
        relevantSolutions: (evidence.relevantSolutions ?? []).filter(
          (value): value is "API Security" | "WAAP" | "Guardicore" =>
            ["API Security", "WAAP", "Guardicore"].includes(value),
        ),
      })),
      technicalSignals: (signalsByCompany.get(company.id) ?? []).map(
        (signal) => ({
          type: signal.type,
          value: signal.value,
          sourceUrl: signal.sourceUrl,
          detectionMethod: signal.detectionMethod,
          confidence: signal.confidence,
          detectedAt: signal.detectedAt.toISOString(),
        }),
      ),
      digitalExposureScore: evidenceFirst?.digitalExposureScore ?? 0,
      confidenceScore: evidenceFirst?.confidenceScore ?? 0,
      opportunityScore: evidenceFirst?.opportunityScore ?? company.score,
      purchaseFitScore: evidenceFirst?.purchaseFitScore ?? null,
      purchaseFitVersion: evidenceFirst?.purchaseFitVersion ?? undefined,
      hasFinancialEvidence: evidenceFirst?.hasFinancialEvidence ?? undefined,
      purchaseFitReport: evidenceFirst?.purchaseFitBreakdown
        ? (purchaseFitReportSchema
            .safeParse(evidenceFirst.purchaseFitBreakdown)
            .data as PurchaseFitReport | undefined)
        : undefined,
      scoringProfileVersion:
        evidenceFirst?.scoringProfileVersion ?? "default-v1",
      qualification: metadata.qualification,
      qualificationStatus:
        company.qualificationStatus === "READY" &&
        isCurrentQualification(metadata.qualification) &&
        (evidenceFirst?.purchaseFitScore === null ||
          evidenceFirst?.purchaseFitScore === undefined ||
          (evidenceFirst.purchaseFitScore >= 50 &&
            evidenceFirst.hasFinancialEvidence === true))
          ? "READY"
          : "NEEDS_RESEARCH",
      websiteSnapshots: websiteFetches.slice(0, 12).map((snapshot, index) => {
        const previous = websiteFetches
          .slice(index + 1)
          .find((item) => item.finalUrl === snapshot.finalUrl);
        return {
          url: snapshot.finalUrl,
          category: snapshot.category,
          contentHash: snapshot.contentHash,
          fetchedAt: snapshot.fetchedAt.toISOString(),
          change: !previous
            ? ("NEW" as const)
            : previous.contentHash === snapshot.contentHash
              ? ("UNCHANGED" as const)
              : ("CHANGED" as const),
        };
      }),
      evidenceAudit: latestAudit
        ? {
            status: latestAudit.status,
            score: latestAudit.score,
            issues: latestAudit.issues ?? [],
            auditedAt: latestAudit.createdAt.toISOString(),
          }
        : undefined,
      sources: uniqueSources.map((source) => ({
        id: source.id,
        title: source.title,
        domain: source.domain,
        url: source.url,
        publishedAt: source.publishedAt?.toISOString(),
        accessedAt: source.accessedAt.toISOString().slice(0, 10),
        summary: source.summary,
      })),
      titles: metadata.titles ?? [],
      navigatorQuery: metadata.navigatorQuery ?? "",
      status: company.status,
      tags: metadata.tags ?? [],
      notes: company.notes ?? undefined,
      discoveredAt: dateInSaoPaulo(company.discoveredAt),
      reviewedAt: company.reviewedAt
        ? dateInSaoPaulo(company.reviewedAt)
        : undefined,
      demo: company.demo,
      possibleDuplicate: company.possibleDuplicate,
    } satisfies Company;
  });
}

export type TelegramCompanySummary = {
  id: string;
  name: string;
  vertical: string;
  subsegment?: string;
  score: number;
  purchaseFitScore?: number | null;
  opportunityScore?: number;
  confidenceScore?: number;
  solution: string;
  recommendation?: string;
  qualificationStatus?: string;
  sourceUrl?: string;
  discoveredAt?: string;
};

export async function listCompanySummaries(
  options: {
    limit?: number;
    verticalNames?: string[];
    runId?: string;
    onlyEligible?: boolean;
  } = {},
): Promise<TelegramCompanySummary[]> {
  const db = getDb();
  const limit = Math.min(30, Math.max(1, options.limit ?? 10));
  const filters = [isNull(companies.deletedAt)];
  if (options.verticalNames?.length)
    filters.push(inArray(verticals.name, options.verticalNames));
  if (options.runId) filters.push(eq(companies.originRunId, options.runId));
  if (options.onlyEligible)
    filters.push(eq(companies.qualificationStatus, "READY"));

  const rows = await db
    .select({
      id: companies.id,
      name: companies.name,
      vertical: verticals.name,
      subsegment: companies.subsegment,
      score: companies.score,
      solution: companies.suggestedSolution,
      recommendation: companies.recommendation,
      qualificationStatus: companies.qualificationStatus,
      discoveredAt: companies.discoveredAt,
      purchaseFitScore: opportunityScores.purchaseFitScore,
      opportunityScore: opportunityScores.opportunityScore,
      confidenceScore: opportunityScores.confidenceScore,
    })
    .from(companies)
    .leftJoin(verticals, eq(companies.verticalId, verticals.id))
    .leftJoin(opportunityScores, eq(opportunityScores.companyId, companies.id))
    .where(and(...filters))
    .orderBy(desc(companies.discoveredAt), desc(companies.score))
    .limit(limit);

  return rows
    .filter((row) =>
      options.onlyEligible
        ? row.purchaseFitScore !== null &&
          row.purchaseFitScore !== undefined &&
          row.purchaseFitScore >= 50
        : true,
    )
    .map((row) => ({
      id: row.id,
      name: row.name,
      vertical: row.vertical ?? "Other Media",
      subsegment: row.subsegment ?? undefined,
      score: row.score,
      purchaseFitScore: row.purchaseFitScore ?? null,
      opportunityScore: row.opportunityScore ?? row.score,
      confidenceScore: row.confidenceScore ?? 0,
      solution: row.solution ?? "WAAP",
      recommendation: row.recommendation ?? undefined,
      qualificationStatus: row.qualificationStatus,
      discoveredAt: dateInSaoPaulo(row.discoveredAt),
    }));
}

export async function persistAnalyzedCompanies(
  candidates: AnalyzedCompany[],
  searchResults: SearchResult[],
  runId: string,
  criteria?: string,
) {
  const db = getDb();
  const [inventory, verticalRows] = await Promise.all([
    listCompanyInventory(),
    db
      .select({ id: verticals.id, name: verticals.name })
      .from(verticals)
      .where(eq(verticals.active, true)),
  ]);
  const known = inventory.flatMap((item) =>
    [item.name, item.tradeName, ...item.aliases]
      .filter((name): name is string => Boolean(name))
      .map((name) => ({ name, domain: item.domain })),
  );
  const verticalMap = new Map(verticalRows.map((row) => [row.name, row.id]));
  const canonicalizeUrl = (rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl.trim());
      parsed.hash = "";
      parsed.search = "";
      parsed.pathname = parsed.pathname.replace(/\/$/, "") || "/";
      return parsed.toString().toLowerCase();
    } catch {
      return rawUrl.trim().replace(/\/$/, "").toLowerCase();
    }
  };
  const resultByUrl = new Map<string, SearchResult>();
  const resultByCanonicalUrl = new Map<string, SearchResult>();
  const resultByDomain = new Map<string, SearchResult>();
  for (const result of searchResults) {
    resultByUrl.set(result.url, result);
    resultByCanonicalUrl.set(canonicalizeUrl(result.url), result);
    const resultDomain = normalizeDomain(result.url);
    if (resultDomain && !resultByDomain.has(resultDomain)) {
      resultByDomain.set(resultDomain, result);
    }
  }
  const resolveSourceResult = (
    rawUrl: string | undefined,
    candidateDomain: string,
    candidateName: string,
  ): SearchResult | undefined => {
    if (rawUrl) {
      const exact = resultByUrl.get(rawUrl);
      if (exact) return exact;
      const canonical = resultByCanonicalUrl.get(canonicalizeUrl(rawUrl));
      if (canonical) return canonical;
      const urlDomain = normalizeDomain(rawUrl);
      if (urlDomain && resultByDomain.has(urlDomain)) {
        return resultByDomain.get(urlDomain);
      }
    }
    if (candidateDomain && resultByDomain.has(candidateDomain)) {
      return resultByDomain.get(candidateDomain);
    }
    const normCandidate = normalizeName(candidateName);
    if (normCandidate.length >= 3) {
      return searchResults.find((item) =>
        normalizeName(`${item.title} ${item.content}`).includes(normCandidate),
      );
    }
    return undefined;
  };
  let created = 0;
  let duplicateCount = 0;
  const employeeLimit = extractEmployeeLimit(criteria);

  const qualificationResults: Array<{
    name: string;
    domain: string;
    qualification: QualificationReport;
  }> = [];
  for (const candidate of candidates) {
    const qualification = qualifyCompany({
      name: candidate.name,
      domain: candidate.domain,
      claims: candidate.evidence,
      sources: searchResults,
      policy: policyForCriteria(criteria),
    });
    qualificationResults.push({
      name: candidate.name,
      domain: candidate.domain,
      qualification,
    });
    const employeeUpperBound = extractEmployeeUpperBound(candidate.employees);
    if (
      (criteria && candidate.criteriaMatch === "incompatible") ||
      (employeeLimit &&
        employeeUpperBound &&
        employeeUpperBound > employeeLimit)
    )
      continue;
    if (
      !isValidVerticalClassification(
        candidate.vertical,
        candidate.subsegment,
      ) ||
      !verticalMap.has(candidate.vertical)
    )
      continue;
    const sectorCheck = isForbiddenSectorCompany(candidate);
    if (sectorCheck.forbidden) {
      continue;
    }
    const domain = normalizeDomain(candidate.domain);
    const duplicate = findDuplicate({ name: candidate.name, domain }, known);
    if (duplicate.duplicate) {
      duplicateCount += 1;
      continue;
    }
    const resolvedEvidence = candidate.evidence
      .map((item) => {
        const matched = resolveSourceResult(
          item.sourceUrl,
          domain,
          candidate.name,
        );
        return matched ? { ...item, sourceUrl: matched.url, matched } : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    const classificationSource =
      resolveSourceResult(
        candidate.classificationSourceUrl,
        domain,
        candidate.name,
      ) ?? resolvedEvidence[0]?.matched;
    const brazilOperationSource =
      resolveSourceResult(
        candidate.brazilOperationSourceUrl,
        domain,
        candidate.name,
      ) ??
      resolvedEvidence.find((item) =>
        hasBrazilOperationEvidence(candidate, item.matched),
      )?.matched ??
      resolvedEvidence[0]?.matched;
    if (
      !domain ||
      !resolvedEvidence.length ||
      !classificationSource ||
      !brazilOperationSource ||
      !hasBrazilOperationEvidence(candidate, brazilOperationSource)
    )
      continue;
    const validEvidence = resolvedEvidence.map((item) => ({
      criterion: item.criterion,
      quote: item.quote,
      publishedAt: item.publishedAt,
      headcount: item.headcount,
      kind: item.kind,
      content: item.content,
      sourceUrl: item.sourceUrl,
    }));
    for (const item of resolvedEvidence) {
      resultByUrl.set(item.sourceUrl, item.matched);
    }
    const breakdown = scoreBreakdownSchema.parse(candidate.breakdown);
    const metadata: AnalysisMetadata = {
      qualification,
      apiScore: candidate.apiScore,
      waapScore: candidate.waapScore,
      guardicoreScore: candidate.guardicoreScore,
      breakdown,
      titles: candidate.titles,
      navigatorQuery: candidate.navigatorQuery,
      tags: candidate.tags,
      criteriaMatch:
        employeeLimit && !employeeUpperBound
          ? "uncertain"
          : candidate.criteriaMatch,
      criteriaReason: candidate.criteriaReason,
      criteriaConfidence: candidate.criteriaConfidence,
      coreBusiness: candidate.coreBusiness,
      classificationReason: candidate.classificationReason,
      classificationSourceUrl: classificationSource.url,
    };
    const linkedinUrl = verifiedLinkedInCompanyUrl(
      candidate.linkedinUrl,
      resultByUrl.keys(),
    );
    const evidenceRecords = validEvidence.map((item) =>
      buildEvidenceRecord({
        claim: item.quote ?? item.content,
        kind: item.kind,
        result: resultByUrl.get(item.sourceUrl)!,
        companyDomain: domain,
      }),
    );
    const companySignals = detectTechnicalSignals(
      Array.from(
        new Map(
          validEvidence.map((item) => {
            const result = resultByUrl.get(item.sourceUrl)!;
            return [result.url, result];
          }),
        ).values(),
      ),
    );
    const evidenceScores = calculateEvidenceFirstScores(
      evidenceRecords,
      companySignals,
    );
    const recommendedSolution = recommendedSolutionFromScores(evidenceScores);
    const gate = passesEvidenceGate(
      evidenceScores,
      evidenceRecords,
      recommendedSolution,
    );
    const purchaseFit = calculatePurchaseFitScore({
      vertical: candidate.vertical,
      recommendedSolution,
      evidence: evidenceRecords,
      technicalSignals: companySignals,
    });
    // Fontes são globais (únicas por URL) e o upsert é idempotente: podem
    // ficar fora da transação sem deixar empresa parcial para trás.
    const sourceIdByUrl = new Map<string, string>();
    for (const item of validEvidence) {
      const search = resultByUrl.get(item.sourceUrl)!;
      if (sourceIdByUrl.has(search.url)) continue;
      let [source] = await db
        .insert(sources)
        .values({
          title: search.title,
          domain: new URL(search.url).hostname.replace(/^www\./, ""),
          url: search.url,
          publishedAt: search.publishedAt ? new Date(search.publishedAt) : null,
          accessedAt: new Date(),
          summary: search.content.slice(0, 1500),
          rawMetadata: { provider: search.provider ?? "unknown" },
        })
        .onConflictDoNothing({ target: sources.url })
        .returning({ id: sources.id });
      if (!source) {
        [source] = await db
          .select({ id: sources.id })
          .from(sources)
          .where(eq(sources.url, search.url))
          .limit(1);
      }
      if (source) sourceIdByUrl.set(search.url, source.id);
    }

    // Empresa, scores, sinais, evidências, SDR e vínculo com a execução são
    // gravados num único batch (transação no driver neon-http): ou tudo entra,
    // ou nada entra. IDs são gerados aqui para ligar as linhas sem round-trip.
    const companyId = randomUUID();
    const persistedEvidence: Array<
      (typeof evidenceRecords)[number] & { id: string }
    > = [];
    const evidenceRows: Array<typeof companyEvidence.$inferInsert> = [];
    for (const [index, item] of validEvidence.entries()) {
      const search = resultByUrl.get(item.sourceUrl)!;
      const sourceId = sourceIdByUrl.get(search.url);
      if (!sourceId) continue;
      const evidenceRecord = evidenceRecords[index];
      const evidenceId = randomUUID();
      evidenceRows.push({
        id: evidenceId,
        companyId,
        sourceId,
        kind: item.kind,
        content: item.quote ?? item.content,
        evidenceType: evidenceRecord.type,
        statementKind: evidenceRecord.statementKind,
        excerpt: evidenceRecord.excerpt,
        confidence: evidenceRecord.confidence,
        sourceQuality: evidenceRecord.sourceQuality,
        freshnessScore: evidenceRecord.freshnessScore,
        verified: evidenceRecord.verified,
        relevantSolutions: evidenceRecord.relevantSolutions,
        collectedAt: new Date(evidenceRecord.collectedAt),
      });
      persistedEvidence.push({ ...evidenceRecord, id: evidenceId });
    }
    const sdr = new SDRIntelligenceEngine().interpret({
      solution: recommendedSolution,
      evidence: persistedEvidence,
      confidence: evidenceScores.confidenceScore,
    });

    const aliases = [candidate.tradeName]
      .filter(
        (alias) =>
          alias && normalizeName(alias) !== normalizeName(candidate.name),
      )
      .map((alias) => ({
        companyId,
        alias: alias as string,
        normalizedAlias: normalizeName(alias as string),
      }));

    const writes: BatchItem<"pg">[] = [
      db.insert(companies).values({
        id: companyId,
        name: candidate.name,
        tradeName: candidate.tradeName || null,
        normalizedName: normalizeName(candidate.name),
        domain,
        normalizedDomain: domain,
        verticalId: verticalMap.get(candidate.vertical),
        subsegment: candidate.subsegment,
        city: candidate.city || null,
        state: candidate.state || null,
        country: "Brasil",
        size: candidate.size,
        employeeRange: candidate.employees || null,
        linkedinUrl: linkedinUrl ?? null,
        description: candidate.description,
        suggestedSolution: recommendedSolution,
        score:
          qualification.score > 0
            ? qualification.score
            : calculateScore(breakdown),
        recommendation: candidate.recommendation,
        status: "Nova",
        qualificationStatus:
          qualification.qualified && gate.passed && purchaseFit.eligible
            ? "READY"
            : "NEEDS_RESEARCH",
        possibleDuplicate: duplicate.possible,
        demo: false,
        analysisMetadata: metadata,
        originRunId: runId,
      }),
    ];
    if (aliases.length)
      writes.push(
        db.insert(companyAliases).values(aliases).onConflictDoNothing(),
      );
    writes.push(
      db.insert(solutionScores).values([
        {
          companyId,
          solution: "API Security",
          score: evidenceScores.apiSecurityScore,
          breakdown,
        },
        {
          companyId,
          solution: "WAAP",
          score: evidenceScores.waapScore,
          breakdown,
        },
        {
          companyId,
          solution: "Guardicore",
          score: evidenceScores.guardicoreScore,
          breakdown,
        },
      ]),
      db.insert(opportunityScores).values({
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
      }),
    );
    if (companySignals.length)
      writes.push(
        db.insert(technicalSignals).values(
          companySignals.map((signal) => ({
            companyId,
            type: signal.type,
            value: signal.value,
            sourceUrl: signal.sourceUrl,
            detectionMethod: signal.detectionMethod,
            confidence: signal.confidence,
            detectedAt: new Date(signal.detectedAt),
          })),
        ),
      );
    if (evidenceRows.length)
      writes.push(db.insert(companyEvidence).values(evidenceRows));
    if (sdr)
      writes.push(
        db.insert(sdrIntelligence).values({
          companyId,
          researchRunId: runId,
          recommendedSolution: sdr.recommendedSolution,
          whyNow: sdr.whyNow,
          callOpening: sdr.callOpening,
          discoveryQuestions: sdr.discoveryQuestions,
          likelyChallenges: sdr.likelyChallenges,
          relevantEvidenceIds: sdr.relevantEvidenceIds,
          recommendedPersonas: sdr.recommendedPersonas,
          hypothesis: sdr.hypothesis,
          confidence: sdr.confidence,
        }),
      );
    writes.push(
      db.insert(researchRunCompanies).values({
        runId,
        companyId,
        rank: created + 1,
      }),
    );
    const [firstWrite, ...otherWrites] = writes;
    await db.batch([firstWrite, ...otherWrites]);
    const inserted = { id: companyId };

    try {
      await withResearchStage(
        {
          researchRunId: runId,
          companyId: inserted.id,
          stage: "WEBSITE_INTELLIGENCE",
          provider: "deterministic-web",
          payload: { domain },
        },
        () => refreshCompanyWebsiteIntelligence(inserted.id, runId),
        (website) => ({
          outputReference: `website:${inserted.id}`,
          metadata: {
            pages: website.pages,
            signals: website.signals,
            changes: website.changes,
          },
        }),
      );
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          message: "website_intelligence_failed",
          companyId: inserted.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    known.push({ name: candidate.name, domain });
    created += 1;
  }
  return { created, duplicateCount, qualificationResults };
}

export async function updateCompanyStatus(
  id: string,
  status: CompanyStatus,
  actorEmail?: string,
  actorName?: string,
) {
  const db = getDb();
  const [current] = await db
    .select({ status: companies.status })
    .from(companies)
    .where(and(eq(companies.id, id), isNull(companies.deletedAt)))
    .limit(1);
  if (!current) return false;
  let userId: string | null = null;
  const resolvedEmail = (actorEmail || env.ADMIN_EMAIL)?.trim().toLowerCase();
  const resolvedName = actorName?.trim() || "Administrador";
  if (resolvedEmail) {
    const inserted = await db
      .insert(users)
      .values({ email: resolvedEmail, name: resolvedName })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });
    if (inserted[0]) userId = inserted[0].id;
    else {
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, resolvedEmail))
        .limit(1);
      userId = existing?.id ?? null;
    }
  }
  await db
    .update(companies)
    .set({ status, reviewedAt: new Date(), updatedAt: new Date() })
    .where(eq(companies.id, id));
  await db.insert(companyStatusHistory).values({
    companyId: id,
    userId,
    previousStatus: current.status,
    newStatus: status,
  });
  return true;
}
