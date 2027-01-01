import { createHash } from "node:crypto";
import { normalizeDomain, type AnalyzedCompany } from "@/lib/domain";
import {
  collapse,
  mentionsCompany,
  SHARED_DOMAIN,
} from "@/lib/evidence-quote";
import type { SearchResult } from "@/lib/providers/types";

type EvidenceItem = AnalyzedCompany["evidence"][number];
export type QuotedEvidence = EvidenceItem & { quote: string };

const numbersIn = (value: string) => value.match(/\d+(?:[.,]\d+)*/g) ?? [];

/**
 * O mesmo trecho recortado de outro jeito ("... em produção" e "... em
 * produção."). Contaria como mais uma prova na nota. Um recorte maior só entra
 * quando traz número que o anterior não tinha.
 */
export function repeatsQuote(quote: string, known: string) {
  const bare = (value: string) =>
    collapse(value).replace(/^[\s"'“”.,;:]+|[\s"'“”.,;:!]+$/g, "");
  const next = bare(quote);
  const previous = bare(known);
  if (!next || !previous) return next === previous;
  if (previous.includes(next)) return true;
  if (!next.includes(previous)) return false;
  const seen = new Set(numbersIn(previous));
  return numbersIn(next).every((value) => seen.has(value));
}

/**
 * Evidências da atualização que podem ser gravadas na ficha: citação que existe
 * literalmente na fonte indicada e que está no site da empresa ou contém o nome
 * dela. Hipótese e resumo escrito pela IA ficam de fora. De quem é o número
 * continua sendo decisão do fit por produto.
 */
export function quotedEvidenceForCompany(
  evidence: readonly EvidenceItem[],
  sources: readonly SearchResult[],
  company: { names: Array<string | null | undefined>; domain: string },
): QuotedEvidence[] {
  const sourceByUrl = new Map(sources.map((source) => [source.url, source]));
  const domain = normalizeDomain(company.domain);
  const names = company.names.filter((name): name is string => Boolean(name));
  const accepted: QuotedEvidence[] = [];
  for (const item of evidence) {
    const quote = collapse(item.quote ?? "");
    const source = sourceByUrl.get(item.sourceUrl);
    if (!source || !quote || item.kind === "hypothesis") continue;
    if (!collapse(source.content).includes(quote)) continue;
    const host = normalizeDomain(source.url);
    // Mais estrito que na pesquisa: domínio de vários órgãos nunca basta.
    const own =
      !!domain &&
      !SHARED_DOMAIN.test(domain) &&
      (host === domain || host.endsWith(`.${domain}`));
    if (!own && !mentionsCompany(quote, names)) continue;
    if (
      !accepted.some(
        (other) =>
          other.sourceUrl === source.url && repeatsQuote(quote, other.quote),
      )
    )
      accepted.push({ ...item, quote });
  }
  return accepted;
}

/**
 * ID estável por empresa, fonte e citação: repetir a atualização, ou rodar duas
 * ao mesmo tempo, não duplica a evidência.
 */
export function evidenceIdFor(
  companyId: string,
  sourceUrl: string,
  quote: string,
) {
  const hex = createHash("sha256")
    .update(`${companyId}\n${sourceUrl}\n${quote}`)
    .digest("hex");
  // Formato UUID v8 (conteúdo definido pela aplicação, RFC 9562).
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
