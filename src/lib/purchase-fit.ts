import { z } from "zod";
import {
  isValidVerticalClassification,
  type Solution,
  type Vertical,
} from "@/lib/domain";
import {
  passesEvidenceGate,
  type EvidenceFirstScores,
  type EvidenceRecord,
  type TechnicalSignal,
} from "@/lib/evidence-intelligence";

export const PURCHASE_FIT_VERSION = "icp-v1.0" as const;
export const PURCHASE_FIT_MIN_THRESHOLD = 50 as const;

export const purchaseFitComponentKeys = [
  "financialCapacity",
  "sizeComplexity",
  "techMaturity",
  "technicalFit",
  "techInvestment",
] as const;
export type PurchaseFitComponentKey = (typeof purchaseFitComponentKeys)[number];

export const PURCHASE_FIT_MAX_WEIGHTS: Record<PurchaseFitComponentKey, number> =
  {
    financialCapacity: 30,
    sizeComplexity: 20,
    techMaturity: 15,
    technicalFit: 20,
    techInvestment: 15,
  };

export const purchaseFitEvidenceItemSchema = z.object({
  claim: z.string(),
  sourceUrl: z.string(),
  publisher: z.string().optional(),
  publishedAt: z.string().optional(),
  sourceQuality: z.number().min(0).max(100),
  freshnessScore: z.number().min(0).max(100),
  points: z.number().min(0).max(30),
  ruleMatched: z.string(),
});
export type PurchaseFitEvidenceItem = z.infer<
  typeof purchaseFitEvidenceItemSchema
>;

export const purchaseFitComponentSchema = z.object({
  score: z.number().int().min(0).max(30),
  maxScore: z.number().int().min(1).max(30),
  evidence: z.array(purchaseFitEvidenceItemSchema),
  reason: z.string(),
});
export type PurchaseFitComponentResult = z.infer<
  typeof purchaseFitComponentSchema
>;

export const purchaseFitReportSchema = z.object({
  version: z.literal(PURCHASE_FIT_VERSION),
  score: z.number().int().min(0).max(100),
  minimumThreshold: z.literal(PURCHASE_FIT_MIN_THRESHOLD),
  sectorType: z.enum(["public", "private"]),
  hasFinancialEvidence: z.boolean(),
  eligible: z.boolean(),
  qualificationStatus: z.enum(["READY", "NEEDS_RESEARCH"]),
  disclaimer: z.string(),
  evaluatedAt: z.string(),
  reasons: z.array(z.string()),
  components: z.object({
    financialCapacity: purchaseFitComponentSchema,
    sizeComplexity: purchaseFitComponentSchema,
    techMaturity: purchaseFitComponentSchema,
    technicalFit: purchaseFitComponentSchema,
    techInvestment: purchaseFitComponentSchema,
  }),
});
export type PurchaseFitReport = z.infer<typeof purchaseFitReportSchema>;

const PUBLIC_SECTOR_VERTICALS = new Set<string>([
  "Federal and Central",
  "State, Regional and Local",
]);

export function isPublicSectorVertical(vertical?: string): boolean {
  return Boolean(vertical && PUBLIC_SECTOR_VERTICALS.has(vertical));
}

type RubricRule = {
  id: string;
  regex: RegExp;
  points: number;
  minQuality: number;
};

const PUBLIC_FINANCIAL_RULES: RubricRule[] = [
  {
    id: "pub_budget_large",
    regex:
      /(?:or[çc]amento\s+(?:anual|aprovado|p[úu]blico|de\s+ti)|loa\b|dot[aã][çc][aã]o\s+or[çc]ament[áa]ria|r\$\s*\d+(?:[.,]\d+)?\s*(?:milh[õo]es|bilh[õo]es)|valor\s+estimado\s+de\s+r\$)/i,
    points: 20,
    minQuality: 70,
  },
  {
    id: "pub_procurement",
    regex:
      /(?:pncp|compras\.gov\.br|preg[ãa]o\s+eletr[ôo]nico|licita[çc][ãa]o|edital|contrato\s+p[úu]blico|ata\s+de\s+registro\s+de\s+pre[çc]os|termo\s+de\s+refer[êe]ncia)/i,
    points: 15,
    minQuality: 65,
  },
];

