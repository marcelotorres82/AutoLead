import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { researchRuns, verticals } from "@/db/schema";
import {
  buildB2BTargetedQueries,
  extractCnpjsFromText,
  fetchBrasilApiCnpj,
  type BrasilApiCnpjData,
} from "@/lib/brazil-b2b-enrichment";
import {
  listCompanyInventory,
  listCompanies,
  persistAnalyzedCompanies,
} from "@/lib/company-repository";
import { demoCompanies } from "@/lib/demo-data";
import { buildDailyLeadQueue } from "@/lib/daily-queue";
import {
  analyzedCompanySchema,
  findDuplicate,
  normalizeName,
  isForbiddenSectorCompany,
  normalizeDomain,
  verticalNames,
  verticalTaxonomy,
  type AnalyzedCompany,
} from "@/lib/domain";
import { env } from "@/lib/env";
import { sanitizeSearchResult } from "@/lib/external-content";
import { GeminiAiProvider } from "@/lib/providers/gemini";
import { MultiSearchProvider } from "@/lib/providers/multi-search";
import type {
  CompanyInventoryItem,
  SearchResult,
} from "@/lib/providers/types";
import { searchWithCache } from "@/lib/research-cache";
import { updateResearchRunMetadata } from "@/lib/research-run-repository";
import {
  completeResearchStage,
  failResearchStage,
  startResearchStage,
} from "@/lib/research-stage-repository";
import { safeCompareSecrets } from "@/lib/security";

const running = new Set<string>();

export function isAutonomousDiscoveryKind(kind: string) {
  return kind === "daily" || kind.startsWith("argus");
}

export function cronAuthorized(header: string | null, secret?: string) {
  if (!secret || !header) return false;
  return safeCompareSecrets(header, `Bearer ${secret}`);
}

export function buildSearchQueries(
  criteria?: string,
  activeVerticals: readonly string[] = verticalNames,
) {
  const requested = criteria?.trim();
  const year = new Date().getFullYear();

  if (requested) {
    return [
      `${requested} empresas com operação no Brasil número de funcionários integrantes`,
      `${requested} investimento cloud inteligência artificial transformação digital site oficial`,
      `${requested} empresas brasileiras site:.com.br plataforma digital e-commerce APIs`,
      `${requested} Brasil site:linkedin.com/company`,
      `${requested} Brasil vagas expansão fusão novos contratos ${year}`,
    ];
  }

  const tiers: string[][] = [[], [], [], [], [], []];

  for (const vertical of activeVerticals) {
    const subverticals =
      vertical in verticalTaxonomy
        ? verticalTaxonomy[vertical as keyof typeof verticalTaxonomy].join(
            " OR ",
          )
        : "";

    const baseVertical = `empresas com operação no Brasil ${vertical}${subverticals ? ` (${subverticals})` : ""}`;
    const negFilter =
      '-banco -fintech -pagamento -adquirente -maquininha -telecom -operadora -ISP -"consultoria de TI" -"serviços gerenciados de TI" -"empresa de tecnologia" -"software house"';

    tiers[5].push(
      `${baseVertical} site:.com.br plataforma digital e-commerce portal clientes ${negFilter}`,
    );
    // Tier 1: Crescimento recente
    tiers[0].push(
      `${baseVertical} empresas "série A" OR "série B" OR "aporte" OR "funding" ${year} ${negFilter}`,
    );

    // Tier 2: Infraestrutura digital
    tiers[1].push(
      `${baseVertical} empresas "transformação digital" OR "APIs" OR "cloud-native" OR "cloud computing" ${year} ${negFilter}`,
    );

    // Tier 3: Segurança focada
    tiers[2].push(
      `${baseVertical} "segurança da informação" OR "CISO" OR "AppSec" OR "DevSecOps" vagas ${year} ${negFilter}`,
    );

    // Tier 4: Vagas técnicas
    tiers[3].push(
      `site:linkedin.com/jobs ${baseVertical} "DevOps" OR "SRE" OR "segurança" OR "engineer" ${year} ${negFilter}`,
    );

    // Tier 5: Notícias e expansão
    tiers[4].push(
      `${baseVertical} "abriu filial" OR "inaugurou" OR "expansão" OR "novo escritório" notícias ${year} ${negFilter}`,
    );
  }

  return activeVerticals.flatMap((_, index) =>
    tiers
      .map((tier) => tier[index])
      .filter((query): query is string => Boolean(query)),
  );
}

