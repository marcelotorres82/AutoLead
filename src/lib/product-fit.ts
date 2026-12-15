import type { EvidenceRecord } from "@/lib/evidence-intelligence";
import { PURCHASE_FIT_MIN_THRESHOLD } from "@/lib/purchase-fit";

/**
 * Fit por produto Akamai (P0 da issue #4).
 *
 * Regras:
 * - Só fatos verificados (statementKind FACT + verified + URL) decidem.
 * - Dados ausentes NÃO são zero: viram "PENDING_QUALIFICATION".
 * - Números aproximados, faixas abertas que não cruzam o limite e fontes
 *   conflitantes também ficam pendentes.
 * - Guardicore: >= 50 servidores comprovados (nunca inferidos de endpoints
 *   nem de empregados; "servidores" sem qualificador é ambíguo em PT-BR).
 * - Workforce Protector: > 1500 empregados E >= 1000 usuários comprovados
 *   (usuários nunca inferidos de empregados).
 * - Nenhum produto é confirmado com ICP abaixo de 50.
 */

export const PRODUCT_FIT_VERSION = "product-fit-v1" as const;

export const akamaiProducts = [
  "WAAP",
  "API Security",
  "Guardicore",
  "Workforce Protector",
] as const;
export type AkamaiProduct = (typeof akamaiProducts)[number];

export type ProductFitStatus =
  "CONFIRMED" | "PENDING_QUALIFICATION" | "INSUFFICIENT";

export const GUARDICORE_MIN_SERVERS = 50;
export const WORKFORCE_MIN_EMPLOYEES_EXCLUSIVE = 1500;
export const WORKFORCE_MIN_USERS = 1000;

export type MetricKind = "servers" | "employees" | "workforceUsers";

export type MetricObservation = {
  metric: MetricKind;
  /** Menor valor possível comprovado pelo texto. */
  min: number;
  /** Maior valor possível comprovado pelo texto (null quando aberto). */
  max: number | null;
  approximate: boolean;
  matchedText: string;
  claim: string;
  sourceUrl: string;
  date?: string;
  decisive: boolean;
  ignoredReason?: string;
};

export type ProductEvidenceRef = {
  claim: string;
  sourceUrl: string;
  date?: string;
};

export type ProductFitResult = {
  product: AkamaiProduct;
  status: ProductFitStatus;
  reasons: string[];
  metrics: MetricObservation[];
  evidence: ProductEvidenceRef[];
};

export type ProductFitReport = {
  version: typeof PRODUCT_FIT_VERSION;
  icpScore?: number;
  products: Record<AkamaiProduct, ProductFitResult>;
};

const NUM = String.raw`(\d{1,3}(?:[.,]\d{3})+|\d{1,3}(?:[  ]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)(?:\s*(mil|k|thousand|milh[õo]es|million))?`;
const NUMBER = String.raw`${NUM}\s*(\+)?`;
const QUALIFIER = String.raw`(mais\s+de|acima\s+de|\+\s*de|\+|over|more\s+than|pelo\s+menos|ao\s+menos|no\s+m[íi]nimo|at\s+least|cerca\s+de|em\s+torno\s+de|por\s+volta\s+de|aproximadamente|aprox\.?|approx\.?|approximately|estimad[oa]s?\s+(?:em\s+)?|estimated|roughly|about|around|quase|nearly|almost|~|at[ée]|up\s+to|no\s+m[áa]ximo|at\s+most|no\s+more\s+than|n[ãa]o\s+mais\s+(?:do\s+)?que|menos\s+de|abaixo\s+de|less\s+than|fewer\s+than|under)?\s*`;
const RANGE = String.raw`(?:entre\s+|between\s+|de\s+)?${NUM}\s*(?:-|–|—|a|e|to|and|até)\s*${NUM}\s*\+?`;
/** Hedges escritos depois do número ("80 servidores (estimativa)"). */
const TRAILING_HEDGE =
  /^[^.;\n]{0,40}?\b(?:estimativa|estimad[oa]s?|estimated|aproximadamente|aprox\.?|approx\.?|projetad[oa]s?|previst[oa]s?)\b/i;

/** Hedge imediatamente antes de uma faixa ("cerca de 10-60 servers"). */
const LEADING_HEDGE =
  /(?:cerca\s+de|em\s+torno\s+de|por\s+volta\s+de|aproximadamente|aprox\.?|approx\.?|approximately|estimad[oa]s?(?:\s+em)?|estimated|roughly|about|around|quase|nearly|almost|~)\s*$/i;
