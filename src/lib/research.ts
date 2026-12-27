import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { researchRuns, verticals } from "@/db/schema";
import {
  buildB2BTargetedQueries,
  extractCnpjsFromText,
  fetchBrasilApiCnpj,
  parseDirectoryOrLinkedInSource,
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
  hasBrazilOperationEvidence,
  isForbiddenSectorCompany,
  normalizeDomain,
  normalizeName,
  verticalNames,
  verticalTaxonomy,
  type AnalyzedCompany,
} from "@/lib/domain";
import {
  registrableDomain,
  rejectNonCompanySource,
  resolveCompanyName,
} from "@/lib/discovery-source-filter";
import { env } from "@/lib/env";
import { sanitizeSearchResult } from "@/lib/external-content";
import { configuredAiProviders } from "@/lib/providers/ai-chain";
import { MultiSearchProvider } from "@/lib/providers/multi-search";
import type {
  CompanyInventoryItem,
  SearchResult,
} from "@/lib/providers/types";
import { searchWithCache } from "@/lib/research-cache";
import {
  summarizePreviousCompanyResearch,
  updateResearchRunMetadata,
} from "@/lib/research-run-repository";
import {
  completeResearchStage,
  failResearchStage,
  startResearchStage,
} from "@/lib/research-stage-repository";
import { PLANNED_SEARCHES, recordRunSearches } from "@/lib/search-quota";
import { safeCompareSecrets } from "@/lib/security";

const running = new Set<string>();

/** Limite de buscas por rodada (cota gratuita dos provedores). */
const maxQueriesPerRun = PLANNED_SEARCHES.companies;

export function cronAuthorized(header: string | null, secret?: string) {
  if (!secret || !header) return false;
  return safeCompareSecrets(header, `Bearer ${secret}`);
}

/**
 * Regiões usadas para variar as buscas a cada rodada. A primeira entrada é
 * vazia: a busca nacional continua fazendo parte do ciclo.
 */
export const searchRegions = [
  "",
  "São Paulo",
  "Rio de Janeiro",
  "Minas Gerais",
  "Rio Grande do Sul",
  "Paraná",
  "Santa Catarina",
  "Bahia",
  "Pernambuco",
  "Ceará",
  "Goiás",
  "Distrito Federal",
  "Espírito Santo",
] as const;

const verticalNegativeFilter =
  '-banco -fintech -pagamento -adquirente -maquininha -telecom -operadora -ISP -"consultoria de TI" -"serviços gerenciados de TI" -"empresa de tecnologia" -"software house"';

const verticalQueryTiers: Array<(base: string, year: number) => string> = [
  // Tier 1: Crescimento recente
  (base, year) =>
    `${base} empresas "série A" OR "série B" OR "aporte" OR "funding" ${year} ${verticalNegativeFilter}`,
  // Tier 2: Infraestrutura digital
  (base, year) =>
    `${base} empresas "transformação digital" OR "APIs" OR "cloud-native" OR "cloud computing" ${year} ${verticalNegativeFilter}`,
  // Tier 3: Segurança focada
  (base, year) =>
    `${base} "segurança da informação" OR "CISO" OR "AppSec" OR "DevSecOps" vagas ${year} ${verticalNegativeFilter}`,
  // Tier 4: Vagas técnicas
  (base, year) =>
    `site:linkedin.com/jobs ${base} "DevOps" OR "SRE" OR "segurança" OR "engineer" ${year} ${verticalNegativeFilter}`,
  // Tier 5: Notícias e expansão
  (base, year) =>
    `${base} "abriu filial" OR "inaugurou" OR "expansão" OR "novo escritório" notícias ${year} ${verticalNegativeFilter}`,
  // Tier 6: Canais digitais
  (base) =>
    `${base} site:.com.br plataforma digital e-commerce portal clientes ${verticalNegativeFilter}`,
];

const criteriaQueryTemplates: Array<
  (requested: string, year: number) => string