export function mergeSearchResults(
  resultGroups: SearchResult[][],
  limit = 50,
  perDomainLimit = 4,
) {
  const merged: SearchResult[] = [];
  const seenUrls = new Set<string>();
  const domainCounts = new Map<string, number>();
  const maxGroupSize = Math.max(
    0,
    ...resultGroups.map((group) => group.length),
  );
  for (let rank = 0; rank < maxGroupSize && merged.length < limit; rank += 1) {
    for (const group of resultGroups) {
      const result = group[rank];
      if (!result) continue;
      const url = new URL(result.url);
      url.hash = "";
      url.search = "";
      url.pathname = url.pathname.replace(/\/$/, "") || "/";
      const canonicalUrl = url.toString();
      const domain = url.hostname.replace(/^www\./, "");
      if (
        seenUrls.has(canonicalUrl) ||
        (domainCounts.get(domain) ?? 0) >= perDomainLimit
      )
        continue;
      seenUrls.add(canonicalUrl);
      domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
      merged.push(result);
      if (merged.length >= limit) break;
    }
  }
  return merged;
}

function configuredAiProviders() {
  const providers: Array<{
    key: "gemini";
    provider: GeminiAiProvider;
    model: string;
  }> = [];
  if (env.GEMINI_API_KEY)
    providers.push({
      key: "gemini",
      provider: new GeminiAiProvider(),
      model:
        env.LLM_PROVIDER === "gemini" && env.LLM_MODEL
          ? env.LLM_MODEL
          : env.GEMINI_MODEL,
    });
  return providers;
}

function researchLog(
  level: "info" | "error",
  message: string,
  context: Record<string, unknown>,
) {
  const payload = JSON.stringify({ level, message, ...context });
  if (level === "error") console.error(payload);
  else console.log(payload);
}

const ignoredDiscoveryDomains = new Set([
  "linkedin.com",
  "google.com",
  "google.com.br",
  "duckduckgo.com",
  "bing.com",
  "wikipedia.org",
  "youtube.com",
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "globo.com",
  "g1.globo.com",
  "valor.globo.com",
  "uol.com.br",
  "folha.uol.com.br",
  "estadao.com.br",
  "exame.com",
  "infomoney.com.br",
  "forbes.com.br",
  "cnnbrasil.com.br",
  "baguete.com.br",
  "convergenciadigital.com.br",
  "tiinside.com.br",
  "neofeed.com.br",
  "startups.com.br",
  "distrito.me",
  "catho.com.br",
  "gupy.io",
  "vagas.com.br",
  "glassdoor.com.br",
  "glassdoor.com",
  "indeed.com",
  "indeed.com.br",
  "reclameaqui.com.br",
  "jusbrasil.com.br",
  "econodata.com.br",
  "cnpj.biz",
  "casadosdados.com.br",
  "solutudo.com.br",
  "guiamais.com.br",
  "gov.br",
]);

function inferVerticalAndSubsegment(
  text: string,
): {
  vertical: (typeof verticalNames)[number];
  subsegment: (typeof verticalTaxonomy)[(typeof verticalNames)[number]][number];
} | null {
  const combined = text.toLowerCase();
  if (/(?:advocacia|jur[ií]dic|law|advogados|escrit[oó]rio de advocacia)/i.test(combined)) {
    return {
      vertical: "Business Services",
      subsegment: "Escritórios de advocacia e serviços jurídicos",
    };
  }
  if (/(?:publicidade|marketing|ag[eê]ncia|comunica[cç][aã]o|propaganda)/i.test(combined)) {
    return {
      vertical: "Business Services",
      subsegment: "Agências de publicidade e marketing",
    };
  }
  if (/(?:business services|log[ií]stica|transporte|frete|supply chain|armazenagem|entregas|frota)/i.test(combined)) {
    return {
      vertical: "Business Services",
      subsegment: "Logística",
    };
  }
  if (/(?:universidade|faculdade|ensino superior|centro universit[aá]rio)/i.test(combined)) {
    return { vertical: "Education", subsegment: "Universidades" };
  }
  if (/(?:escola|col[eé]gio|k-12|ensino b[aá]sico)/i.test(combined)) {
    return { vertical: "Education", subsegment: "Ensino básico/K-12" };
  }
  if (/(?:educa[cç][aã]o|treinamento|curso|edtech)/i.test(combined)) {
    return {
      vertical: "Education",
      subsegment: "Treinamento técnico e profissional",
    };
  }
  if (/(?:hotel|turismo|resort|viagem|hospitality|pousada|cia a[eé]rea|passagens)/i.test(combined)) {
    return { vertical: "Hospitality", subsegment: "Hotelaria e turismo" };
  }
  if (/(?:streaming|ott|video|v[ií]deo|broadcast|transmiss[aã]o)/i.test(combined)) {
    return { vertical: "Video Media", subsegment: "OTT" };
  }
  // CNAE descriptions use "Comércio varejista/atacadista de ...", not "varejo".
  if (/(?:varejo|varejist|e-commerce|ecommerce|loja|marketplace|retail|atacado|atacadist|supermercado|hipermercado|moda|vestu[aá]rio|compras)/i.test(combined)) {
    return { vertical: "Retail", subsegment: "Varejo e e-commerce" };
  }
  return null;
}