const PRIVATE_FINANCIAL_RULES: RubricRule[] = [
  {
    id: "priv_revenue_public_market",
    regex:
      /(?:faturamento|receita\s+(?:l[íi]quida|bruta|anual)|ebitda|lucro\s+l[íi]quido|b3\b|bolsa\s+de\s+valores|ipo\b|r\$\s*\d+(?:[.,]\d+)?\s*(?:milh[õo]es|bilh[õo]es)|us\$\s*\d+(?:[.,]\d+)?\s*(?:million|billion|m\b|b\b))/i,
    points: 20,
    minQuality: 65,
  },
  {
    id: "priv_funding_capital",
    regex:
      /(?:aporte|rodada|s[ée]rie\s+[a-e]|funding|capital\s+social|investimento\s+de\s+r\$|aquisi[çc][ãa]o|fus[ãa]o|m&a|private\s+equity)/i,
    points: 16,
    minQuality: 60,
  },
  {
    id: "priv_enterprise_scale",
    regex:
      /(?:grande\s+porte|multinacional|grupo\s+empresarial|l[íi]der\s+(?:nacional|de\s+mercado)|capital\s+aberto|relat[óo]rio\s+anual|demonstra[çc][õo]es\s+financeiras)/i,
    points: 12,
    minQuality: 60,
  },
];

const SIZE_COMPLEXITY_RULES: RubricRule[] = [
  {
    id: "size_headcount_enterprise",
    regex:
      /(?:\b(?:[1-9]\d{3,}|\d{1,3}\.\d{3})\+?\s*(?:funcion[áa]rios|colaboradores|servidores|integrantes|profissionais|employees)|\bmais\s+de\s+(?:500|1\.?000|2\.?000|5\.?000)\s+(?:funcion[áa]rios|colaboradores))/i,
    points: 12,
    minQuality: 55,
  },
  {
    id: "size_multi_unit_national",
    regex:
      /(?:filiais|unidades\s+operacionais|centros\s+de\s+distribui[çc][ãa]o|presen[çc]a\s+nacional|opera[çc][ãa]o\s+em\s+todo\s+o\s+brasil|m[úu]ltiplas\s+unidades|campi|lojas\s+f[íi]sicas|omnichannel)/i,
    points: 10,
    minQuality: 55,
  },
];

const TECH_MATURITY_RULES: RubricRule[] = [
  {
    id: "maturity_cloud_api",
    regex:
      /(?:cloud|aws|azure|google\s+cloud|gcp|kubernetes|microsservi[çc]os|microservices|openapi|swagger|api\s+gateway|developer\s+portal|devops|devsecops)/i,
    points: 9,
    minQuality: 55,
  },
  {
    id: "maturity_digital_channels",
    regex:
      /(?:e-?commerce|marketplace|aplicativo|mobile\s+app|portal\s+do\s+cliente|[áa]rea\s+do\s+cliente|plataforma\s+digital|ott|streaming)/i,
    points: 7,
    minQuality: 55,
  },
];

const TECHNICAL_FIT_RULES: RubricRule[] = [
  {
    id: "fit_api_waap_guardicore",
    regex:
      /(?:api\s+security|waf\b|waap\b|web\s+application\s+firewall|firewall\s+de\s+aplica[çc][ãa]o|ddos|bot\s+management|zero\s+trust|microssegmenta[çc][ãa]o|segmenta[çc][ãa]o\s+de\s+rede|ransomware|datacenter|data\s+center|h[íi]brid[ao]|vmware|prote[çc][ãa]o\s+de\s+apis|seguran[çc]a\s+de\s+aplica[çc][õo]es)/i,
    points: 12,
    minQuality: 55,
  },
  {
    id: "fit_exposed_surface",
    regex:
      /(?:apis?\s+p[úu]blicas|integra[çc][õo]es?\s+via\s+api|alto\s+volume\s+de\s+acessos|black\s+friday|checkout|login|autentica[çc][ãa]o|workload|servidor)/i,
    points: 9,
    minQuality: 55,
  },
];

