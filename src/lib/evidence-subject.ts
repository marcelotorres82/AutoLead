import { normalizeDomain, normalizeName } from "@/lib/domain";

/**
 * De quem a frase fala? Compara o nome próprio que é sujeito da oração com os
 * nomes conhecidos da empresa pesquisada. Só responde "outra empresa" quando há
 * um nome explícito que não bate; sem nome ("a empresa tem", "tem") não opina.
 */
export type CompanyIdentity = { names: string[]; domain?: string };

export type SubjectMatcher = {
  /** O número que ocupa [start, end) é atribuído a outro nome? */
  isOtherSubject(text: string, start: number, end: number): boolean;
  /** "1.400 funcionários da Beta". */
  isOtherOwner(text: string, end: number): boolean;
  /** Remove orações de superfície cujo sujeito é outro nome. */
  stripOtherSurfaces(text: string): string;
  /** A página é do site oficial da empresa? */
  isOfficialSource(sourceUrl: string): boolean;
  /**
   * Texto depois do nome da empresa, quando a frase começa por ele. `null` se
   * começa por outra coisa, inclusive nome genérico ("A Companhia"), filial ou
   * nome com algo a mais ("Acme Argentina").
   */
  afterOwnName(sentence: string): string | null;
};

/** Palavras que, em maiúscula, não identificam uma empresa. */
const GENERIC = new Set(
  (
    "a o as os e de da do das dos the of and em no na com sem por para ao " +
    "empresa companhia company grupo group rede banco bank holding instituicao orgao " +
    "varejista fintech startup operadora industria cooperativa hospital universidade " +
    "fabricante distribuidora seguradora transportadora construtora marca negocio " +
    "brasil brazil hoje atualmente agora ainda tambem ja so nao nunca ela ele elas eles " +
    "it they we today currently now que quem isso este esta esse essa " +
    "equipe time quadro efetivo parque infraestrutura ambiente datacenter data center " +
    "operacao unidade fabrica filial planta sede matriz ti rh " +
    "portal site app aplicativo plataforma loja virtual internet banking api apis open " +
    "finance insurance ecommerce commerce marketplace checkout login cliente clientes " +
    "developer developers area digital online web sistema servico servicos " +
    "fornecedor colaborador investidor empresas desenvolvedores pix " +
    "loja lojas drogaria drogarias farmacia supermercado supermercados sao santa santo " +
    "ltda sa inc corp"
  ).split(" "),
);

/** Superfície, cargo ou área da própria empresa: "O Portal RI", "O CEO João". */
const OWN_LEAD =
  /^(?:portal|site|app|aplicativo|plataforma|internet|apis?|checkout|marketplace|ceo|cfo|cio|cto|ciso|diretora?|presidente|area|cluster)(?!\S)/;

const WORD = String.raw`\p{Lu}[\p{L}\d&.'’-]*[\p{L}\d]|\p{Lu}|\p{Ll}\p{Lu}[\p{L}\d]+|\d\p{Lu}+`;
const NAME = String.raw`((?:${WORD})(?:\s+(?:(?:d[aeo]s?|e|&|of|and)\s+)?(?:${WORD}|\d+(?![.,\d]))){0,4})`;
/**
 * Aceita o ramo ("A varejista Beta"), mas não lugar ("A empresa de Campinas"),
 * tecnologia ("O ambiente VMware") nem cargo ("O diretor João").
 */
const DET = String.raw`(?:(?:[Aa]|[Oo]|[Tt]he)\s+(?:(?!(?:d[aeo]s?|em|n[ao]s?|of|in|com|para|ambiente|cluster|parque|data\s?center|infraestrutura|sistema|plataforma|portal|site|app|aplicativo|apis?|[áa]rea|diretora?|presidente|executiv[oa])\s)\p{Ll}+\s+){0,2}?)`;
const ADVERB = String.raw`(?:\s+(?:hoje|j[áa]|atualmente|agora|ainda|tamb[ée]m|now|currently|also))?`;
const APPOSITION = String.raw`(?:,[^.;,]{1,80},|\s+\([^)]{1,60}\))?`;
const COUNT_VERB = String.raw`(?:tem|t[êe]m|tinha|possui|mant[ée]m|emprega|opera|conta|soma|re[úu]ne|administra|ha[sd]|employs|operates|runs|maintains)`;
/** "tem [um quadro de] 5.000": sem outra oração nem "a empresa" no meio. */
const OBJECT_TAIL = String.raw`(?:\s+(?!(?:e|mas|que|and|but|that|while|enquanto|empresa|companhia|company)\s)\p{Ll}+){0,5}`;
/**
 * Sem artigo, o nome só vale no começo da frase ou após conjunção adversativa:
 * em "São Paulo, Bahia e Ceará, emprega 1.400" os nomes são uma lista.
 */
