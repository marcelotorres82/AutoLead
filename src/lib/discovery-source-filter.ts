/**
 * Filtros puros que decidem se um resultado de busca pode virar uma empresa.
 *
 * Regra geral: na dúvida, o resultado é descartado. Uma página de fórum,
 * pergunta, agendamento ou curso não é uma empresa, e o título de uma página
 * não é o nome de uma empresa.
 */

/** Domínios de conteúdo gerado por usuários, perguntas, blogs e mídia. */
export const NON_COMPANY_DOMAINS = [
  "reddit.com",
  "redd.it",
  "stackoverflow.com",
  "stackexchange.com",
  "superuser.com",
  "serverfault.com",
  "askubuntu.com",
  "quora.com",
  "brainly.com",
  "brainly.com.br",
  "answers.com",
  "yahoo.com",
  "medium.com",
  "substack.com",
  "github.com",
  "gitlab.com",
  "pinterest.com",
  "pinterest.com.br",
  "tiktok.com",
  "threads.net",
  "tumblr.com",
  "wordpress.com",
  "blogspot.com",
  "blogger.com",
  "wix.com",
  "scribd.com",
  "slideshare.net",
  "issuu.com",
  "academia.edu",
  "researchgate.net",
  "studocu.com",
  "passeidireto.com",
  "docplayer.com.br",
  "wikihow.com",
  "wiktionary.org",
  "wikipedia.org",
  "dicio.com.br",
  "significados.com.br",
  "todamateria.com.br",
  "brasilescola.uol.com.br",
  "mundoeducacao.uol.com.br",
  "tripadvisor.com",
  "tripadvisor.com.br",
  "trustpilot.com",
  "archive.org",
  "t.me",
  "telegram.me",
  "whatsapp.com",
  "discord.com",
  "spotify.com",
  "soundcloud.com",
  "vimeo.com",
  "twitch.tv",
  "youtube.com",
  "youtu.be",
] as const;

/** Subdomínios que apontam para um serviço ou área do site, não para a empresa. */
const SERVICE_SUBDOMAIN_LABELS = new Set([
  "agendamento",
  "agenda",
  "resultados",
  "exames",
  "login",
  "webmail",
  "mail",
  "forum",
  "foruns",
  "forums",
  "comunidade",
  "community",
  "answers",
  "ajuda",
  "help",
  "suporte",
  "support",
  "docs",
  "blog",
  "status",
  "elearning",
  "moodle",
  "ead",
  "aluno",
  "alunos",
]);

/** Caminhos típicos de fórum, pergunta, comentário ou wiki. */
const NON_COMPANY_PATH_REGEX =
  /\/(?:r|u|user|users|questions?|perguntas?|preguntas?|forums?|foruns?|topic|topico|thread|threads|t|comments|discussion|discussao|wiki|answers?|respostas?)\//i;

/** Sufixos públicos de dois níveis comuns no Brasil e no exterior. */
const TWO_LEVEL_PUBLIC_SUFFIXES = new Set([
  "com.br",
  "net.br",
  "org.br",
  "edu.br",
  "gov.br",
  "ind.br",
  "art.br",
  "srv.br",
  "tur.br",
  "inf.br",
  "co.uk",
  "com.ar",
  "com.mx",
  "com.pt",
  "edu.et",
  "co.jp",
]);

/** TLDs genéricos usados por empresas brasileiras. */
const GENERIC_TLDS = new Set([
  "com",
  "net",
  "org",
  "io",
  "co",
  "ai",
  "app",
  "tech",
  "digital",
  "online",
  "site",
  "store",
  "shop",
  "group",
  "global",
  "info",
  "biz",
]);

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return null;
  }
}

function matchesDomain(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Domínio registrável: agendamento.amaissaude.com.br → amaissaude.com.br. */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  const take = TWO_LEVEL_PUBLIC_SUFFIXES.has(lastTwo) ? 3 : 2;
  return labels.slice(-take).join(".");
}

/** Rótulo da marca no domínio: amaissaude.com.br → amaissaude. */
export function domainBrandLabel(host: string): string {
  return registrableDomain(host).split(".")[0] ?? "";
}

export type SourceRejection =
  | "invalid_url"
  | "non_company_domain"
  | "foreign_domain"
  | "service_subdomain"
  | "forum_or_question_path"
  | "question_title";