/** Negação logo antes da métrica ("não tem 2.000 funcionários"). */
const LEADING_NEGATION =
  /\b(?:n[ãa]o|nunca|jamais|not|never|no\s+longer|deixou\s+de)\b[^.;\n]{0,25}$/i;

const METRIC_NOUNS: Record<MetricKind, string> = {
  servers: String.raw`(?:servidores\s+\(?(?:f[íi]sicos|virtuais|de\s+aplica[çc][ãa]o|linux|windows|em\s+(?:data\s*center|nuvem))|servers\b|vms\b|m[áa]quinas\s+virtuais|virtual\s+machines|hosts\s+f[íi]sicos)`,
  employees: String.raw`(?:funcion[áa]rios|colaboradores|empregados|employees|trabalhadores|servidores\s+(?:p[úu]blicos|efetivos|ativos\s+no\s+quadro))`,
  workforceUsers: String.raw`(?:usu[áa]rios\s+(?:internos|corporativos|de\s+rede|de\s+ti|ativos\s+(?:no|em)\s+(?:ad|active\s+directory|microsoft\s+365|office\s+365|google\s+workspace))|contas\s+corporativas|licen[çc]as\s+(?:de\s+usu[áa]rio|microsoft\s+365|office\s+365|google\s+workspace)|(?:workforce|internal|corporate)\s+users)`,
};

/** Trechos que falam de terceiros (CVE, incidentes globais), não da empresa. */
const WRONG_ENTITY_CONTEXT =
  /\bcve-\d{4}-\d+|vulnerabilidade|vulnerability|no\s+mundo|worldwide|globalmente|globally|em\s+todo\s+o\s+mundo|expostos?\s+na\s+internet|exposed\s+on\s+the\s+internet|(?:para|de)\s+(?:seus\s+|os\s+)?clientes|for\s+(?:its\s+|their\s+)?(?:clients|customers)|grupo\s+controlador|controladora|holding|parent\s+company|empresa[- ]m[ãa]e/i;

function parseNumber(raw: string, multiplier?: string): number | null {
  let value: number;
  if (/^\d{1,3}(?:[.,\s\u00a0]\d{3})+$/.test(raw)) {
    value = Number(raw.replace(/[.,\s\u00a0]/g, ""));
  } else {
    value = Number(raw.replace(",", "."));
  }
  if (!Number.isFinite(value)) return null;
  const m = multiplier?.toLowerCase();
  if (m === "mil" || m === "k" || m === "thousand") value *= 1_000;
  else if (m && /^(milh|million)/.test(m)) value *= 1_000_000;
  return Math.round(value);
}