> = [
  (requested) =>
    `${requested} empresas com operação no Brasil número de funcionários integrantes`,
  (requested) =>
    `${requested} investimento cloud inteligência artificial transformação digital site oficial`,
  (requested) =>
    `${requested} empresas brasileiras site:.com.br plataforma digital e-commerce APIs`,
  (requested) => `${requested} Brasil site:linkedin.com/company`,
  (requested, year) =>
    `${requested} Brasil vagas expansão fusão novos contratos ${year}`,
  (requested) => `${requested} grandes empresas brasileiras site oficial`,
  (requested, year) =>
    `${requested} maiores empresas do Brasil ranking ${year}`,
  (requested, year) =>
    `${requested} Brasil "segurança da informação" OR "CISO" OR "DevSecOps" vagas ${year}`,
  (requested, year) =>
    `${requested} Brasil "nova unidade" OR "novo centro de distribuição" OR "inaugura" notícias ${year}`,
  (requested) =>
    `${requested} Brasil "migração para nuvem" OR "transformação digital" case cliente`,
];

/** Número de buscas de uma rodada com critério informado. */
export const criteriaQueriesPerRun = 5;

function verticalSearchFocuses(vertical: string): string[] {
  if (!(vertical in verticalTaxonomy)) return [vertical];
  const subverticals = verticalTaxonomy[
    vertical as keyof typeof verticalTaxonomy
  ] as readonly string[];
  // Primeiro a vertical inteira (todas as subverticais), depois cada uma.
  return [
    `${vertical} (${subverticals.join(" OR ")})`,
    ...(subverticals.length > 1
      ? subverticals.map((subvertical) => `${vertical} (${subvertical})`)
      : []),
  ];
}

export type SearchQueryOptions = {
  /**
   * Quantas rodadas iguais já aconteceram. Cada valor gera um conjunto
   * diferente de buscas, para que rodadas seguidas não repitam as mesmas.
   */
  rotation?: number;
  /** Quantas buscas devolver. */
  limit?: number;
};

export function buildSearchQueries(
  criteria?: string,
  activeVerticals: readonly string[] = verticalNames,
  options: SearchQueryOptions = {},
) {
  const requested = criteria?.trim();
  const year = new Date().getFullYear();
  const rotation = Math.max(0, Math.floor(options.rotation ?? 0));

  if (requested) {
    const limit = Math.min(
      options.limit ?? criteriaQueriesPerRun,
      criteriaQueryTemplates.length,
    );
    // Percorre os modelos de busca; a cada volta completa muda a região.
    return Array.from({ length: limit }, (_, index) => {
      const position = rotation * limit + index;
      const template =
        criteriaQueryTemplates[position % criteriaQueryTemplates.length];
      const lap = Math.floor(position / criteriaQueryTemplates.length);
      const region = searchRegions[lap % searchRegions.length];
      return `${template(requested, year)}${region ? ` ${region}` : ""}`;
    });
  }

  const verticalsToSearch = activeVerticals;
  if (!verticalsToSearch.length) return [];
  const limit =
    options.limit ?? verticalsToSearch.length * verticalQueryTiers.length;
  const queries: string[] = [];
  // As verticais se alternam busca a busca, então todas as verticais ativas
  // entram no ciclo. A cada volta muda o ângulo (tier), o foco (subvertical)
  // e a região, e cada rodada continua de onde a anterior parou.
  for (let index = 0; index < limit; index += 1) {
    const position = rotation * limit + index;
    const vertical = verticalsToSearch[position % verticalsToSearch.length];
    const lap = Math.floor(position / verticalsToSearch.length);
    const focuses = verticalSearchFocuses(vertical);
    const focus =
      focuses[Math.floor(lap / verticalQueryTiers.length) % focuses.length];
    const region = searchRegions[lap % searchRegions.length];
    const tier = verticalQueryTiers[lap % verticalQueryTiers.length];
    const base = `empresas com operação no Brasil ${focus}${region ? ` em ${region}` : ""}`;
    queries.push(tier(base, year));
  }
  return Array.from(new Set(queries));
}

/**
 * A memória de 24 h das buscas só ajuda quando a rodada anterior rendeu
 * empresas. Se a última rodada igual não trouxe nenhuma nova, busca de novo.
 */