const TECH_INVESTMENT_RULES: RubricRule[] = [
  {
    id: "invest_security_hiring",
    regex:
      /(?:vaga[s]?|contrata[çc][ãa]o|carreiras|ciso\b|appsec|devsecops|cloud\s+security|security\s+engineer|seguran[çc]a\s+da\s+informa[çc][ãa]o|arquiteto\s+de\s+seguran[çc]a)/i,
    points: 9,
    minQuality: 55,
  },
  {
    id: "invest_modernization_rfp",
    regex:
      /(?:transforma[çc][ãa]o\s+digital|moderniza[çc][ãa]o|investimento\s+em\s+(?:ti|tecnologia|nuvem|seguran[çc]a)|rfp\b|edital\s+de\s+ti|migra[çc][ãa]o\s+para\s+(?:nuvem|cloud)|plano\s+estrat[ée]gico\s+de\s+ti)/i,
    points: 8,
    minQuality: 55,
  },
];

function evidenceIdentity(item: EvidenceRecord): string {
  return `${item.sourceUrl.trim().toLowerCase()}::${item.claim.trim().toLowerCase().slice(0, 120)}`;
}

function scoreComponent(input: {
  key: PurchaseFitComponentKey;
  rules: RubricRule[];
  evidence: EvidenceRecord[];
  usedEvidenceKeys: Set<string>;
  extraSignals?: TechnicalSignal[];
  recommendedSolution?: Solution;
}): PurchaseFitComponentResult {
  const maxScore = PURCHASE_FIT_MAX_WEIGHTS[input.key];
  const matchedItems: PurchaseFitEvidenceItem[] = [];
  let total = 0;

  // Sort highest quality + freshness verified facts first so primary evidence wins allocation
  const candidates = [...input.evidence]
    .filter((item) => item.statementKind === "FACT" && item.sourceUrl)
    .sort(
      (a, b) =>
        Number(b.verified) - Number(a.verified) ||
        b.sourceQuality - a.sourceQuality ||
        b.freshnessScore - a.freshnessScore,
    );

  for (const item of candidates) {
    if (total >= maxScore) break;
    const key = evidenceIdentity(item);
    if (input.usedEvidenceKeys.has(key)) continue;

    const text = `${item.claim} ${item.excerpt ?? ""} ${item.sourceTitle ?? ""}`;
    let bestRule: RubricRule | null = null;
    for (const rule of input.rules) {
      if (item.sourceQuality < rule.minQuality) continue;
      if (!rule.regex.test(text)) continue;
      if (!bestRule || rule.points > bestRule.points) {
        bestRule = rule;
      }
    }

    if (
      !bestRule &&
      input.key === "technicalFit" &&
      item.verified &&
      input.recommendedSolution &&
      item.relevantSolutions.includes(input.recommendedSolution) &&
      item.sourceQuality >= 55
    ) {
      bestRule = {
        id: "fit_verified_solution_fact",
        regex: /.*/,
        points: 10,
        minQuality: 55,
      };
    }

    if (!bestRule) continue;

    // Quality & freshness modifier (deterministic, never inflates beyond rule max)
    const qualityFactor =
      item.sourceQuality >= 80 ? 1 : item.sourceQuality >= 65 ? 0.85 : 0.7;
    const freshnessFactor = item.freshnessScore >= 55 ? 1 : 0.75;
    const verifiedFactor = item.verified ? 1 : 0.7;
    const awarded = Math.min(
      maxScore - total,
      Math.max(
        1,
        Math.round(
          bestRule.points * qualityFactor * freshnessFactor * verifiedFactor,
        ),
      ),
    );

    if (awarded <= 0) continue;

    input.usedEvidenceKeys.add(key);
    total += awarded;
    matchedItems.push({
      claim: item.claim.slice(0, 260),
      sourceUrl: item.sourceUrl,
      publisher: item.publisher,
      publishedAt: item.publishedAt,
      sourceQuality: item.sourceQuality,
      freshnessScore: item.freshnessScore,
      points: awarded,
      ruleMatched: bestRule.id,
    });
  }

  // Deterministic technical signals can contribute to techMaturity if still under cap
  if (
    input.key === "techMaturity" &&
    total < maxScore &&
    input.extraSignals?.length
  ) {
    const distinctSignals = Array.from(
      new Map(input.extraSignals.map((sig) => [sig.value, sig])).values(),
    );
    const signalPoints = Math.min(maxScore - total, distinctSignals.length * 2);
    if (signalPoints > 0 && distinctSignals[0]) {
      total += signalPoints;
      matchedItems.push({
        claim: `Sinais técnicos determinísticos detectados: ${distinctSignals
          .slice(0, 4)
          .map((s) => s.value)
          .join(", ")}`,
        sourceUrl: distinctSignals[0].sourceUrl,
        sourceQuality: Math.min(100, distinctSignals[0].confidence),
        freshnessScore: 100,
        points: signalPoints,
        ruleMatched: "maturity_technical_signals",
      });
    }
  }

  return {
    score: Math.min(maxScore, total),
    maxScore,
    evidence: matchedItems,
    reason: matchedItems.length
      ? `${matchedItems.length} evidência(s) verificável(is) pontuada(s) sem duplicação.`
      : "Sem evidência verificável para este componente (0 pontos).",
  };
}

