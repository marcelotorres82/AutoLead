import type { SubjectMatcher } from "@/lib/evidence-subject";

/**
 * Trecho que cita clientes ("soluções para clientes", "servidores de clientes").
 *
 * Sozinha, a expressão não diz de quem é o dado: num provedor, o número pode
 * ser do cliente. Por isso o padrão é não decidir. Só voltam a valer as formas
 * fechadas abaixo, em que o nome da empresa pesquisada é o sujeito do verbo
 * ligado ao número ou à superfície.
 */
const CLIENTS = String.raw`(?:(?:para|de)\s+(?:seus\s+|os\s+)?clientes|for\s+(?:its\s+|their\s+)?(?:clients|customers))`;
const CLIENT_MENTION = new RegExp(CLIENTS, "i");

export const mentionsClients = (text: string) => CLIENT_MENTION.test(text);

/**
 * Estudo de caso ou depoimento: o sujeito costuma ser o cliente. "Use cases" e
 * "casos de uso" descrevem o produto e não contam.
 */
const CASE_STUDY =
  /(?<!\p{L})(?:(?<!use\s)cases?|casos?\s+de(?!\s+uso)|estudos?\s+de\s+caso|depoimentos?|testimonials?|success\s+stor(?:y|ies))(?!\p{L})/iu;

const ADVERB = String.raw`(?:(?:hoje|j[áa]|atualmente|agora|ainda|tamb[ée]m|now|currently|also)\s+)?`;
const WORD = String.raw`(?!(?:que|cuj[oa]s?|onde|quem|qual|quais|cada|uma?|which|whose|who|where|each|one)(?!\p{L}))\p{Ll}[\p{L}-]*`;
/** ", fornecedora de soluções para clientes corporativos," */
const APPOSITION = String.raw`(?:,[^,.;]{1,120},)?`;
/** "desenvolve soluções para clientes corporativos e": o sujeito se mantém. */
const CLIENT_CLAUSE = String.raw`(?:\s+${WORD}){1,8}?\s+(?:para|for)\s+(?:(?:seus|os|its|their)\s+)?(?:clientes|clients|customers)(?:\s+${WORD}){0,4}?\s+(?:e|and)`;
/**
 * Verbo no singular e colado ao número. "Gerencia", "opera" e "hospeda" ficam
 * de fora: num provedor, falam também do parque dos clientes.
 */
const OWNS = String.raw`(?:tem|possui|emprega|conta\s+com|has|employs)(?:\s+(?:um\s+)?(?:quadro|total)\s+de)?`;
const OWN_COUNT = new RegExp(
  `^${APPOSITION}(?:${CLIENT_CLAUSE})?\\s+${ADVERB}${OWNS}\\s*$`,
  "u",
);
/**
 * O que pode vir depois do número: nada, ou uma oração completa sobre a oferta
 * ("... e desenvolve soluções para clientes"). "na área de TI", "sob gestão" e
 * "dos clientes" mudam o sentido do número e deixam pendente. Retomadas também:
 * "e vende essa capacidade para clientes".
 */
const OFFER_WORD = String.raw`(?!(?:ess[ea]s?|est[ea]s?|isso|tod[oa]s?|parte|eles|elas|them|this|that|these|those|all|part)(?!\p{L}))${WORD}`;
const CLOSED_TAIL = new RegExp(
  `^(?:\\s+(?:no\\s+total|ao\\s+todo|pr[óo]prios|diretos|in\\s+total))?(?:(?:,|,?\\s+(?:e|and))\\s+${ADVERB}(?:oferece|desenvolve|fornece|presta|vende|entrega|cria|produz|offers|develops|provides|delivers|sells)(?:\\s+${OFFER_WORD}){1,6}?\\s+(?:para|for)\\s+(?:(?:seus|os|its|their)\\s+)?(?:clientes|clients|customers)(?:\\s+(?:corporativos|empresariais|finais))?)?\\s*[.;!]?\\s*$`,
  "u",
);

/** Provedor de infraestrutura: "tem 2.000 servidores" pode ser o que ele vende. */
const INFRA_PROVIDER =
  /nuvem|cloud|hosped|hosting|host(?:s|ed)?(?!\p{L})|data\s?cent|infraestrutura|infrastructure|coloca|backup|gerenciad|managed|provedor|provider|terceiriza|outsourc|(?<!\p{L})TI(?!\p{L})/iu;