/** Registry size classes (Receita Federal "porte") that are outside the ICP. */
export function isBelowIcpCompanySize(porte: string | null | undefined) {
  const value = normalizeName(porte ?? "");
  return /^(?:me|epp|micro empresa|microempresa|empresa de pequeno porte|mei)$/.test(value);
}

/**
 * Search results are evidence leads, never company identities.
 * Require a registry-confirmed active CNPJ tied to the institution's own
 * landing page. Unverified domains, press articles and job listings are skipped.
 */
export function extractDeterministicCandidates(
  results: SearchResult[],
  criteria: string | undefined,
  inventory: CompanyInventoryItem[],
  registry: ReadonlyMap<string, BrasilApiCnpjData> = new Map(),
): AnalyzedCompany[] {
  const known = inventory.flatMap((item) =>
    [item.name, item.tradeName, ...item.aliases]
      .filter((name): name is string => Boolean(name))
      .map((name) => ({ name, domain: item.domain })),
  );
  const candidates: AnalyzedCompany[] = [];
  const blockedTitle = /^(?:login|entrar|cadastro|vaga\b|vagas\b|cep\b|estudo\b|pesquisa\b|artigo\b|not[ií]cia\b|ranking\b|lista\b|\d+\s+(?:sinais|dicas|comportamentos))/i;
  const institutionalPath = /^\/(?:quem-somos|sobre(?:-nos)?|institucional|a-empresa|about(?:-us)?|empresa|contato)?\/?$/i;
  for (const result of results) {
    if (candidates.length >= 10) break;
    let source: URL;
    try { source = new URL(result.url); } catch { continue; }
    if (source.protocol !== "https:" || !institutionalPath.test(source.pathname) || source.search || blockedTitle.test(result.title.trim())) continue;
    const domain = normalizeDomain(source.hostname);
    // Do not infer a registrable domain by stripping arbitrary subdomains.
    if (!/^[a-z0-9-]+\.(?:(?:com|org|edu|net)\.br|com|org|net)$/i.test(domain)) continue;
    if ([...ignoredDiscoveryDomains].some((host) => domain === host || domain.endsWith("." + host))) continue;
    const ids = extractCnpjsFromText(result.title + " " + result.content);
    if (ids.length !== 1) continue;
    const record = registry.get(ids[0]);
    if (!record || record.cnpj !== ids[0] || !/^ativa$/i.test(record.situacaoCadastral.trim())) continue;
    const name = record.nomeFantasia || record.razaoSocial;
    const title = " " + normalizeName(result.title) + " ";
    const matchesIdentity = [record.nomeFantasia, record.razaoSocial].some((value) => {
      const normalized = normalizeName(value);
      return normalized.length >= 4 && title.includes(" " + normalized + " ");
    });
    if (!matchesIdentity || !record.cnaeFiscalDescricao || !record.municipio || !record.uf) continue;
    // ICP: micro and small companies (ME/EPP) have no budget for enterprise security.
    if (isBelowIcpCompanySize(record.porte)) continue;
    const classification = inferVerticalAndSubsegment(record.cnaeFiscalDescricao);
    if (!classification) continue;
    const { vertical, subsegment } = classification;
    if (findDuplicate({ name, domain }, known).duplicate) continue;
    const registryUrl = "https://brasilapi.com.br/api/cnpj/v1/" + record.cnpj;
    const registryClaim = ("CNPJ " + record.cnpj + " ativo. Razão social: " + record.razaoSocial + ". Atividade: " + record.cnaeFiscalDescricao + ". Sede: " + record.municipio + ", " + record.uf + ", Brasil.").slice(0, 500);
    const candidate = {
      name: name.slice(0, 200),
      tradeName: record.nomeFantasia.slice(0, 200),
      domain, vertical, subsegment,
      coreBusiness: record.cnaeFiscalDescricao.padEnd(20, " ").slice(0, 600),
      classificationReason: ("Classificação preliminar baseada no CNAE informado no cadastro CNPJ: " + record.cnaeFiscalDescricao).slice(0, 600),
      classificationSourceUrl: registryUrl,
      operatesInBrazil: true as const,
      brazilOperationEvidence: registryClaim,
      brazilOperationSourceUrl: registryUrl,
      city: record.municipio, state: record.uf, country: "Brasil",
      size: record.porte || "Não informado", employees: "Não informado", linkedinUrl: "",
      criteriaMatch: "uncertain" as const,
      criteriaReason: "Identidade cadastral confirmada; aderência comercial e capacidade de compra ainda precisam de evidências.",
      criteriaConfidence: 0,
      description: registryClaim,
      solution: "WAAP" as const,
      apiScore: 0, waapScore: 0, guardicoreScore: 0,
      breakdown: { verticalFit: 0, sizeComplexity: 0, digitalPresence: 0, transactionalChannels: 0, recentSignals: 0, solutionFit: 0, evidenceQuality: 0 },
      recommendation: "Aguardar evidências comerciais e avaliação ICP antes de iniciar prospecção.",
      evidence: [
        { criterion: null, quote: registryClaim, publishedAt: null, headcount: null, kind: "fact" as const, content: registryClaim, sourceUrl: registryUrl },
      ],
      titles: [],
      navigatorQuery: '"' + name.slice(0, 180) + '" (CISO OR CTO OR "Segurança da Informação") Brasil',
      tags: ["identidade-cadastral", "revisao-icp"],
    };
    if (isForbiddenSectorCompany(candidate).forbidden) continue;
    // Never claim that an arbitrary free-text criterion is satisfied.
    if (criteria && !normalizeName(criteria).includes(normalizeName(name)) &&
        !normalizeName(record.cnaeFiscalDescricao).split(" ").some((word) => word.length >= 5 && normalizeName(criteria).split(" ").includes(word))) continue;
    const parsed = analyzedCompanySchema.safeParse(candidate);
    if (parsed.success) {
      candidates.push(parsed.data);
      known.push({ name, domain });
    }
  }
  return candidates;
}