const NAMED_SUBJECT = String.raw`(?:(?:^|(?<!\p{L})(?:mas|enquanto|but|while|Enquanto|While)\s+)${DET}?${NAME}|(?:,\s+|(?<!\p{L})(?:e|and|Segundo|Hoje|Atualmente)\s+|^(?:Em\s+\d{4}|No\s+Brasil|In\s+\d{4})\s+)${DET}${NAME})`;

const DIRECT_SUBJECT = new RegExp(
  `${NAMED_SUBJECT}${APPOSITION}${ADVERB}\\s+${COUNT_VERB}${OBJECT_TAIL}\\s*$`,
  "u",
);
/**
 * "A Beta faturou R$ 2 bi e tem 5.000": o sujeito da primeira oração vale para
 * a segunda. Exige artigo: "Cresceu 20% e tem 5.000" fala da empresa.
 */
const CARRIED_SUBJECT = new RegExp(
  `^${DET}${NAME}${APPOSITION}\\s+\\p{Ll}(?:(?!(?:empresa|companhia|company)(?!\\p{L})).)*\\s(?:e|and)${ADVERB}\\s+${COUNT_VERB}${OBJECT_TAIL}\\s*$`,
  "u",
);
/** "Com 5.000 funcionários, a Beta é líder". Sem artigo pode ser uma pessoa. */
const OPENING_WITH = /^(?:Com|With)\s*$/u;
const SUBJECT_AFTER = new RegExp(
  `^[^.;,]{0,40},\\s+${DET}${NAME}${APPOSITION}\\s+\\p{Ll}`,
  "u",
);
const OWNER_AFTER = new RegExp(`^\\s+(?:d[ao]|of)\\s+${NAME}`, "u");

/** Parte da empresa: "A unidade Acme Campinas". */
const UNIT =
  /(?<!\p{L})(?:unidade|filial|f[áa]brica|planta|subsidi[áa]ria|divis[ãa]o|controlada|subsidiary|unit|branch|plant)(?!\p{L})/iu;
const LEADING_NAME = new RegExp(`^\\s*${DET}?${NAME}`, "u");

const SURFACE_VERB = String.raw`(?:tem|possui|mant[ée]m|opera|oferece|publica|publicou|exp[õo]e|lan[çc]ou|vende|disponibiliza|has|operates|offers|launched|publishes|exposes)`;
const SURFACE_CLAUSE = new RegExp(
  `(?:(^|[.;]\\s+)${DET}?${NAME}|(,\\s+(?:(?:e|mas|and|but)\\s+)?)${DET}${NAME})${APPOSITION}${ADVERB}\\s+${SURFACE_VERB}(?!\\p{L})(?:(?!,?\\s+(?:e|mas|enquanto|and|but|while)\\s+(?:[ao]|the)\\s+(?:empresa|companhia|company|\\p{Lu})|,?\\s+(?:mas|enquanto|but|while|and)\\s+\\p{Lu})[^.;])*`,
  "gu",
);

const SURFACE_WORD =
  /e-?commerce|loja\s+virtual|portal|login|checkout|aplica[çc](?:[ãa]o|[õo]es)\s+web|web\s+applications?|internet\s+banking|[áa]rea\s+do\s+cliente|site\s+transacional|marketplace|(?<!\p{L})apis?(?!\p{L})|openapi|swagger|open\s+(?:banking|finance|insurance)/giu;

/** O ponto de "S.A." e "Ltda." não encerra a frase. Mantém as posições. */
const maskLegalSuffix = (text: string) =>
  text
    .replace(/(?<!\p{L})S\.\s?A\./gu, (m) => "SA".padEnd(m.length))
    .replace(/(?<!\p{L})(Ltda|Inc|Corp)\./gu, "$1 ");

function tokensOf(name: string): string[] {
  return normalizeName(name)
    .split(" ")
    .filter((token) => token && !GENERIC.has(token));
}

