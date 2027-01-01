import { normalizeDomain, normalizeName } from "@/lib/domain";
import type { SearchResult } from "@/lib/providers/types";

/** Mínimo aceito pela qualificação (`qualifyCompany`) e pelo schema. */
export const MIN_QUOTE_LENGTH = 30;
const MAX_QUOTE_LENGTH = 1_200;

export const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

/** Domínios compartilhados por vários órgãos: só o próprio host é da empresa. */
export const SHARED_DOMAIN =
  /^(?:[a-z]{2}\.)?(?:gov|jus|leg|mp|mil|def|edu|com|org|net)\.br$/;

function isOwnSource(sourceUrl: string, companyDomain: string) {
  const source = normalizeDomain(sourceUrl);
  const own = normalizeDomain(companyDomain);
  if (!own) return false;
  return (
    source === own || (!SHARED_DOMAIN.test(own) && source.endsWith(`.${own}`))
  );
}

const withoutAccents = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * O trecho contém o nome da empresa como palavra inteira. "Vale" não casa com
 * "não vale a pena": se o nome começa com maiúscula, o trecho também precisa.
 * Conter o nome não garante que o número seja dela; quem decide isso é o fit.
 */
export function mentionsCompany(text: string, names: string[]) {
  const plain = withoutAccents(text);
  return names.some((name) => {
    const tokens = normalizeName(name)
      .replace(/ s a$/, "")
      .split(" ")
      .filter(Boolean);
    if (tokens.join("").length < 2) return false;
    const pattern = new RegExp(
      `(?<![a-z0-9])${tokens.join("[^a-z0-9]+")}(?![a-z0-9])`,
      "gi",
    );
    const capitalized = /^[A-Z]/.test(withoutAccents(name).trim());
    return [...plain.matchAll(pattern)].some(
      ([found]) => !capitalized || /^[A-Z]/.test(found),
    );
  });
}

type QuotedCompany = { names: string[]; domain: string };

function sourcesContaining(text: string, sources: SearchResult[]) {
  return sources.filter((source) => collapse(source.content).includes(text));
}

/**
 * Texto copiado de uma fonte que não é da empresa nem a cita. Como é literal,
 * passaria por fato verificado se fosse gravado no nome dela.
 */
export function isLiteralFromUnrelatedSource(
  text: string,
  company: QuotedCompany,
  sources: SearchResult[],
) {
  const literal = collapse(text);
  if (!literal || mentionsCompany(literal, company.names)) return false;
  const found = sourcesContaining(literal, sources);
  return (
    found.length > 0 &&
    !found.some((source) => isOwnSource(source.url, company.domain))
  );
}

/**
 * Citação devolvida pela IA, aceita só quando existe literalmente numa fonte
 * coletada e está no site da empresa ou contém o nome dela. Devolve a fonte em
 * que o trecho de fato está, preferindo a indicada.
 */
export function verifiedQuote(input: {
  quote: unknown;
  sourceUrl: string;
  company: QuotedCompany;
  sources: SearchResult[];
}): { quote: string; sourceUrl: string } | null {
  if (typeof input.quote !== "string") return null;
  const quote = collapse(input.quote).slice(0, MAX_QUOTE_LENGTH).trim();
  if (quote.length < MIN_QUOTE_LENGTH) return null;
  const named = mentionsCompany(quote, input.company.names);
  const matches = sourcesContaining(quote, input.sources).filter(
    (source) => named || isOwnSource(source.url, input.company.domain),
  );
  const match =
    matches.find((source) => source.url === input.sourceUrl) ?? matches[0];
  return match ? { quote, sourceUrl: match.url } : null;
}
