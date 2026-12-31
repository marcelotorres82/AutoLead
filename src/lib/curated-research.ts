import { z } from "zod";
import {
  buildEvidenceRecord,
  calculateEvidenceFirstScores,
  detectTechnicalSignals,
  recommendedSolutionFromScores,
  type EvidenceFirstScores,
  type EvidenceRecord,
} from "@/lib/evidence-intelligence";
import {
  normalizeDomain,
  subverticalNames,
  verticalNames,
  type Solution,
} from "@/lib/domain";
import { evaluateCommercialEligibility } from "@/lib/purchase-fit";
import { evaluateProductFit, type ProductFitReport } from "@/lib/product-fit";
import type { SearchResult } from "@/lib/providers/types";

/**
 * Accounts researched by hand or by an assistant on the open web, at no API cost.
 * Every claim must be a literal excerpt of the cited page, so the existing
 * evidence-first rules (verified facts, source quality, freshness, ICP) apply
 * exactly as they do to the automated agents.
 */
export const curatedSourceSchema = z
  .object({
    url: z.string().url(),
    title: z.string().min(3),
    publishedAt: z.string().optional(),
    excerpt: z.string().min(10),
    claim: z.string().min(10),
    kind: z.enum(["fact", "signal", "hypothesis"]).default("fact"),
  })
  .refine(
    (source) =>
      source.excerpt
        .replace(/\s+/g, " ")
        .includes(source.claim.replace(/\s+/g, " ")),
    { message: "A afirmação precisa ser um trecho literal do excerto citado." },
  );

export const curatedAccountSchema = z.object({
  name: z.string().min(2),
  domain: z.string().optional(),
  vertical: z.enum(verticalNames),
  subsegment: z.enum(subverticalNames),
  operatesInBrazil: z.boolean().default(true),
  trigger: z.string().optional(),
  sources: z.array(curatedSourceSchema).min(1),
});

export const curatedResearchFileSchema = z.object({
  researchedAt: z.string(),
  method: z.string().optional(),
  accounts: z.array(curatedAccountSchema).min(1),
});

export type CuratedAccount = z.infer<typeof curatedAccountSchema>;
export type CuratedResearchFile = z.infer<typeof curatedResearchFileSchema>;

export type CuratedAccountScore = {
  name: string;
  domain?: string;
  vertical: string;
  trigger?: string;
  recommendedSolution: Solution;
  scores: EvidenceFirstScores;
  purchaseFitScore: number;
  eligible: boolean;
  qualificationStatus: "READY" | "NEEDS_RESEARCH";
  reasons: string[];
  productFit: ProductFitReport;
  evidence: EvidenceRecord[];
};

export function scoreCuratedAccount(
  account: CuratedAccount,
  now: Date = new Date(),
): CuratedAccountScore {
  const companyDomain = account.domain
    ? normalizeDomain(account.domain)
    : undefined;
  const results: SearchResult[] = account.sources.map((source) => ({
    title: source.title,
    url: source.url,
    content: source.excerpt,
    publishedAt: source.publishedAt,
    provider: "curated-web-research",
  }));
  const evidence = account.sources.map((source, index) =>
    buildEvidenceRecord({
      claim: source.claim,
      kind: source.kind,
      result: results[index],
      companyDomain,
      now,
    }),
  );
  const signals = detectTechnicalSignals(results);
  const scores = calculateEvidenceFirstScores(evidence, signals);
  const recommendedSolution = recommendedSolutionFromScores(scores);
  const eligibility = evaluateCommercialEligibility({
    vertical: account.vertical,
    subsegment: account.subsegment,
    operatesInBrazil: account.operatesInBrazil,
    evidenceScores: scores,
    evidence,
    recommendedSolution,
    technicalSignals: signals,
    now,
  });
  return {
    name: account.name,
    domain: companyDomain,
    vertical: account.vertical,
    trigger: account.trigger,
    recommendedSolution,
    scores,
    purchaseFitScore: eligibility.purchaseFit.score,
    eligible: eligibility.eligible,
    qualificationStatus: eligibility.qualificationStatus,
    reasons: [...new Set(eligibility.reasons)],
    productFit: evaluateProductFit({
      evidence,
      icpScore: eligibility.purchaseFit.score,
      company: { names: [account.name], domain: companyDomain },
    }),
    evidence,
  };
}

export function scoreCuratedResearch(
  file: CuratedResearchFile,
  now: Date = new Date(),
) {
  return file.accounts
    .map((account) => scoreCuratedAccount(account, now))
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        b.purchaseFitScore - a.purchaseFitScore ||
        b.scores.opportunityScore - a.scores.opportunityScore,
    );
}
