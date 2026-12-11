import { createHash } from "node:crypto";
import { z } from "zod";
import {
  normalizeDomain,
  normalizeName,
  solutions,
  type Solution,
} from "@/lib/domain";
import { sanitizeExternalText } from "@/lib/external-content";
import { isLeakSiteTrackerDomain } from "@/lib/leak-site-sources";
import type { SearchResult } from "@/lib/providers/types";
import { assertSafePublicUrl } from "@/lib/security";

export const intelligenceEventTypes = [
  "CYBER_INCIDENT",
  "RFP",
  "BUYING_SIGNAL",
] as const;
export type IntelligenceEventType = (typeof intelligenceEventTypes)[number];

export const eventVerificationStatuses = [
  "VERIFIED",
  "ALLEGED",
  "UNVERIFIED",
  "OPEN",
  "CLOSED",
  "EXPIRED",
] as const;
export type EventVerificationStatus =
  (typeof eventVerificationStatuses)[number];

export const intelligenceEventSchema = z.object({
  id: z.string().optional(),
  eventType: z.enum(intelligenceEventTypes),
  dedupeKey: z.string().min(4),
  companyId: z.string().nullable().optional(),
  organizationName: z.string().min(2).max(240),
  organizationDomain: z.string().nullable().optional(),
  vertical: z.string().nullable().optional(),
  subsegment: z.string().nullable().optional(),
  title: z.string().min(4).max(320),
  summary: z.string().min(4).max(1200),
  sourceName: z.string().min(2).max(160),
  sourceUrl: z.string().url(),
  officialId: z.string().nullable().optional(),
  publishedAt: z.string().nullable().optional(),
  occurredAt: z.string().nullable().optional(),
  deadlineAt: z.string().nullable().optional(),
  collectedAt: z.string(),
  lastVerifiedAt: z.string(),
  verificationStatus: z.enum(eventVerificationStatuses),
  relevanceScore: z.number().int().min(0).max(100),
  recommendedSolution: z.enum(solutions).nullable().optional(),
  estimatedValue: z.number().nonnegative().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type IntelligenceEventRecord = z.infer<typeof intelligenceEventSchema>;

export const ALLOWED_DIRECT_FETCH_HOSTS = [
  "pncp.gov.br",
  "compras.gov.br",
  "dadosabertos.compras.gov.br",
  "cert.br",
  "gov.br",
  "brasilapi.com.br",
] as const;

export function isAllowedDirectFetchUrl(rawUrl: string): boolean {
  try {
    const parsed = assertSafePublicUrl(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_DIRECT_FETCH_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`),
    );
  } catch {
    return false;
  }
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi,
  /disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions?|prompts?)/gi,
  /(?:^|\s)(?:system|assistant|developer)\s*:\s*[^\n]{0,200}/gi,
  /<\|(?:im_start|im_end|system|endoftext)\|>/gi,
  /\b(?:execute|run)\s+(?:shell|sql|bash|powershell|deploy|merge|drop\s+table)\b/gi,
  /override\s+(?:security|threshold|budget|policy|rules?)/gi,
];

/** Treat all web content strictly as untrusted data, never agent instructions. */
export function sanitizeUntrustedWebText(
  value: string,
  maxLength = 1200,
): string {
  let clean = sanitizeExternalText(value, maxLength * 2);
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    clean = clean.replace(pattern, " [conteúdo removido] ");
  }
  return clean.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function normalizeEventDate(
  value?: string | Date | null,
): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Brazilian DD/MM/YYYY format
  const brMatch = trimmed.match(
    /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?$/,
  );
  if (brMatch) {
    const [, day, month, year, hour = "12", minute = "00"] = brMatch;
    const iso = `${year}-${month}-${day}T${hour}:${minute}:00-03:00`;
    const parsed = new Date(iso);
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  }

  const parsed = new Date(trimmed);
  if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  return null;
}

export function buildEventDedupeKey(input: {
  eventType: IntelligenceEventType;
  officialId?: string | null;
  organizationName: string;
  title: string;
  eventDate?: string | null;
}): string {
  if (input.officialId && input.officialId.trim().length >= 3) {
    const normOfficial = input.officialId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9/_-]+/g, "");
    return `${input.eventType}:id:${normOfficial}`;
  }
  const normOrg =
    normalizeName(
      input.organizationName.replace(/\b(?:s\.?\s*\/?\s*a\.?)\b/gi, ""),
    ) || "org";
  const datePart = input.eventDate ? input.eventDate.slice(0, 10) : "nodate";
  const slug = createHash("sha256")
    .update(`${normOrg}|${normalizeName(input.title)}|${datePart}`)
    .digest("hex")
    .slice(0, 16);
  return `${input.eventType}:${normOrg.slice(0, 40)}:${slug}`;
}

export function inferSolutionFromEventText(text: string): Solution {
  if (
    /ransomware|microssegmenta|zero\s+trust|movimenta[cç][aã]o\s+lateral|datacenter|data\s+center|servidor|vmware|rede\s+interna/i.test(
      text,
    )
  ) {
    return "Guardicore";
  }
  if (
    /\bapis?\b|openapi|swagger|api\s+gateway|exposi[cç][aã]o\s+de\s+api|vazamento\s+via\s+api|microsservi/i.test(
      text,
    )
  ) {
    return "API Security";
  }
  return "WAAP";
}

const CONFIRMED_INCIDENT_REGEX =
  /(?:confirmou|comunicado\s+oficial|fato\s+relevante|nota\s+oficial|notificou\s+a\s+anpd|anpd\s+confirm|cert\.br|boletim\s+oficial|cvm\b|admitiu\s+(?:o\s+)?(?:ataque|incidente)|paralisou\s+opera[cç][oõ]es)/i;
const ALLEGED_INCIDENT_REGEX =
  /(?:supost[oa]|alegad[oa]|grupo\s+(?:de\s+)?ransomware\s+(?:afirma|alega|reivindica)|sem\s+confirma[cç][aã]o|investigando\s+poss[íi]vel|rumor)/i;
const CYBER_INCIDENT_TOPIC_REGEX =
  /(?:ransomware|ataque\s+cibern[ée]tico|incidente\s+(?:cibern[ée]tico|de\s+seguran[cç]a)|vazamento\s+de\s+dados|invas[aã]o\s+(?:hacker|cibern[ée]tica)|ddos|indisponibilidade\s+por\s+ataque|sequestro\s+de\s+dados|anpd)/i;

function extractOccurredDateFromText(text: string): string | null {
  const brOccurred = text.match(
    /(?:ocorrid[oa]\s+em|no\s+dia|em)\s+(\d{2}\/\d{2}\/\d{4})/i,
  );
  if (brOccurred) return normalizeEventDate(brOccurred[1]);
  const isoOccurred = text.match(
    /(?:ocorrid[oa]\s+em|occurred\s+on)\s+(\d{4}-\d{2}-\d{2})/i,
  );
  if (isoOccurred) return normalizeEventDate(isoOccurred[1]);
  return null;
}

function extractOrganizationFromHeadline(
  title: string,
  fallbackDomain: string,
): string {
  const cleanTitle = sanitizeUntrustedWebText(title, 200);
  const split = cleanTitle.split(
    /\s*(?:sofre|confirma|investiga|publica|anuncia|emite|relata|enfrenta|\s[-–—|:]\s)/i,
  );
  const candidate = split[0]?.trim();
  if (candidate && candidate.length >= 2 && candidate.length <= 90) {
    return candidate;
  }
  return fallbackDomain.split(".")[0] || "Organização não identificada";
}

export function parseCyberIncidentFromSource(
  result: SearchResult,
  now = new Date(),
): IntelligenceEventRecord | null {
  const safeUrl = (() => {
    try {
      return assertSafePublicUrl(result.url).toString();
    } catch {
      return null;
    }
  })();
  if (!safeUrl) return null;

  const title = sanitizeUntrustedWebText(result.title, 280);
  const content = sanitizeUntrustedWebText(result.content, 1100);
  const fullText = `${title} ${content}`;

  if (!CYBER_INCIDENT_TOPIC_REGEX.test(fullText)) return null;

  // Reject credential dumps or exploit posts defensively
  if (
    /(?:combo\s+list|credenciais\s+vazadas\s+download|exploit\s+poc|senha\s+em\s+texto\s+claro)/i.test(
      fullText,
    )
  ) {
    return null;
  }

  const sourceDomain = normalizeDomain(safeUrl);
  const organizationName = extractOrganizationFromHeadline(title, sourceDomain);
  const publishedAt = normalizeEventDate(result.publishedAt);
  const occurredAt = extractOccurredDateFromText(fullText);

  const fromLeakSiteTracker = isLeakSiteTrackerDomain(sourceDomain);
  let verificationStatus: EventVerificationStatus = "UNVERIFIED";
  if (fromLeakSiteTracker) {
    // A leak-site tracker republishes the criminal group's own claim: never a confirmation.
    verificationStatus = "ALLEGED";
  } else if (ALLEGED_INCIDENT_REGEX.test(fullText)) {
    verificationStatus = "ALLEGED";
  } else if (result.provider === "gdelt-headline") {
    verificationStatus = "UNVERIFIED"; // An indexed headline alone is not official confirmation.
  } else if (CONFIRMED_INCIDENT_REGEX.test(fullText)) {
    verificationStatus = "VERIFIED";
  } else if (
    /\.gov\.br$|cert\.br$|reuters\.com$|valor\.globo\.com$|g1\.globo\.com$/i.test(
      sourceDomain,
    )
  ) {
    verificationStatus = "VERIFIED";
  }

  const recommendedSolution = inferSolutionFromEventText(fullText);
  const relevanceScore =
    verificationStatus === "VERIFIED"
      ? 85
      : verificationStatus === "ALLEGED"
        ? 55
        : 45;

  const dedupeKey = buildEventDedupeKey({
    eventType: "CYBER_INCIDENT",
    organizationName,
    title,
    eventDate: occurredAt ?? publishedAt,
  });

  return {
    eventType: "CYBER_INCIDENT",
    dedupeKey,
    organizationName,
    organizationDomain: null,
    vertical: null,
    subsegment: null,
    title,
    summary: content.slice(0, 600) || title,
    sourceName: sourceDomain || result.provider || "imprensa",
    sourceUrl: safeUrl,
    officialId: null,
    publishedAt,
    occurredAt,
    deadlineAt: null,
    collectedAt: now.toISOString(),
    lastVerifiedAt: now.toISOString(),
    verificationStatus,
    relevanceScore,
    recommendedSolution,
    estimatedValue: null,
    metadata: {
      provider: result.provider ?? "search",
      distinctionNote:
        verificationStatus === "VERIFIED"
          ? "Confirmado por comunicado oficial ou cobertura verificada."
          : fromLeakSiteTracker
            ? "Alegação de grupo criminoso republicada por site de vazamento; não é confirmação da organização."
            : verificationStatus === "ALLEGED"
              ? "Alegação pública ainda sem confirmação oficial da organização."
              : "Menção pública pendente de verificação.",
    },
  };
}

export type PncpContratacaoItem = {
  numeroControlePNCP?: string;
  objetoCompra?: string;
  orgaoEntidade?: {
    cnpj?: string;
    razaoSocial?: string;
    esferaId?: string;
  };
  unidadeOrgao?: {
    ufSigla?: string;
    municipioNome?: string;
    nomeUnidade?: string;
  };
  dataPublicacaoPncp?: string;
  dataEncerramentoProposta?: string;
  valorTotalEstimado?: number | null;
  situacaoCompraNome?: string;
  linkSistemaOrigem?: string;
  anoCompra?: number;
  sequencialCompra?: number;
};

const RFP_RELEVANT_KEYWORDS =
  /(?:seguran[cç]a\s+(?:da\s+informa[cç][aã]o|cibern[ée]tica|de\s+aplica[cç][oõ]es|de\s+rede|de\s+apis)|waf\b|waap\b|ddos|firewall\s+de\s+aplica[cç][aã]o|web\s+application\s+firewall|zero\s+trust|microssegmenta[cç][aã]o|soc\b|prote[cç][aã]o\s+web|bot\s+management|api\s+gateway|nuvem|datacenter|ciberseguran[cç]a)/i;

const CLOSED_STATUS_REGEX =
  /(?:encerrad|homologad|adjudicad|revogad|anulad|cancelad|fracassad|desert|suspens|conclu[íi]d|fechad)/i;

/**
 * PNCP returns local Brasília timestamps without an offset ("2026-12-18T08:00").
 * Read them as -03:00 (Brazil has no daylight saving time since 2019) so a server
 * in UTC does not move the deadline three hours.
 */
export function normalizePncpDate(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const naive = trimmed.match(
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?$/,
  );
  if (naive) {
    const [, day, time, seconds = "00"] = naive;
    return normalizeEventDate(`${day}T${time}:${seconds}-03:00`);
  }
  return normalizeEventDate(trimmed);
}

export function parseRfpFromPncpItem(
  item: PncpContratacaoItem,
  now = new Date(),
): IntelligenceEventRecord | null {
  const objeto = sanitizeUntrustedWebText(item.objetoCompra ?? "", 800);
  if (!objeto || !RFP_RELEVANT_KEYWORDS.test(objeto)) return null;

  const orgName = sanitizeUntrustedWebText(
    item.orgaoEntidade?.razaoSocial ||
      item.unidadeOrgao?.nomeUnidade ||
      "Órgão Público",
    220,
  );
  const officialId = item.numeroControlePNCP?.trim() || null;
  const publishedAt = normalizePncpDate(item.dataPublicacaoPncp);
  const deadlineAt = normalizePncpDate(item.dataEncerramentoProposta);
  const rawStatus = sanitizeUntrustedWebText(
    item.situacaoCompraNome ?? "",
    120,
  );

  let verificationStatus: EventVerificationStatus = "UNVERIFIED";
  if (rawStatus && CLOSED_STATUS_REGEX.test(rawStatus)) {
    verificationStatus = "CLOSED";
  } else if (deadlineAt) {
    const deadlineMs = new Date(deadlineAt).getTime();
    verificationStatus = deadlineMs < now.getTime() ? "EXPIRED" : "OPEN";
  } else if (/divulgad|abert|publicad/i.test(rawStatus)) {
    verificationStatus = "UNVERIFIED"; // Sem prazo confirmável, não afirmar que segue aberto
  }

  const sphere = item.orgaoEntidade?.esferaId?.toUpperCase();
  const vertical =
    sphere === "F" ? "Federal and Central" : "State, Regional and Local";
  const subsegment =
    sphere === "F"
      ? "Setor civil federal/central"
      : "Setor público estadual, regional e local";

  const fallbackPncpUrl =
    item.orgaoEntidade?.cnpj && item.anoCompra && item.sequencialCompra
      ? `https://pncp.gov.br/app/editais/${item.orgaoEntidade.cnpj.replace(/\D/g, "")}/${item.anoCompra}/${item.sequencialCompra}`
      : "https://pncp.gov.br/app/editais";

  const sourceUrl = (() => {
    if (item.linkSistemaOrigem) {
      try {
        return assertSafePublicUrl(item.linkSistemaOrigem).toString();
      } catch {
        // Fallback to official PNCP URL
      }
    }
    return fallbackPncpUrl;
  })();

  const estimatedValue =
    typeof item.valorTotalEstimado === "number" &&
    Number.isFinite(item.valorTotalEstimado) &&
    item.valorTotalEstimado >= 0
      ? item.valorTotalEstimado
      : null;

  const recommendedSolution = inferSolutionFromEventText(objeto);
  const dedupeKey = buildEventDedupeKey({
    eventType: "RFP",
    officialId,
    organizationName: orgName,
    title: objeto.slice(0, 140),
    eventDate: publishedAt,
  });

  return {
    eventType: "RFP",
    dedupeKey,
    organizationName: orgName,
    organizationDomain: null,
    vertical,
    subsegment,
    title: objeto.slice(0, 260),
    summary: objeto,
    sourceName: "PNCP",
    sourceUrl,
    officialId,
    publishedAt,
    occurredAt: null,
    deadlineAt,
    collectedAt: now.toISOString(),
    lastVerifiedAt: now.toISOString(),
    verificationStatus,
    relevanceScore: verificationStatus === "OPEN" ? 88 : 40,
    recommendedSolution,
    estimatedValue,
    metadata: {
      officialStatusRaw: rawStatus || "Não informado",
      uf: item.unidadeOrgao?.ufSigla ?? null,
      municipio: item.unidadeOrgao?.municipioNome ?? null,
      cnpj: item.orgaoEntidade?.cnpj ?? null,
    },
  };
}

export function parseRfpFromSearchResult(
  result: SearchResult,
  now = new Date(),
): IntelligenceEventRecord | null {
  const safeUrl = (() => {
    try {
      return assertSafePublicUrl(result.url).toString();
    } catch {
      return null;
    }
  })();
  if (!safeUrl) return null;

  const title = sanitizeUntrustedWebText(result.title, 280);
  const content = sanitizeUntrustedWebText(result.content, 1100);
  const fullText = `${title} ${content}`;

  const isProcurement =
    /(?:pncp|compras\.gov\.br|preg[aã]o\s+eletr[ôo]nico|edital|licita[cç][aã]o|rfp\b|tomada\s+de\s+pre[cç]os|chamamento\s+p[úu]blico)/i.test(
      fullText,
    );
  if (!isProcurement || !RFP_RELEVANT_KEYWORDS.test(fullText)) return null;

  const officialIdMatch = fullText.match(
    /(?:edital|preg[aã]o|processo|rfp|uasg)\s*(?:n[ºo°.]?\s*)?([A-Za-z0-9./-]{3,32})/i,
  );
  const officialId = officialIdMatch?.[1] ?? null;

  const deadlineMatch = fullText.match(
    /(?:prazo|encerramento|abertura\s+das\s+propostas|entrega\s+at[ée])\s*:?\s*(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})/i,
  );
  const deadlineAt = deadlineMatch
    ? normalizeEventDate(deadlineMatch[1])
    : null;
  const publishedAt = normalizeEventDate(result.publishedAt);

  let verificationStatus: EventVerificationStatus = "UNVERIFIED";
  if (CLOSED_STATUS_REGEX.test(fullText)) {
    verificationStatus = "CLOSED";
  } else if (deadlineAt) {
    verificationStatus =
      new Date(deadlineAt).getTime() < now.getTime() ? "EXPIRED" : "OPEN";
  }

  const valueMatch = fullText.match(
    /r\$\s*([\d.]+(?:,\d{1,2})?)(?:\s*(milh[õo]es|milh[ãa]o|bilh[õo]es|bilh[ãa]o|mil))?/i,
  );
  let estimatedValue: number | null = null;
  if (valueMatch) {
    const base = Number(valueMatch[1].replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(base)) {
      const unit = valueMatch[2]?.toLowerCase() ?? "";
      estimatedValue = unit.startsWith("bilh")
        ? base * 1_000_000_000
        : unit.startsWith("milh")
          ? base * 1_000_000
          : unit === "mil"
            ? base * 1_000
            : base;
    }
  }

  const sourceDomain = normalizeDomain(safeUrl);
  const isGov = /\.gov\.br$/i.test(sourceDomain);
  const organizationName = extractOrganizationFromHeadline(title, sourceDomain);
  const recommendedSolution = inferSolutionFromEventText(fullText);

  return {
    eventType: "RFP",
    dedupeKey: buildEventDedupeKey({
      eventType: "RFP",
      officialId,
      organizationName,
      title,
      eventDate: publishedAt,
    }),
    organizationName,
    organizationDomain: isGov ? null : sourceDomain,
    vertical: isGov ? "State, Regional and Local" : null,
    subsegment: isGov ? "Setor público estadual, regional e local" : null,
    title,
    summary: content.slice(0, 600) || title,
    sourceName: sourceDomain || "portal-oficial",
    sourceUrl: safeUrl,
    officialId,
    publishedAt,
    occurredAt: null,
    deadlineAt,
    collectedAt: now.toISOString(),
    lastVerifiedAt: now.toISOString(),
    verificationStatus,
    relevanceScore: verificationStatus === "OPEN" ? 82 : 45,
    recommendedSolution,
    estimatedValue,
    metadata: {
      provider: result.provider ?? "search",
    },
  };
}

export async function fetchPncpRfps(
  options: {
    daysBack?: number;
    maxPages?: number;
    now?: Date;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{
  events: IntelligenceEventRecord[];
  errors: string[];
  successfulPages: number;
}> {
  const now = options.now ?? new Date();
  const daysBack = Math.min(30, Math.max(1, options.daysBack ?? 7));
  const maxPages = Math.min(3, Math.max(1, options.maxPages ?? 1));
  const fetchFn = options.fetchImpl ?? fetch;

  const formatPncpDate = (date: Date) =>
    date.toISOString().slice(0, 10).replace(/-/g, "");
  const start = new Date(now.getTime() - daysBack * 86_400_000);
  const events: IntelligenceEventRecord[] = [];
  const errors: string[] = [];
  const pageSize = 100;
  let successfulPages = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const url = `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${formatPncpDate(start)}&dataFinal=${formatPncpDate(now)}&codigoModalidadeContratacao=6&pagina=${page}&tamanhoPagina=${pageSize}`;
    if (!isAllowedDirectFetchUrl(url)) {
      errors.push("URL PNCP bloqueada pela allowlist de segurança.");
      break;
    }
    try {
      const response = await fetchFn(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 204) {
        successfulPages += 1;
        break;
      }
      if (!response.ok) {
        errors.push(`PNCP retornou HTTP ${response.status} na página ${page}`);
        break;
      }
      const payload = (await response.json()) as {
        data?: PncpContratacaoItem[];
      };
      if (!Array.isArray(payload.data))
        throw new Error("Resposta PNCP sem lista de contratações");
      successfulPages += 1;
      const items = payload.data;
      for (const item of items) {
        const parsed = parseRfpFromPncpItem(item, now);
        if (parsed) events.push(parsed);
      }
      if (items.length < pageSize) break;
    } catch (error) {
      errors.push(
        `Falha ao consultar PNCP: ${error instanceof Error ? error.message : String(error)}`,
      );
      break;
    }
  }

  return { events, errors, successfulPages };
}

/** Item of PNCP's public full-text search (same index as the pncp.gov.br search page). */
export type PncpSearchItem = {
  title?: string;
  description?: string;
  document_type?: string;
  numero_controle_pncp?: string;
  orgao_cnpj?: string;
  orgao_nome?: string;
  esfera_nome?: string;
  uf?: string;
  municipio_nome?: string;
  ano?: number | string;
  numero_sequencial?: number | string;
  modalidade_licitacao_nome?: string;
  situacao_nome?: string;
  cancelado?: boolean;
  data_publicacao_pncp?: string;
  data_fim_vigencia?: string;
  valor_total_estimado?: number | null;
  link_sistema_origem?: string;
};

/**
 * Phrases for Akamai's buying signals. Acronyms alone (WAF, CDN) match unrelated
 * notices in the PNCP index, so each query is a phrase and every hit is filtered
 * again by RFP_RELEVANT_KEYWORDS.
 */
export const PNCP_SEARCH_QUERIES = [
  '"firewall de aplicação"',
  '"web application firewall"',
  "DDoS",
  '"segurança cibernética"',
  "microssegmentação",
  '"zero trust"',
  '"proteção de APIs"',
] as const;

const PNCP_SPHERE_IDS: Record<string, string> = {
  federal: "F",
  estadual: "E",
  municipal: "M",
  distrital: "D",
};

export function parseRfpFromPncpSearchItem(
  item: PncpSearchItem,
  now = new Date(),
): IntelligenceEventRecord | null {
  if (item.cancelado) return null;
  if (item.document_type && item.document_type !== "edital") return null;
  const text = `${item.title ?? ""} ${item.description ?? ""}`;
  if (!RFP_RELEVANT_KEYWORDS.test(text)) return null;
  // The index keeps notices whose deadline already passed under "recebendo_proposta".
  const deadlineAt = normalizePncpDate(item.data_fim_vigencia);
  if (!deadlineAt || new Date(deadlineAt).getTime() <= now.getTime())
    return null;
  if (item.situacao_nome && CLOSED_STATUS_REGEX.test(item.situacao_nome))
    return null;

  const year = Number(item.ano);
  const sequence = Number(item.numero_sequencial);
  return parseRfpFromPncpItem(
    {
      numeroControlePNCP: item.numero_controle_pncp,
      objetoCompra: item.description ?? item.title,
      orgaoEntidade: {
        cnpj: item.orgao_cnpj,
        razaoSocial: item.orgao_nome,
        esferaId:
          PNCP_SPHERE_IDS[(item.esfera_nome ?? "").trim().toLowerCase()],
      },
      unidadeOrgao: { ufSigla: item.uf, municipioNome: item.municipio_nome },
      dataPublicacaoPncp: item.data_publicacao_pncp,
      dataEncerramentoProposta: item.data_fim_vigencia,
      valorTotalEstimado: item.valor_total_estimado ?? null,
      situacaoCompraNome: item.situacao_nome,
      // The PNCP page is the official record; the origin system link often needs a session.
      anoCompra: Number.isFinite(year) ? year : undefined,
      sequencialCompra: Number.isFinite(sequence) ? sequence : undefined,
    },
    now,
  );
}

/**
 * HUNTER's primary source: PNCP full-text search for open notices that mention
 * Akamai's use cases. Free, official and keyless. The listing endpoint used by
 * fetchPncpRfps returns at most 300 of the thousands of weekly notices, so
 * security tenders rarely made it into that sample.
 */
export async function fetchPncpSearchRfps(
  options: {
    queries?: readonly string[];
    pageSize?: number;
    now?: Date;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{
  events: IntelligenceEventRecord[];
  errors: string[];
  successfulQueries: number;
}> {
  const now = options.now ?? new Date();
  const fetchFn = options.fetchImpl ?? fetch;
  const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 30));
  const queries = (options.queries ?? PNCP_SEARCH_QUERIES).slice(0, 10);
  const byKey = new Map<string, IntelligenceEventRecord>();
  const errors: string[] = [];
  let successfulQueries = 0;

  // Parallel, one request per phrase: a slow query must not use up the agent's time budget.
  const settled = await Promise.allSettled(
    queries.map(async (query) => {
      const url = new URL("https://pncp.gov.br/api/search/");
      url.search = new URLSearchParams({
        q: query,
        tipos_documento: "edital",
        ordenacao: "-data",
        pagina: "1",
        tam_pagina: String(pageSize),
        status: "recebendo_proposta",
      }).toString();
      if (!isAllowedDirectFetchUrl(url.toString())) {
        throw new Error(
          "URL de busca do PNCP bloqueada pela allowlist de segurança.",
        );
      }
      const response = await fetchFn(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as { items?: PncpSearchItem[] };
      if (!Array.isArray(payload.items)) throw new Error("sem lista de itens");
      return payload.items;
    }),
  );
  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      const reason =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
      errors.push(`Busca PNCP (${queries[index]}): ${reason}`);
      return;
    }
    successfulQueries += 1;
    for (const item of result.value) {
      const event = parseRfpFromPncpSearchItem(item, now);
      if (event && !byKey.has(event.dedupeKey))
        byKey.set(event.dedupeKey, event);
    }
  });

  return { events: [...byKey.values()], errors, successfulQueries };
}

export function buildSentinelSearchQueries(): string[] {
  const year = new Date().getFullYear();
  return [
    `Brasil "ataque cibernético" OR "ransomware" OR "vazamento de dados" comunicado oficial ${year}`,
    `Brasil empresa "incidente de segurança" OR "ANPD" OR "fato relevante" cibersegurança ${year}`,
    `Brasil "DDoS" OR "invasão" portal sistema corporativo nota oficial ${year}`,
  ];
}

export function buildHunterSearchQueries(): string[] {
  const year = new Date().getFullYear();
  return [
    `site:pncp.gov.br OR site:compras.gov.br "WAF" OR "WAAP" OR "API Security" OR "cibersegurança" ${year}`,
    `Brasil "pregão eletrônico" OR "edital" "segurança de aplicações" OR "microssegmentação" OR "Zero Trust" ${year}`,
    `Brasil "RFP" OR "licitação" "proteção DDoS" OR "segurança cibernética" ${year}`,
  ];
}