/** Estrutura interna ("equipe de TI", "data center próprio") não é oferta. */
const OWN_INFRA =
  /(?:equipe|time|[áa]rea|departamento|diretoria|ger[êe]ncia)\s+de\s+TI(?!\p{L})|(?:data\s?center|infraestrutura|nuvem)\s+(?:pr[óo]pri[oa]|privad[oa]|intern[oa])|(?:own|private|in-house)\s+(?:data\s?center|infrastructure|cloud)/giu;
/** Num fornecedor de software, "usuários corporativos" podem ser do produto. */
const STAFF_USERS =
  /intern|workforce|active\s+directory|(?<!\p{L})ad(?!\p{L})|microsoft\s+365|office\s+365|google\s+workspace/iu;

/**
 * Superfície como objeto direto e frase encerrada logo depois: "tem experiência
 * em e-commerce" ou "portal para clientes, hoje desativado" não comprovam.
 */
const SURFACE_DETERMINER = String.raw`(?:(?:um|uma|o|a|as|seu|sua|suas|novo|nova|novas|an?|the|its|new)\s+){0,3}`;
const SURFACE_ADJECTIVE = String.raw`(?:\s+(?:p[úu]blicas?|pr[óo]pri[oa]s?|abertas?|exclusiv[oa]s?|online|digital|digitais|public|open|own))?`;
const SURFACE_END = String.raw`\s*[.;!]?\s*$`;
/**
 * "Tem portal para clientes" é superfície própria. E-commerce e marketplace
 * ficam de fora: "oferece e-commerce para clientes" descreve um fornecedor.
 */
const OWN_CLIENT_SURFACE = new RegExp(
  `^${APPOSITION}\\s+${ADVERB}(?:tem|possui|lan[çc]ou|disponibiliza|oferece|has|launched|offers)\\s+${SURFACE_DETERMINER}(?:portal|internet\\s+banking|APIs?|apis?)${SURFACE_ADJECTIVE}\\s+(?:para|for)\\s+(?:(?:seus|os|its|their)\\s+)?(?:clientes|clients|customers)${SURFACE_END}`,
  "u",
);
/** Sem citar clientes na frase, valem também e-commerce e marketplace. */
const OWN_SURFACE = new RegExp(
  `^${APPOSITION}\\s+${ADVERB}(?:tem|possui|opera|mant[ée]m|lan[çc]ou|has|operates|launched)\\s+${SURFACE_DETERMINER}(?:portal|internet\\s+banking|[Ee]-?commerce|loja\\s+virtual|marketplace|APIs?|apis?)${SURFACE_ADJECTIVE}${SURFACE_END}`,
  "u",
);

const METRIC_WORD =
  /servidor|servers?(?!\p{L})|(?<!\p{L})vms?(?!\p{L})|m[áa]quinas|machines|funcion[áa]ri|colaborador|empregad|employees|trabalhador|usu[áa]rio|users|licen[çc]as|contas\s+corporativas/iu;
const CLIENT_WORD = /client|customer/iu;

/** O ponto de "S.A." não encerra a frase. Mantém as posições. */
const maskLegalSuffix = (text: string) =>
  text
    .replace(/(?<!\p{L})S\.\s?A\./gu, (m) => "SA".padEnd(m.length))
    .replace(/(?<!\p{L})(Ltda|Inc|Corp)\./gu, "$1 ");

/** Frases com a posição de início; "1.400" não encerra frase. */
function sentencesOf(text: string) {
  const masked = maskLegalSuffix(text);
  const sentences: Array<{ start: number; text: string }> = [];
  let start = 0;
  for (const cut of masked.matchAll(/[.;!?\n]\s+/g)) {
    const end = cut.index + cut[0].length;
    sentences.push({ start, text: masked.slice(start, end) });
    start = end;
  }
  sentences.push({ start, text: masked.slice(start) });
  return sentences;
}

const bare = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .replace(/[\s.;!?]+$/, "")
    .trim();

/**
 * A alegação pode ser um recorte da fonte ("tem 2.000 servidores" de "tem 2.000
 * servidores de clientes"). Se a frase continua na fonte, o recorte não decide.
 */
function isCutShort(sentence: string, excerpt: string) {
  const own = bare(sentence);
  return sentencesOf(excerpt).some(({ text }) => {
    const source = bare(text);
    return source !== own && source.includes(own);
  });
}