const QUESTION_TITLE_REGEX =
  /\?|^\s*(?:pq|porque|por que|por qu[eé]|como|qual|quais|quando|onde|o que|quem|what|how|why|when|where|who|c[oó]mo|cu[aá]l|d[oó]nde|qu[eé])\b/i;

export function looksLikeQuestion(title: string) {
  return QUESTION_TITLE_REGEX.test(title);
}

/**
 * Diz por que um resultado de busca não pode ser fonte de uma empresa nova.
 * Retorna null quando o resultado pode seguir para a extração.
 */
export function rejectNonCompanySource(result: {
  url: string;
  title?: string;
}): SourceRejection | null {
  const host = hostnameOf(result.url);
  if (!host) return "invalid_url";
  if (NON_COMPANY_DOMAINS.some((domain) => matchesDomain(host, domain)))
    return "non_company_domain";

  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  if (tld !== "br" && !GENERIC_TLDS.has(tld)) return "foreign_domain";

  const registrable = registrableDomain(host);
  if (host !== registrable) {
    const subdomainLabels = host
      .slice(0, host.length - registrable.length - 1)
      .split(".");
    if (subdomainLabels.some((label) => SERVICE_SUBDOMAIN_LABELS.has(label)))
      return "service_subdomain";
  }

  let pathname = "/";
  try {
    pathname = new URL(result.url).pathname;
  } catch {
    return "invalid_url";
  }
  if (NON_COMPANY_PATH_REGEX.test(pathname.endsWith("/") ? pathname : `${pathname}/`))
    return "forum_or_question_path";

  if (result.title && looksLikeQuestion(result.title)) return "question_title";
  return null;
}

function normalizeForMatch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\+/g, "mais")
    .replace(/&/g, "e")
    .replace(/[^a-z0-9]/g, "");
}

const CORPORATE_SUFFIX_REGEX =
  /\b(?:s\.?\/?a\.?|ltda\.?|eireli|holding|grupo|group|companhia|cia\.?)(?=\s|$)/i;

/**
 * Nome da empresa a partir de um resultado de busca, só quando ele é
 * confirmado pelo domínio ou por um sufixo societário. Nunca usa o título
 * inteiro de uma página como nome. Retorna null quando não há nome confiável.
 */
export function resolveCompanyName(title: string, host: string): string | null {
  if (!title.trim() || looksLikeQuestion(title)) return null;
  const brand = normalizeForMatch(domainBrandLabel(host));
  const segments = title
    .split(/\s+[|\-–—:·]\s+|\s*[|–—·]\s*/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  for (const segment of segments) {
    const words = segment.split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > 6 || segment.length > 60) continue;
    if (/^(home|in[ií]cio|sobre|quem somos|bem-vindo|portal|vagas|contato|login)\b/i.test(segment))
      continue;
    const normalized = normalizeForMatch(segment);
    if (normalized.length < 2) continue;
    const brandMatch =
      brand.length >= 3 &&
      (normalized === brand ||
        (normalized.length >= 3 && brand.includes(normalized)) ||
        (normalized.includes(brand) && normalized.length <= brand.length + 12));
    if (brandMatch) return segment;
    if (CORPORATE_SUFFIX_REGEX.test(segment) && words.length <= 5) return segment;
  }
  return null;
}

export type StoredCompanyAudit = {
  suspect: boolean;
  reasons: string[];
};

const DETERMINISTIC_TEMPLATE = "atua no mercado brasileiro no segmento de";

/**
 * Diz se uma empresa já salva parece ter vindo de uma página que não é empresa.
 * Só lê; quem decide a limpeza é uma pessoa.
 */
export function auditStoredCompany(company: {
  name: string;
  domain: string | null;
  description?: string | null;
  sourceUrl?: string | null;
}): StoredCompanyAudit {
  const reasons: string[] = [];
  const domain = (company.domain ?? "").trim().toLowerCase();
  const url = company.sourceUrl?.trim() || (domain ? `https://${domain}/` : "");
  if (!url) reasons.push("sem_dominio");
  else {
    const rejection = rejectNonCompanySource({ url, title: company.name });
    if (rejection) reasons.push(rejection);
  }
  if (looksLikeQuestion(company.name) && !reasons.includes("question_title"))
    reasons.push("question_title");
  const fromRules = (company.description ?? "").includes(DETERMINISTIC_TEMPLATE);
  if (fromRules && domain && !resolveCompanyName(company.name, domain))
    reasons.push("nome_nao_confirmado_pelo_dominio");
  return { suspect: reasons.length > 0, reasons };
}