/** Início da frase que contém a posição ("1.400" não encerra frase). */
function sentenceBefore(text: string, start: number): string {
  const before = maskLegalSuffix(text.slice(0, start));
  const cut = [...before.matchAll(/[.;!?\n]\s+/g)].at(-1);
  return cut ? before.slice((cut.index ?? 0) + cut[0].length) : before;
}

export function createSubjectMatcher(
  company: CompanyIdentity | undefined,
): SubjectMatcher | null {
  if (!company) return null;
  const domain = company.domain ? normalizeDomain(company.domain) : "";
  const label = domain.split(".")[0] ?? "";
  const known = company.names.filter(Boolean).map((name) => ({
    tokens: tokensOf(name),
    // Siglas usam o nome inteiro: "CSN" é Companhia Siderúrgica Nacional.
    initials: normalizeName(name)
      .split(" ")
      .filter((word) => !/^(?:d[aeo]s?|e|of|and|the)$/.test(word))
      .map((word) => word[0])
      .join(""),
  }));
  // Nome só com palavras genéricas não permite distinguir ninguém.
  if (!known.some((name) => name.tokens.length)) return null;

  const isCompany = (subject: string): boolean => {
    const tokens = tokensOf(subject);
    // "A Companhia", "O Portal do Cliente": não é nome de outra empresa.
    if (!tokens.length || OWN_LEAD.test(normalizeName(subject))) return true;
    const compact = tokens.join("");
    if (label.length >= 3 && (compact === label || tokens[0] === label))
      return true;
    return known.some(
      (name) =>
        name.tokens.length > 0 &&
        (tokens.includes(name.tokens[0]!) ||
          // "Luiza" sozinha cita Magazine Luiza; "Beta Logística" não é
          // "Acme Logística".
          tokens.every((token) => name.tokens.includes(token)) ||
          compact === name.tokens.join("") ||
          (compact.length >= 2 && compact === name.initials)),
    );
  };
  const isOther = (match: RegExpExecArray | null): boolean =>
    Boolean(match?.[1] ?? match?.[2]) && !isCompany((match![1] ?? match![2])!);
  const mentionsCompany = (text: string): boolean =>
    /(?:^|\s)(?:d?[ao]|n[ao]|[àa]|the)\s+(?:empresa|companhia|company)(?!\p{L})/iu.test(
      text,
    ) ||
    tokensOf(text).some(
      (token) =>
        token === label || known.some((name) => name.tokens[0] === token),
    );

  /**
   * Numa frase de outra empresa, só fica a superfície ligada à pesquisada: em
   * "A Beta opera e-commerce e usa a API da Acme", só "API da Acme".
   */
  const ownSurfaces = (clause: string): string =>
    clause
      .split(/,\s+|\s+(?:e|mas|and|but)\s+/u)
      .filter(mentionsCompany)
      .map((part) => {
        const own = [...part.matchAll(SURFACE_WORD)]
          .map((word) => part.slice(word.index))
          .filter(mentionsCompany)
          .at(-1);
        return own ?? part;
      })
      .join(", ");

  return {
    isOtherSubject(text, start, end) {
      const before = sentenceBefore(text, start);
      const direct = DIRECT_SUBJECT.exec(before);
      if (direct) return isOther(direct);
      if (OPENING_WITH.test(before))
        return isOther(SUBJECT_AFTER.exec(text.slice(end)));
      return isOther(CARRIED_SUBJECT.exec(before));
    },
    isOtherOwner: (text, end) => isOther(OWNER_AFTER.exec(text.slice(end))),
    stripOtherSurfaces: (text) =>
      maskLegalSuffix(text).replace(
        SURFACE_CLAUSE,
        (clause: string, start, first, comma, second) =>
          // "A Beta vende no marketplace da Acme" comprova o da Acme.
          isCompany(first ?? second)
            ? clause
            : `${start ?? comma ?? ""} ${ownSurfaces(clause)} `,
      ),
    isOfficialSource(sourceUrl) {
      if (!domain) return false;
      const host = normalizeDomain(sourceUrl);
      return host === domain || host.endsWith(`.${domain}`);
    },
    afterOwnName(sentence) {
      const match = LEADING_NAME.exec(sentence);
      const name = match?.[1];
      if (!match || !name) return null;
      const tokens = tokensOf(name);
      const exact = known.some(
        (own) =>
          own.tokens[0] === tokens[0] &&
          tokens.every((token) => own.tokens.includes(token)),
      );
      if (!tokens.length || !exact || UNIT.test(match[0])) return null;
      return sentence.slice(match[0].length);
    },
  };
}