/** As outras frases da alegação e da fonte, que podem desmentir esta. */
const otherSentences = (sentence: string, claim: string, excerpt: string) =>
  [...sentencesOf(claim), ...sentencesOf(excerpt)]
    .map(({ text }) => bare(text))
    .filter((text) => text && text !== bare(sentence));

/** "Eles pertencem a clientes": retoma o número sem repetir a métrica. */
const CLIENT_OWNERSHIP =
  /(?:pertenc|(?<!\p{L})(?:s[ãa]o|[ée]|eram?)\s+(?:todos\s+)?d[aeo]s?\s|belong|owned\s+by)[^.;]*(?:client|customer)/iu;

/** Outra frase liga a métrica, ou a mesma contagem, a clientes? */
const countDisputed = (others: string[], count: string) =>
  others.some(
    (text) =>
      // `count` inclui a métrica ("2.000 servidores"), não só o número.
      text.includes(bare(count)) ||
      (CLIENT_WORD.test(text) && METRIC_WORD.test(text)) ||
      CLIENT_OWNERSHIP.test(text),
  );

const SURFACE_MENTION =
  /^(?:mas\s+)?(?:el[ea]s?|ess[ea]s?|est[ea]s?|it|this|they)(?!\p{L})|portal|internet\s+banking|e-?commerce|loja\s+virtual|marketplace|(?<!\p{L})apis?(?!\p{L})/iu;
/** Encerrada, futura, em teste ou de outro dono. */
const SURFACE_DISAVOWED =
  /desativ|descontinu|encerr|fora\s+do\s+ar|fech(?:ou|ad)|ser[áa](?!\p{L})|estar[áa](?!\p{L})|previst|homologa|sandbox|testes?(?!\p{L})|n[ãa]o\s|pertenc|(?<!\p{L})[ée]\s+d[aeo]\s|shut\s+down|discontinued|deactivated|offline|will\s+be|planned|staging|(?<!\p{L})not(?!\p{L})|no\s+longer|belong|owned\s+by/iu;
const surfaceDisputed = (others: string[]) =>
  others.some(
    (text) => SURFACE_MENTION.test(text) && SURFACE_DISAVOWED.test(text),
  );

/** O número em [start, end) é da empresa, apesar de o trecho citar clientes? */
export function isOwnCountDespiteClients(
  item: { claim: string; excerpt?: string },
  metric: "servers" | "employees" | "workforceUsers",
  start: number,
  end: number,
  matcher: SubjectMatcher | null,
): boolean {
  const { claim, excerpt = "" } = item;
  const context = `${claim} ${excerpt}`;
  if (!matcher || CASE_STUDY.test(context)) return false;
  const count = claim.slice(start, end);
  if (
    metric === "servers" &&
    INFRA_PROVIDER.test(context.replace(OWN_INFRA, " "))
  )
    return false;
  if (metric === "workforceUsers" && !STAFF_USERS.test(count)) return false;
  const sentence = sentencesOf(claim).findLast((part) => part.start <= start);
  if (!sentence) return false;
  const rest = matcher.afterOwnName(
    sentence.text.slice(0, start - sentence.start),
  );
  return (
    rest !== null &&
    OWN_COUNT.test(rest) &&
    CLOSED_TAIL.test(sentence.text.slice(end - sentence.start)) &&
    !isCutShort(sentence.text, excerpt) &&
    !countDisputed(otherSentences(sentence.text, claim, excerpt), count)
  );
}

/** Frases que comprovam superfície própria num trecho que cita clientes. */
export function ownSurfaceDespiteClients(
  item: { claim: string; excerpt?: string },
  matcher: SubjectMatcher | null,
): string {
  const { claim, excerpt = "" } = item;
  if (!matcher || CASE_STUDY.test(`${claim} ${excerpt}`)) return "";
  return sentencesOf(claim)
    .filter(({ text }) => {
      const rest = matcher.afterOwnName(text);
      return (
        rest !== null &&
        (OWN_CLIENT_SURFACE.test(rest) || OWN_SURFACE.test(rest)) &&
        !isCutShort(text, excerpt) &&
        !surfaceDisputed(otherSentences(text, claim, excerpt))
      );
    })
    .map(({ text }) => text)
    .join(" ");
}