function boundsFor(
  value: number,
  qualifier: string | undefined,
): { min: number; max: number; approximate: boolean } {
  const q = (qualifier ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (/^(mais de|acima de|\+ ?de|over|more than)$/.test(q))
    return { min: value + 1, max: Infinity, approximate: false };
  if (/^(\+|pelo menos|ao menos|no m[íi]nimo|at least)$/.test(q))
    return { min: value, max: Infinity, approximate: false };
  if (
    /^(at[ée]|up to|no m[áa]ximo|at most|no more than|n[ãa]o mais (?:do )?que)$/.test(
      q,
    )
  )
    return { min: 0, max: value, approximate: false };
  if (/^(menos de|abaixo de|less than|fewer than|under)$/.test(q))
    return { min: 0, max: Math.max(0, value - 1), approximate: false };
  if (q) return { min: 0, max: Infinity, approximate: true };
  return { min: value, max: value, approximate: false };
}

function isDecisiveEvidence(item: EvidenceRecord): string | null {
  if (item.statementKind !== "FACT")
    return `Afirmação do tipo ${item.statementKind}, não é fato comprovado.`;
  if (!item.verified) return "Evidência não verificada.";
  if (!item.sourceUrl) return "Evidência sem URL de fonte.";
  return null;
}

type RawObservation = {
  metric: MetricKind;
  negated: boolean;
  min: number;
  max: number;
  approximate: boolean;
  matchedText: string;
  start: number;
  end: number;
};

function findRawObservations(text: string): RawObservation[] {
  const found: RawObservation[] = [];
  for (const metric of Object.keys(METRIC_NOUNS) as MetricKind[]) {
    const noun = METRIC_NOUNS[metric];
    const spans: Array<[number, number]> = [];
    const overlaps = (start: number, end: number) =>
      spans.some(([s, e]) => start < e && end > s);
    // 1) Faixas ("10-60 servers", "entre 1.000 e 2.000 funcionários").
    const rangePatterns = [
      new RegExp(`${RANGE}\\s*(?:de\\s+)?${noun}`, "gi"),
      new RegExp(`${noun}\\s*[:：]\\s*${RANGE}`, "gi"),
    ];
    for (const pattern of rangePatterns) {
      for (const match of text.matchAll(pattern)) {
        const lo = parseNumber(match[1] ?? "", match[2]);
        const hi = parseNumber(match[3] ?? "", match[4] ?? match[2]);
        if (lo === null || hi === null) continue;
        const start = match.index ?? 0;
        const end = start + match[0].length;
        spans.push([start, end]);
        const before = text.slice(Math.max(0, start - 40), start);
        found.push({
          metric,
          negated: LEADING_NEGATION.test(before),
          min: Math.min(lo, hi),
          max: Math.max(lo, hi),
          approximate:
            LEADING_HEDGE.test(before) || TRAILING_HEDGE.test(text.slice(end)),
          matchedText: match[0].trim(),
          start,
          end,
        });
      }
    }
    // 2) Valores isolados.
    const singlePatterns = [
      new RegExp(`${QUALIFIER}${NUMBER}\\s*(?:de\\s+)?${noun}`, "gi"),
      new RegExp(`${noun}\\s*[:：]\\s*${QUALIFIER}${NUMBER}`, "gi"),
    ];
    for (const pattern of singlePatterns) {
      for (const match of text.matchAll(pattern)) {
        const start = match.index ?? 0;
        const end = start + match[0].length;
        if (overlaps(start, end)) continue;
        const value = parseNumber(match[2] ?? "", match[3]);
        if (value === null) continue;
        let bounds = boundsFor(value, match[1]);
        // "49+" significa pelo menos 49.
        if (match[4] === "+" && !match[1])
          bounds = { min: value, max: Infinity, approximate: false };
        if (TRAILING_HEDGE.test(text.slice(end)))
          bounds = { ...bounds, approximate: true };
        spans.push([start, end]);
        found.push({
          metric,
          negated: LEADING_NEGATION.test(
            text.slice(Math.max(0, start - 40), start),
          ),
          ...bounds,
          matchedText: match[0].trim(),
          start,
          end,
        });
      }
    }
  }
  return found;
}

export function extractMetricObservations(
  evidence: EvidenceRecord[],
): MetricObservation[] {
  const observations: MetricObservation[] = [];
  const seen = new Map<string, number>();
  for (const item of evidence) {
    // Métricas vêm só da alegação verificada; o restante do excerpt pode
    // falar de outra coisa. O contexto completo serve apenas para rejeitar.
    const context = `${item.claim} ${item.excerpt ?? ""}`;
    const notDecisive = isDecisiveEvidence(item);
    const wrongEntity = WRONG_ENTITY_CONTEXT.test(context);
    const raw = findRawObservations(item.claim);
    for (const obs of raw) {
      // Várias contagens da mesma métrica na mesma fonte podem ser parciais
      // ("49 físicos e 30 virtuais"): nenhuma delas reprova sozinha.
      const distinctSameMetric = new Set(
        raw
          .filter((o) => o.metric === obs.metric)
          .map((o) => `${o.min}|${o.max}`),
      );
      const partial = distinctSameMetric.size > 1;
      const bounds = {
        min: obs.min,
        max: partial ? Infinity : obs.max,
        approximate: obs.approximate,
      };
      const key = `${item.sourceUrl}|${obs.metric}|${bounds.min}|${bounds.max}|${bounds.approximate}`;
      let ignoredReason: string | undefined;
      if (notDecisive) ignoredReason = notDecisive;
      else if (obs.negated)
        ignoredReason = "Métrica aparece negada no trecho; não é prova.";
      else if (wrongEntity)
        ignoredReason =
          "Trecho cita CVE, contexto global, clientes ou grupo controlador; métrica pode não ser da empresa.";
      else if (bounds.approximate)
        ignoredReason = "Valor aproximado ou estimado não comprova o limite.";
      const observation: MetricObservation = {
        metric: obs.metric,
        min: bounds.min,
        max: Number.isFinite(bounds.max) ? bounds.max : null,
        approximate: bounds.approximate,
        matchedText: obs.matchedText,
        claim: item.claim.slice(0, 260),
        sourceUrl: item.sourceUrl,
        date: item.publishedAt ?? item.collectedAt,
        decisive: !ignoredReason,
        ignoredReason,
      };
      const previous = seen.get(key);
      if (previous === undefined) {
        seen.set(key, observations.length);
        observations.push(observation);
      } else if (observation.decisive && !observations[previous]?.decisive) {
        // Um fato verificado substitui a duplicata fraca vista antes.
        observations[previous] = observation;
      }
    }
  }
  return observations;
}

type ThresholdVerdict = "PASS" | "FAIL" | "UNKNOWN" | "CONFLICT" | "MISSING";

/** Avalia valor >= minimum usando somente observações decisivas. */
function evaluateThreshold(
  observations: MetricObservation[],
  metric: MetricKind,
  minimum: number,
): { verdict: ThresholdVerdict; used: MetricObservation[] } {
  const all = observations.filter((o) => o.metric === metric);
  const decisive = all.filter((o) => o.decisive);
  if (!decisive.length)
    return { verdict: all.length ? "UNKNOWN" : "MISSING", used: all };
  const verdicts = decisive.map((o) =>
    o.min >= minimum
      ? "PASS"
      : o.max !== null && o.max < minimum
        ? "FAIL"
        : "UNKNOWN",
  );
  const pass = verdicts.includes("PASS");
  const fail = verdicts.includes("FAIL");
  if (pass && fail) return { verdict: "CONFLICT", used: decisive };
  if (pass) return { verdict: "PASS", used: decisive };
  if (fail) return { verdict: "FAIL", used: decisive };
  return { verdict: "UNKNOWN", used: decisive };
}

const METRIC_LABEL: Record<MetricKind, string> = {
  servers: "servidores",
  employees: "empregados",
  workforceUsers: "usuários corporativos",
};

function describeVerdict(
  verdict: ThresholdVerdict,
  metric: MetricKind,
  rule: string,
): string {
  const label = METRIC_LABEL[metric];
  switch (verdict) {
    case "PASS":
      return `Número de ${label} comprovado atende ${rule}.`;
    case "FAIL":
      return `Número de ${label} comprovado não atende ${rule}.`;
    case "CONFLICT":
      return `Fontes verificadas conflitantes sobre ${label}; requer qualificação.`;
    case "UNKNOWN":
      return `Número de ${label} não comprovado de forma conclusiva para ${rule}.`;
    case "MISSING":
      return `Sem evidência de ${label}; dado ausente não é tratado como zero.`;
  }
}

const WEB_APP_TEXT =
  /e-?commerce|loja\s+virtual|portal|login|checkout|aplica[çc](?:[ãa]o|[õo]es)\s+web|web\s+applications?|internet\s+banking|[áa]rea\s+do\s+cliente|site\s+transacional|marketplace/i;
/** Negações e menções de mídia não comprovam superfície da empresa. */
const SURFACE_NEGATION =
  /\bn[ãa]o\s+(?:possui|tem|oferece|exp[õo]e|disp[õo]e|opera|h[áa])|\bsem\s+(?:e-?commerce|apis?|portal|loja|aplica)|\bnenhum[a]?\b|\b(?:does\s+not\s+have|doesn't\s+have|has\s+no|there\s+(?:is|are)\s+no)\s+(?:apis?|e-?commerce|portal|online\s+store)\b/i;
const MEDIA_MENTION =
  /^\s*not[íi]cia\s*:|\bportal\s+(?:g1|uol|terra|r7|ig|de\s+not[íi]cias)\b|\b(?:cita|menciona)\s+a\s+empresa\b/i;
const API_TEXT =
  /\bapis?\b|openapi|swagger|open\s+(?:banking|finance|insurance)|developer\s+portal|portal\s+de\s+desenvolvedores|api\s+gateway|integra[çc](?:[ãa]o|[õo]es)\s+via\s+api/i;

function evaluateSurfaceProduct(
  product: "WAAP" | "API Security",
  evidence: EvidenceRecord[],
): Omit<ProductFitResult, "product"> {
  const textRegex = product === "WAAP" ? WEB_APP_TEXT : API_TEXT;
  const types =
    product === "WAAP"
      ? new Set(["application", "ecommerce"])
      : new Set(["api", "integration"]);
  const context = (item: EvidenceRecord) =>
    `${item.claim} ${item.excerpt ?? ""}`;
  // Negações verificadas sobre esta superfície contam como evidência contrária.
  const negatives = evidence.filter(
    (item) =>
      !isDecisiveEvidence(item) &&
      SURFACE_NEGATION.test(item.claim) &&
      textRegex.test(item.claim),
  );
  const related = evidence.filter((item) => {
    const text = context(item);
    if (WRONG_ENTITY_CONTEXT.test(text)) return false;
    if (SURFACE_NEGATION.test(text) || MEDIA_MENTION.test(text)) return false;
    return (
      item.relevantSolutions.includes(product) ||
      types.has(item.type) ||
      textRegex.test(item.claim)
    );
  });
  // Tags amplas (relevantSolutions/type) só indicam potencial: confirmar
  // exige menção explícita de aplicação web / API na alegação verificada.
  const decisive = related.filter(
    (item) => !isDecisiveEvidence(item) && textRegex.test(item.claim),
  );
  const label =
    product === "WAAP" ? "aplicações web relevantes" : "APIs relevantes";
  const refs = (items: EvidenceRecord[]) =>
    items.slice(0, 5).map((item) => ({
      claim: item.claim.slice(0, 260),
      sourceUrl: item.sourceUrl,
      date: item.publishedAt ?? item.collectedAt,
    }));
  if (decisive.length && negatives.length) {
    return {
      status: "PENDING_QUALIFICATION",
      reasons: [
        `Fontes verificadas conflitantes sobre ${label}; requer qualificação.`,
      ],
      metrics: [],
      evidence: refs([...decisive, ...negatives]),
    };
  }
  if (decisive.length) {
    return {
      status: "CONFIRMED",
      reasons: [`${decisive.length} fato(s) verificado(s) de ${label}.`],
      metrics: [],
      evidence: refs(decisive),
    };
  }
  return {
    status: "PENDING_QUALIFICATION",
    reasons: [
      related.length
        ? `Indícios de ${label} sem fato verificado (inferência ou fonte não verificada).`
        : `Sem evidência de ${label}; requer pesquisa.`,
    ],
    metrics: [],
    evidence: refs(related),
  };
}

function statusFromVerdicts(verdicts: ThresholdVerdict[]): ProductFitStatus {
  if (verdicts.includes("FAIL")) return "INSUFFICIENT";
  if (verdicts.every((v) => v === "PASS")) return "CONFIRMED";
  return "PENDING_QUALIFICATION";
}

function applyIcpGate(
  result: ProductFitResult,
  icpScore: number | undefined,
): ProductFitResult {
  if (icpScore === undefined) {
    if (result.status !== "CONFIRMED") return result;
    return {
      ...result,
      status: "PENDING_QUALIFICATION",
      reasons: [...result.reasons, "ICP não calculado; fit não confirmado."],
    };
  }
  if (icpScore >= PURCHASE_FIT_MIN_THRESHOLD) return result;
  return {
    ...result,
    status:
      result.status === "INSUFFICIENT"
        ? "INSUFFICIENT"
        : "PENDING_QUALIFICATION",
    reasons: [
      ...result.reasons,
      `ICP ${icpScore} abaixo do mínimo de ${PURCHASE_FIT_MIN_THRESHOLD}; produto não pode ser confirmado.`,
    ],
  };
}

export function evaluateProductFit(input: {
  evidence: EvidenceRecord[];
  icpScore?: number;
}): ProductFitReport {
  const observations = extractMetricObservations(input.evidence);

  const servers = evaluateThreshold(
    observations,
    "servers",
    GUARDICORE_MIN_SERVERS,
  );
  const guardicore: ProductFitResult = {
    product: "Guardicore",
    status: statusFromVerdicts([servers.verdict]),
    reasons: [
      describeVerdict(
        servers.verdict,
        "servers",
        `o mínimo de ${GUARDICORE_MIN_SERVERS}`,
      ),
    ],
    metrics: servers.used,
    evidence: [],
  };

  const employees = evaluateThreshold(
    observations,
    "employees",
    WORKFORCE_MIN_EMPLOYEES_EXCLUSIVE + 1,
  );
  const users = evaluateThreshold(
    observations,
    "workforceUsers",
    WORKFORCE_MIN_USERS,
  );
  const workforce: ProductFitResult = {
    product: "Workforce Protector",
    status: statusFromVerdicts([employees.verdict, users.verdict]),
    reasons: [
      describeVerdict(
        employees.verdict,
        "employees",
        `mais de ${WORKFORCE_MIN_EMPLOYEES_EXCLUSIVE}`,
      ),
      describeVerdict(
        users.verdict,
        "workforceUsers",
        `o mínimo de ${WORKFORCE_MIN_USERS}`,
      ),
    ],
    metrics: [...employees.used, ...users.used],
    evidence: [],
  };

  const waap: ProductFitResult = {
    product: "WAAP",
    ...evaluateSurfaceProduct("WAAP", input.evidence),
  };
  const api: ProductFitResult = {
    product: "API Security",
    ...evaluateSurfaceProduct("API Security", input.evidence),
  };

  return {
    version: PRODUCT_FIT_VERSION,
    icpScore: input.icpScore,
    products: {
      WAAP: applyIcpGate(waap, input.icpScore),
      "API Security": applyIcpGate(api, input.icpScore),
      Guardicore: applyIcpGate(guardicore, input.icpScore),
      "Workforce Protector": applyIcpGate(workforce, input.icpScore),
    },
  };
}