export function calculatePurchaseFitScore(input: {
  vertical?: string;
  recommendedSolution?: Solution;
  evidence: EvidenceRecord[];
  technicalSignals?: TechnicalSignal[];
  now?: Date;
}): PurchaseFitReport {
  const sectorType = isPublicSectorVertical(input.vertical)
    ? ("public" as const)
    : ("private" as const);
  const usedEvidenceKeys = new Set<string>();

  const financialCapacity = scoreComponent({
    key: "financialCapacity",
    rules:
      sectorType === "public"
        ? PUBLIC_FINANCIAL_RULES
        : PRIVATE_FINANCIAL_RULES,
    evidence: input.evidence,
    usedEvidenceKeys,
  });

  const sizeComplexity = scoreComponent({
    key: "sizeComplexity",
    rules: SIZE_COMPLEXITY_RULES,
    evidence: input.evidence,
    usedEvidenceKeys,
  });

  const techInvestment = scoreComponent({
    key: "techInvestment",
    rules: TECH_INVESTMENT_RULES,
    evidence: input.evidence,
    usedEvidenceKeys,
  });

  const technicalFit = scoreComponent({
    key: "technicalFit",
    rules: TECHNICAL_FIT_RULES,
    evidence: input.evidence,
    usedEvidenceKeys,
  });

  const techMaturity = scoreComponent({
    key: "techMaturity",
    rules: TECH_MATURITY_RULES,
    evidence: input.evidence,
    usedEvidenceKeys,
    extraSignals: input.technicalSignals,
  });

  // Secondary allocation: unused verified facts explicitly tagged for the recommended solution
  if (technicalFit.score < technicalFit.maxScore && input.recommendedSolution) {
    const bonus = scoreComponent({
      key: "technicalFit",
      rules: [],
      evidence: input.evidence,
      usedEvidenceKeys,
      recommendedSolution: input.recommendedSolution,
    });
    if (bonus.evidence.length > 0) {
      const remaining = technicalFit.maxScore - technicalFit.score;
      let added = 0;
      for (const ev of bonus.evidence) {
        if (added >= remaining) break;
        const pts = Math.min(remaining - added, ev.points);
        technicalFit.evidence.push({ ...ev, points: pts });
        added += pts;
      }
      technicalFit.score = Math.min(
        technicalFit.maxScore,
        technicalFit.score + added,
      );
      technicalFit.reason = `${technicalFit.evidence.length} evidência(s) verificável(is) pontuada(s) sem duplicação.`;
    }
  }

  const score = Math.min(
    100,
    financialCapacity.score +
      sizeComplexity.score +
      techMaturity.score +
      technicalFit.score +
      techInvestment.score,
  );

  // At least one reliable financial capacity or comparable public budget/contracting evidence
  const hasFinancialEvidence = financialCapacity.evidence.some(
    (item) => item.sourceQuality >= 60 && item.points > 0,
  );

  const reasons: string[] = [];
  if (score < PURCHASE_FIT_MIN_THRESHOLD) {
    reasons.push(
      `ICP (purchaseFitScore) ${score} abaixo do mínimo obrigatório (${PURCHASE_FIT_MIN_THRESHOLD}).`,
    );
  }
  if (!hasFinancialEvidence) {
    reasons.push(
      sectorType === "public"
        ? "Sem evidência confiável de orçamento ou contratação pública comparável (NEEDS_RESEARCH)."
        : "Sem evidência confiável de capacidade financeira ou porte público comparável (NEEDS_RESEARCH).",
    );
  }

  const eligible = score >= PURCHASE_FIT_MIN_THRESHOLD && hasFinancialEvidence;

  return {
    version: PURCHASE_FIT_VERSION,
    score,
    minimumThreshold: PURCHASE_FIT_MIN_THRESHOLD,
    sectorType,
    hasFinancialEvidence,
    eligible,
    qualificationStatus: eligible ? "READY" : "NEEDS_RESEARCH",
    disclaimer:
      "Score determinístico de aderência comercial (ICP) baseado exclusivamente em evidências públicas verificáveis; não representa probabilidade de compra.",
    evaluatedAt: (input.now ?? new Date()).toISOString(),
    reasons,
    components: {
      financialCapacity,
      sizeComplexity,
      techMaturity,
      technicalFit,
      techInvestment,
    },
  };
}