export async function runDailyResearch(
  date: string,
  demo = false,
  kind = "daily",
  criteria?: string,
  runIdOverride?: string,
  forceRefresh = false,
) {
  const lockKey = runIdOverride ?? `${date}:${kind}`;
  if (running.has(lockKey))
    return { status: "duplicate" as const, date, created: 0 };
  running.add(lockKey);
  const started = Date.now();
  let activeRunId = runIdOverride;
  let activeStageId: string | undefined;
  try {
    if (demo)
      return {
        status: "completed" as const,
        date,
        created: Math.min(30, demoCompanies.length),
        durationMs: Date.now() - started,
        provider: "demo",
        estimatedCost: 0,
        companies: demoCompanies,
      };

    if (!env.DATABASE_URL)
      throw new Error("DATABASE_URL ausente; pesquisa real não executada");
    const db = getDb();
    const aiProviders = configuredAiProviders();
    // Free-only: deterministic extraction is the primary analysis path.
    const searchProvider = new MultiSearchProvider();
    const selectedAi = aiProviders[0] || {
      provider: { name: "deterministic" },
      model: "local-rules-v1",
    };
    const providerName = `${searchProvider.name}+${selectedAi.provider.name}`;

    const [existing] = activeRunId
      ? await db
          .select({ id: researchRuns.id, status: researchRuns.status })
          .from(researchRuns)
          .where(eq(researchRuns.id, activeRunId))
          .limit(1)
      : await db
          .select({ id: researchRuns.id, status: researchRuns.status })
          .from(researchRuns)
          .where(
            and(eq(researchRuns.runDate, date), eq(researchRuns.kind, kind)),
          )
          .limit(1);
    if (existing?.status === "completed")
      return { status: "duplicate" as const, date, created: 0 };

    let runId = existing?.id;
    if (runId) {
      await db
        .update(researchRuns)
        .set({
          status: "running",
          provider: providerName,
          model: selectedAi.model,
          errors: [],
          completedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(researchRuns.id, runId));
    } else {
      const [run] = await db
        .insert(researchRuns)
        .values({
          runDate: date,
          kind,
          status: "running",
          provider: providerName,
          model: selectedAi.model,
        })
        .returning({ id: researchRuns.id });
      runId = run.id;
    }
    activeRunId = runId;
    await updateResearchRunMetadata(runId, {
      criteria,
      stage: "searching",
      progress: 20,
    });
    researchLog("info", "research_stage_started", {
      runId,
      kind,
      stage: "searching",
    });
    const searchStage = await startResearchStage({
      researchRunId: runId,
      stage: "DISCOVERY_SEARCH",
      provider: searchProvider.name,
      payload: { criteria, forceRefresh },
    });
    activeStageId = searchStage.id;

    const activeVerticalRows = criteria
      ? []
      : await db
          .select({ name: verticals.name })
          .from(verticals)
          .where(eq(verticals.active, true));

    const activeVerticalNames = activeVerticalRows.map((item) => item.name);

    const queries = Array.from(
      new Set([
        ...buildB2BTargetedQueries(criteria),
        ...buildSearchQueries(criteria, activeVerticalNames),
      ]),
    ).slice(0, 8);
    const searches: PromiseSettledResult<SearchResult[]>[] = [];
    for (let offset = 0; offset < queries.length; offset += 4) {
      const batch = queries.slice(offset, offset + 4);
      searches.push(
        ...(await Promise.allSettled(
          batch.map((query) =>
            searchWithCache(searchProvider, query, 14, forceRefresh),
          ),
        )),
      );
    }
    const errors = searches
      .filter(
        (item): item is PromiseRejectedResult => item.status === "rejected",
      )
      .map((item) => String(item.reason));
    const uniqueResults = mergeSearchResults(
      searches
        .filter(
          (item): item is PromiseFulfilledResult<SearchResult[]> =>
            item.status === "fulfilled",
        )
        .map((item) => item.value),
    ).map(sanitizeSearchResult);

    // Verify actual CNPJs found in source content; never derive a name or domain from a headline.
    const detectedCnpjs = Array.from(new Set(uniqueResults.flatMap((result) =>
      extractCnpjsFromText(result.title + " " + result.content),
    ))).slice(0, 3);
    const registry = new Map<string, BrasilApiCnpjData>();
    const cnpjRecords = await Promise.all(detectedCnpjs.map(fetchBrasilApiCnpj));
    for (const record of cnpjRecords) {
      if (!record || !/^ativa$/i.test(record.situacaoCadastral.trim())) continue;
      registry.set(record.cnpj, record);
      const registryClaim = ("CNPJ " + record.cnpj + " ativo. Razão social: " + record.razaoSocial + ". Atividade: " + record.cnaeFiscalDescricao + ". Sede: " + record.municipio + ", " + record.uf + ", Brasil.").slice(0, 500);
      uniqueResults.push({
        title: record.razaoSocial,
        url: "https://brasilapi.com.br/api/cnpj/v1/" + record.cnpj,
        content: registryClaim,
        provider: "brasilapi-cnpj",
      });
    }

    if (!uniqueResults.length) {
      await db.update(researchRuns).set({ searchCount: queries.length }).where(eq(researchRuns.id, runId));
      throw new Error("Busca pública sem fontes. " + errors.join(" | ").slice(0, 600));
    }
    await completeResearchStage(searchStage.id, {
      outputReference: `sources:${uniqueResults.length}`,
      metadata: {
        queryCount: queries.length,
        sourceCount: uniqueResults.length,
        errors,
      },
    });
    activeStageId = undefined;
    if (env.RESEARCH_DEBUG === "true")
      researchLog("info", "research_debug_sources", {
        runId,
        queries,
        sources: uniqueResults.map((result) => ({
          url: result.url,
          provider: result.provider,
          publishedAt: result.publishedAt,
        })),
        rejectedSearches: errors,
      });

    await updateResearchRunMetadata(runId, {
      stage: "analyzing",
      progress: 55,
    });
    let candidates: import("@/lib/domain").AnalyzedCompany[] = [];
    const providerErrors: string[] = [];
    const inventory = await listCompanyInventory();
    const analysisStage = await startResearchStage({
      researchRunId: runId,
      stage: "AI_ANALYSIS",
      provider: selectedAi.provider.name,
      payload: { sourceCount: uniqueResults.length, criteria },
    });
    activeStageId = analysisStage.id;

    if (aiProviders.length > 0) {
      for (const ai of aiProviders) {
        try {
          const res = await ai.provider.analyzeBatch(
            uniqueResults,
            criteria,
            inventory,
          );
          if (res && res.length > 0) {
            candidates = res;
            break;
          }
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          providerErrors.push(`${ai.provider.name}: ${message}`);
          researchLog("error", "research_provider_failed", {
            runId,
            provider: ai.provider.name,
            error: message,
          });
        }
      }
    }

    if (candidates.length === 0) {
      candidates = extractDeterministicCandidates(
        uniqueResults,
        criteria,
        inventory,
        registry,
      );
      if (candidates.length > 0) {
        researchLog("info", "research_deterministic_fallback_extracted", {
          runId,
          extractedCount: candidates.length,
          providerErrors,
        });
      }
    }

    if (
      candidates.length === 0 &&
      aiProviders.length > 0 &&
      providerErrors.length === aiProviders.length
    ) {
      throw new Error(
        `Todos os provedores de IA falharam: ${providerErrors.join(" | ")}`,
      );
    }

    if (candidates.length === 0)
      researchLog("info", "research_no_evidence_backed_candidates", {
        runId,
        sourceCount: uniqueResults.length,
        providerErrors,
      });
    const estimatedInputTokens = Math.ceil(
      uniqueResults.reduce(
        (total, result) => total + result.title.length + result.content.length,
        0,
      ) / 4,
    );
    const estimatedOutputTokens = Math.ceil(
      JSON.stringify(candidates).length / 4,
    );
    await completeResearchStage(analysisStage.id, {
      outputReference: `candidates:${candidates.length}`,
      inputTokens: estimatedInputTokens,
      outputTokens: estimatedOutputTokens,
      metadata: {
        estimationMethod: "characters-divided-by-four",
        providerErrors,
      },
    });
    activeStageId = undefined;

    await updateResearchRunMetadata(runId, {
      stage: "persisting",
      progress: 85,
    });
    const persistenceStage = await startResearchStage({
      researchRunId: runId,
      stage: "PERSIST_AND_ENRICH",
      payload: { candidates: candidates.length },
    });
    activeStageId = persistenceStage.id;
    const persisted = await persistAnalyzedCompanies(
      candidates,
      uniqueResults,
      runId,
      criteria,
    );
    await completeResearchStage(persistenceStage.id, {
      outputReference: `companies:${persisted.created}`,
      metadata: persisted,
    });
    activeStageId = undefined;
    // Autonomous ARGUS runs must feed the daily queue just like the legacy "daily" cron.
    const queued = isAutonomousDiscoveryKind(kind) ? await buildDailyLeadQueue(date) : 0;
    const durationMs = Date.now() - started;
    await db
      .update(researchRuns)
      .set({
        status: "completed",
        provider: providerName,
        model: selectedAi.model,
        searchCount: queries.length,
        inputTokens: estimatedInputTokens,
        outputTokens: estimatedOutputTokens,
        durationMs,
        foundCount: persisted.created,
        duplicateCount: persisted.duplicateCount,
        errors: [...errors, ...providerErrors],
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(researchRuns.id, runId));
    await updateResearchRunMetadata(runId, {
      criteria,
      stage: "completed",
      progress: 100,
    });
    researchLog("info", "research_completed", {
      runId,
      kind,
      durationMs,
      created: persisted.created,
      duplicateCount: persisted.duplicateCount,
      queued,
      provider: providerName,
    });
    return {
      status: "completed" as const,
      date,
      created: persisted.created,
      duplicateCount: persisted.duplicateCount,
      durationMs,
      provider: providerName,
      estimatedCost: 0,
      errors: [...errors, ...providerErrors],
      qualificationResults: persisted.qualificationResults,
      companies: await listCompanies(),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    researchLog("error", "research_failed", {
      runId: activeRunId,
      date,
      kind,
      error: message,
      durationMs: Date.now() - started,
    });
    const db = env.DATABASE_URL ? getDb() : null;
    if (activeStageId) await failResearchStage(activeStageId, error);
    if (db)
      await db
        .update(researchRuns)
        .set({
          status: "failed",
          durationMs: Date.now() - started,
          errors: [message],
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          activeRunId
            ? eq(researchRuns.id, activeRunId)
            : and(eq(researchRuns.runDate, date), eq(researchRuns.kind, kind)),
        );
    if (activeRunId)
      await updateResearchRunMetadata(activeRunId, {
        criteria,
        stage: "failed",
        progress: 100,
      });
    throw error;
  } finally {
    running.delete(lockKey);
  }
}