export function shouldBypassSearchCache(input: {
  forceRefresh: boolean;
  previousFoundCount?: number | null;
}) {
  if (input.forceRefresh) return true;
  return input.previousFoundCount === 0;
}

type KnownCompanyIndex = {
  byDomain: Map<string, string>;
  byName: Map<string, string>;
};

function inventoryKey(item: CompanyInventoryItem) {
  const domain = normalizeDomain(item.domain);
  return domain
    ? registrableDomain(domain)
    : `nome:${normalizeName(item.name)}`;
}

function indexKnownCompanies(
  inventory: CompanyInventoryItem[],
): KnownCompanyIndex {
  const byDomain = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const item of inventory) {
    const key = inventoryKey(item);
    const domain = normalizeDomain(item.domain);
    if (domain) byDomain.set(registrableDomain(domain), key);
    for (const name of [item.name, item.tradeName, ...item.aliases]) {
      const normalized = name ? normalizeName(name) : "";
      if (normalized.length >= 3) byName.set(normalized, key);
    }
  }
  return { byDomain, byName };
}

function matchKnownCompany(
  index: KnownCompanyIndex,
  candidate: { name?: string; domain?: string },
) {
  const domain = normalizeDomain(candidate.domain ?? "");
  if (domain) {
    const key = index.byDomain.get(registrableDomain(domain));
    if (key) return key;
  }
  const name = normalizeName(candidate.name ?? "");
  return name.length >= 3 ? index.byName.get(name) : undefined;
}

/**
 * Empresas já cadastradas que apareceram nas fontes da rodada. A análise as
 * descarta antes de contar, então elas entram aqui como repetidas.
 */
export function findKnownCompaniesInSources(
  results: SearchResult[],
  inventory: CompanyInventoryItem[],
): Set<string> {
  const index = indexKnownCompanies(inventory);
  const found = new Set<string>();
  for (const result of results) {
    const directory = parseDirectoryOrLinkedInSource(result);
    const key = directory
      ? matchKnownCompany(index, {
          name: directory.companyName,
          domain: directory.inferredDomain,
        })
      : isIgnoredDiscoveryDomain(normalizeDomain(result.url))
        ? undefined
        : matchKnownCompany(index, { domain: result.url });
    if (key) found.add(key);
  }
  return found;
}

/**
 * Repetidas da rodada, cada empresa uma vez: empresas já cadastradas que
 * apareceram nas fontes ou que a análise sugeriu, e empresas que a análise
 * sugeriu mais de uma vez na mesma rodada.
 */
export function countRepeatedCompanies(input: {
  results: SearchResult[];
  candidates: Array<{ name: string; domain: string }>;
  inventory: CompanyInventoryItem[];
}) {
  const repeated = findKnownCompaniesInSources(input.results, input.inventory);
  const index = indexKnownCompanies(input.inventory);
  const batch = indexKnownCompanies([]);
  for (const candidate of input.candidates) {
    const known = matchKnownCompany(index, candidate);
    if (known) {
      repeated.add(known);
      continue;
    }
    const item = { name: candidate.name, domain: candidate.domain, aliases: [] };
    const earlier = matchKnownCompany(batch, candidate);
    if (earlier) {
      repeated.add(earlier);
      continue;
    }
    const key = inventoryKey(item);
    const domain = normalizeDomain(item.domain);
    if (domain) batch.byDomain.set(registrableDomain(domain), key);
    const name = normalizeName(item.name);
    if (name.length >= 3) batch.byName.set(name, key);
  }
  return repeated.size;
}

/**
 * Buscas em LinkedIn e diretórios para um critério em texto livre também
 * mudam de região a cada rodada. Um LinkedIn ou CNPJ colado no critério
 * identifica uma empresa só, então essas buscas ficam como estão.
 */