export function evaluateCommercialEligibility(input: {
  vertical: string;
  subsegment: string;
  operatesInBrazil: boolean;
  evidenceScores: EvidenceFirstScores;
  evidence: EvidenceRecord[];
  recommendedSolution: Solution;
  technicalSignals?: TechnicalSignal[];
  now?: Date;
}) {
  const validVertical = isValidVerticalClassification(
    input.vertical,
    input.subsegment,
  );
  const originalGate = passesEvidenceGate(
    input.evidenceScores,
    input.evidence,
    input.recommendedSolution,
  );
  const purchaseFit = calculatePurchaseFitScore({
    vertical: validVertical ? (input.vertical as Vertical) : undefined,
    recommendedSolution: input.recommendedSolution,
    evidence: input.evidence,
    technicalSignals: input.technicalSignals,
    now: input.now,
  });

  const reasons: string[] = [];
  if (!validVertical) {
    reasons.push(
      `Classificação vertical/subvertical inválida (${input.vertical} / ${input.subsegment}).`,
    );
  }
  if (!input.operatesInBrazil) {
    reasons.push("Operação verificável no Brasil não comprovada.");
  }
  reasons.push(...originalGate.reasons, ...purchaseFit.reasons);

  const eligible =
    validVertical &&
    input.operatesInBrazil &&
    originalGate.passed &&
    purchaseFit.eligible;

  return {
    eligible,
    qualificationStatus: eligible
      ? ("READY" as const)
      : ("NEEDS_RESEARCH" as const),
    originalGate,
    purchaseFit,
    reasons,
  };
}