export function rotateB2BQueries(
  queries: string[],
  criteria: string | undefined,
  rotation: number,
) {
  const requested = criteria?.trim() ?? "";
  if (
    !queries.length ||
    /linkedin\.com\/company\//i.test(requested) ||
    extractCnpjsFromText(requested).length > 0
  )
    return queries;
  const region =
    searchRegions[Math.max(0, Math.floor(rotation)) % searchRegions.length];
  return region ? queries.map((query) => `${query} ${region}`) : queries;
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

type VerticalName = (typeof verticalNames)[number];
type SubsegmentName = (typeof verticalTaxonomy)[VerticalName][number];

/**
 * Setor a partir do texto da fonte. Retorna null quando a fonte não descreve
 * a atividade da empresa: sem evidência, não há setor.
 */
export function inferVerticalAndSubsegment(
  text: string,
): { vertical: VerticalName; subsegment: SubsegmentName } | null {
  const combined = text.toLowerCase();
  if (/(?:escrit[oó]rio de advocacia|advogados associados|sociedade de advogados|servi[cç]os jur[ií]dicos)/i.test(combined)) {
    return {
      vertical: "Business Services",
      subsegment: "Escritórios de advocacia e serviços jurídicos",
    };
  }
  if (/(?:ag[eê]ncia de (?:publicidade|marketing|comunica[cç][aã]o|propaganda)|publicidade e propaganda)/i.test(combined)) {
    return {
      vertical: "Business Services",
      subsegment: "Agências de publicidade e marketing",
    };
  }
  if (/(?:\blog[ií]stica\b|transportadora|\bfrete\b|supply chain|armazenagem|operador log[ií]stico|gest[aã]o de frota)/i.test(combined)) {
    return {
      vertical: "Business Services",
      subsegment: "Logística",
    };
  }
  if (/(?:universidade|faculdade|ensino superior|centro universit[aá]rio)/i.test(combined)) {
    return { vertical: "Education", subsegment: "Universidades" };
  }
  if (/(?:\bescola\b|\bcol[eé]gio\b|k-12|ensino b[aá]sico|ensino fundamental|ensino m[eé]dio)/i.test(combined)) {
    return { vertical: "Education", subsegment: "Ensino básico/K-12" };
  }
  if (/(?:\bedtech\b|treinamento corporativo|cursos profissionalizantes|escola t[eé]cnica)/i.test(combined)) {
    return {
      vertical: "Education",
      subsegment: "Treinamento técnico e profissional",
    };
  }
  if (/(?:\bhotel\b|\bhot[eé]is\b|\bresort\b|\bpousada\b|ag[eê]ncia de (?:viagens|turismo)|companhia a[eé]rea|\bcia a[eé]rea\b)/i.test(combined)) {
    return { vertical: "Hospitality", subsegment: "Hotelaria e turismo" };
  }
  if (/(?:\bstreaming\b|\bott\b|\bbroadcast(?:er|ing)?\b|\bemissora\b|canal de tv|plataforma de v[ií]deo)/i.test(combined)) {
    return { vertical: "Video Media", subsegment: "OTT" };
  }
  if (/(?:\bvarejo\b|\bvarejista\b|\be-?commerce\b|loja virtual|lojas f[ií]sicas|\bmarketplace\b|\bretail\b|\batacado\b|\batacadista\b|supermercados?)/i.test(combined)) {
    return { vertical: "Retail", subsegment: "Varejo e e-commerce" };
  }
  return null;
}

const brazilianStateByCity: Array<[RegExp, string, string]> = [
  [/\bs[aã]o paulo\b/i, "São Paulo", "SP"],
  [/\brio de janeiro\b/i, "Rio de Janeiro", "RJ"],
  [/\bbelo horizonte\b/i, "Belo Horizonte", "MG"],
  [/\bporto alegre\b/i, "Porto Alegre", "RS"],
  [/\bcuritiba\b/i, "Curitiba", "PR"],
  [/\brecife\b/i, "Recife", "PE"],
  [/\bsalvador\b/i, "Salvador", "BA"],
  [/\bfortaleza\b/i, "Fortaleza", "CE"],
  [/\bbras[ií]lia\b/i, "Brasília", "DF"],
  [/\bflorian[oó]polis\b/i, "Florianópolis", "SC"],
  [/\bcampinas\b/i, "Campinas", "SP"],
  [/\bgoi[aâ]nia\b/i, "Goiânia", "GO"],
  [/\bmanaus\b/i, "Manaus", "AM"],
  [/\bbarueri\b/i, "Barueri", "SP"],
  [/\bjoinville\b/i, "Joinville", "SC"],
];

function detectCityFromText(text: string): { city: string; state: string } {
  for (const [pattern, city, state] of brazilianStateByCity) {
    if (pattern.test(text)) return { city, state };
  }
  return { city: "", state: "" };
}

function isIgnoredDiscoveryDomain(domain: string) {
  if (!domain) return true;
  for (const ignored of ignoredDiscoveryDomains) {
    if (domain === ignored || domain.endsWith(`.${ignored}`)) return true;
  }
  return false;
}

export function extractDeterministicCandidates(
  results: SearchResult[],
  criteria: string | undefined,
  inventory: CompanyInventoryItem[],
): AnalyzedCompany[] {
  const known = inventory.flatMap((item) =>
    [item.name, item.tradeName, ...item.aliases]
      .filter((name): name is string => Boolean(name))
      .map((name) => ({ name, domain: item.domain })),
  );
  const candidates: AnalyzedCompany[] = [];

  for (const result of results) {
    if (candidates.length >= 10) break;
    const rawDomain = normalizeDomain(result.url);
    if (!rawDomain) continue;

    let companyName = "";
    let companyDomain = "";
    let linkedinUrl = "";
    let detectedEmployees = "";
    let detectedCity = "";
    let detectedState = "";

    const dirOrLinkedIn = parseDirectoryOrLinkedInSource(result);

    if (dirOrLinkedIn) {
      companyName = dirOrLinkedIn.companyName;
      companyDomain = dirOrLinkedIn.inferredDomain;
      linkedinUrl = dirOrLinkedIn.linkedinUrl;
      detectedEmployees = dirOrLinkedIn.employees;
      const located = dirOrLinkedIn.city
        ? { city: dirOrLinkedIn.city, state: dirOrLinkedIn.state }
        : detectCityFromText(`${result.title} ${result.content}`);
      detectedCity = located.city;
      detectedState = located.state;
    } else {
      const isIgnored = Array.from(ignoredDiscoveryDomains).some(
        (ignored) =>
          rawDomain === ignored || rawDomain.endsWith(`.${ignored}`),
      );
      if (isIgnored) continue;
      if (rejectNonCompanySource(result)) continue;
      // Nome só quando o domínio ou um sufixo societário o confirma;
      // o título da página nunca vira nome de empresa.
      const confirmedName = resolveCompanyName(result.title, rawDomain);
      if (!confirmedName) continue;
      companyName = confirmedName;
      companyDomain = registrableDomain(rawDomain);
      const located = detectCityFromText(`${result.title} ${result.content}`);
      detectedCity = located.city;
      detectedState = located.state;
    }

    if (!companyName || companyName.length < 2 || !companyDomain) continue;
    if (findDuplicate({ name: companyName, domain: companyDomain }, known).duplicate) {
      continue;
    }

    const combinedText = `${result.title} ${result.content}`;
    const sector = inferVerticalAndSubsegment(combinedText);
    // Sem atividade descrita na fonte, não há como atribuir setor.
    if (!sector) continue;
    const { vertical, subsegment } = sector;
    const coreBusiness = `Operação corporativa em ${vertical} (${subsegment}): ${result.title.slice(0, 180)}.`;
    const description = `${companyName} atua no mercado brasileiro no segmento de ${subsegment}. ${result.content.slice(0, 280)}`.slice(
      0,
      750,
    );
    const classificationReason = `Classificada em ${vertical} / ${subsegment} com base na atividade descrita na fonte pública (${result.title.slice(0, 120)}).`;
    const brazilOperationEvidence = `Atuação comercial e presença operacional no Brasil verificada na fonte pública (${companyDomain}).`;

    if (
      isForbiddenSectorCompany({
        name: companyName,
        tradeName: companyName,
        domain: companyDomain,
        coreBusiness,
        description,
        classificationReason,
      }).forbidden
    ) {
      continue;
    }

    if (
      !hasBrazilOperationEvidence(
        {
          operatesInBrazil: true,
          country: "Brasil",
          brazilOperationEvidence,
        },
        result,
      )
    ) {
      continue;
    }

    const literalQuote =
      result.content.trim().length >= 30
        ? result.content.trim().slice(0, 350)
        : null;

    const candidateObj = {
      name: companyName.slice(0, 200),
      tradeName: companyName.slice(0, 200),
      domain: companyDomain,
      vertical,
      subsegment,
      coreBusiness: coreBusiness.slice(0, 600),
      classificationReason: classificationReason.slice(0, 600),
      classificationSourceUrl: result.url,
      operatesInBrazil: true as const,
      brazilOperationEvidence: brazilOperationEvidence.slice(0, 600),
      brazilOperationSourceUrl: result.url,
      city: detectedCity,
      state: detectedState,
      country: "Brasil",
      size: "Não comprovado",
      employees: detectedEmployees,
      linkedinUrl,
      criteriaMatch: "compatible" as const,
      criteriaReason: criteria
        ? `Compatível com o critério pesquisado (${criteria.slice(0, 120)}).`
        : "Compatível com as verticais prioritárias no Brasil.",
      criteriaConfidence: 80,
      description,
      solution: "WAAP" as const,
      // Extração por regras não mede porte nem sinais: a nota começa em zero
      // e só sobe com evidência verificada na qualificação.
      apiScore: 0,
      waapScore: 0,
      guardicoreScore: 0,
      breakdown: {
        verticalFit: 0,
        sizeComplexity: 0,
        digitalPresence: 0,
        transactionalChannels: 0,
        recentSignals: 0,
        solutionFit: 0,
        evidenceQuality: 0,
      },
      recommendation:
        "Iniciar prospecção consultiva com foco em proteção de aplicações web, APIs expostas e microssegmentação.",
      evidence: [
        {
          criterion: null,
          quote: literalQuote,
          publishedAt: result.publishedAt ?? null,
          headcount: null,
          kind: "fact" as const,
          content:
            result.content.trim().slice(0, 500) ||
            `${companyName} identificada com operação ativa no Brasil.`,
          sourceUrl: result.url,
        },
      ],
      titles: ["CISO", "CTO", "Head de Infraestrutura e Segurança"],
      navigatorQuery: `"${companyName}" (CISO OR CTO OR "Segurança da Informação" OR Infraestrutura) Brasil`,
      tags: ["brasil", vertical.toLowerCase().replace(/\s+/g, "-")],
    };

    const parsed = analyzedCompanySchema.safeParse(candidateObj);
    if (parsed.success) {
      candidates.push(parsed.data);
      known.push({ name: companyName, domain: companyDomain });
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
      // start() pode falhar depois de a fila aceitar o workflow: se ele rodou,
      // a execução não pode mais ser reiniciada como "nunca iniciada".
      startFailed: false,
    });
    researchLog("info", "research_stage_started", {
      runId,
      kind,
      stage: "searching",
    });
    // Cada rodada igual continua o ciclo de buscas de onde a anterior parou,
    // e a memória de 24 h é ignorada quando a última rodada igual não trouxe
    // nenhuma empresa nova.
    const previousResearch = await summarizePreviousCompanyResearch(
      runId,
      criteria,
    );
    const bypassSearchCache = shouldBypassSearchCache({
      forceRefresh,
      previousFoundCount: previousResearch.lastFoundCount,
    });

    const activeVerticalRows = criteria
      ? []
      : await db
          .select({ name: verticals.name })
          .from(verticals)
          .where(eq(verticals.active, true));

    // Só as verticais já configuradas na taxonomia do repositório.
    // A ordem segue a taxonomia, para o ciclo não depender da ordem do banco.
    const activeVerticalSet = new Set(activeVerticalRows.map((item) => item.name));
    const activeVerticalNames = verticalNames.filter((name) =>
      activeVerticalSet.has(name),
    );

    const b2bQueries = rotateB2BQueries(
      buildB2BTargetedQueries(criteria),
      criteria,
      previousResearch.previousRuns,
    );
    const queries = Array.from(
      new Set([
        ...b2bQueries,
        ...buildSearchQueries(criteria, activeVerticalNames, {
          rotation: previousResearch.previousRuns,
          limit: criteria?.trim()
            ? criteriaQueriesPerRun
            : maxQueriesPerRun - b2bQueries.length,
        }),
      ]),
    ).slice(0, maxQueriesPerRun);
    const searchStage = await startResearchStage({
      researchRunId: runId,
      stage: "DISCOVERY_SEARCH",
      provider: searchProvider.name,
      payload: {
        criteria,
        forceRefresh,
        bypassSearchCache,
        rotation: previousResearch.previousRuns,
        previousFoundCount: previousResearch.lastFoundCount,
        queries,
      },
    });
    activeStageId = searchStage.id;
    await recordRunSearches(runId, queries.length);
    const searches: PromiseSettledResult<SearchResult[]>[] = [];
    for (let offset = 0; offset < queries.length; offset += 4) {
      const batch = queries.slice(offset, offset + 4);
      searches.push(
        ...(await Promise.allSettled(
          batch.map((query) =>
            searchWithCache(searchProvider, query, 14, bypassSearchCache),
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
    )
      // Fóruns, perguntas, páginas de serviço e domínios estrangeiros não
      // são fonte de empresa nova, nem para as regras nem para a IA.
      .filter((result) => !rejectNonCompanySource(result))
      .map(sanitizeSearchResult);

    // Enriquecimento oficial de CNPJ via BrasilAPI (Receita Federal) quando houver CNPJ nas fontes ou no critério
    const detectedCnpjs = Array.from(
      new Set(
        extractCnpjsFromText(
          `${criteria ?? ""} ${uniqueResults
            .slice(0, 15)
            .map((r) => `${r.url} ${r.title} ${r.content}`)
            .join(" ")}`,
        ),
      ),
    ).slice(0, 3);
    if (detectedCnpjs.length > 0) {
      const cnpjRecords = await Promise.all(
        detectedCnpjs.map((cnpj) => fetchBrasilApiCnpj(cnpj)),
      );
      for (const record of cnpjRecords) {
        if (record && /ativa/i.test(record.situacaoCadastral)) {
          uniqueResults.unshift({
            title: `${record.nomeFantasia} (${record.razaoSocial}) - CNPJ ${record.cnpj} | Econodata`,
            url: `https://www.econodata.com.br/consulta-empresa/${record.cnpj}`,
            content: `Empresa brasileira ativa registrada na Receita Federal sob CNPJ ${record.cnpj}. Razão Social: ${record.razaoSocial}. Nome Fantasia: ${record.nomeFantasia}. Atividade principal (CNAE): ${record.cnaeFiscalDescricao}. Porte: ${record.porte}. Sede: ${record.municipio}, ${record.uf}, Brasil. Sócios/Administradores: ${record.qsa.join(", ") || "Não informado"}.`,
            provider: "brasilapi-cnpj",
          });
        }
      }
    }

    if (!uniqueResults.length)
      throw new Error("Busca pública sem fontes. " + errors.join(" | ").slice(0, 600));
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
    const duplicateCount = countRepeatedCompanies({
      results: uniqueResults,
      candidates,
      inventory,
    });
    const queued = kind === "daily" ? await buildDailyLeadQueue(date) : 0;
    const durationMs = Date.now() - started;
    await db
      .update(researchRuns)
      .set({
        status: "completed",
        provider: providerName,
        model: selectedAi.model,
        inputTokens: estimatedInputTokens,
        outputTokens: estimatedOutputTokens,
        durationMs,
        foundCount: persisted.created,
        duplicateCount,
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
      duplicateCount,
      queued,
      provider: providerName,
    });
    return {
      status: "completed" as const,
      date,
      created: persisted.created,
      duplicateCount,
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
