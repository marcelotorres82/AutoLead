import {
  isOwnCountDespiteClients,
  mentionsClients,
  ownSurfaceDespiteClients,
} from "@/lib/client-context";
import type { EvidenceRecord } from "@/lib/evidence-intelligence";
import {
  createSubjectMatcher,
  type CompanyIdentity,
  type SubjectMatcher,
} from "@/lib/evidence-subject";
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
  /**
   * Fato verificado cujo sujeito é um nome que não bate com a empresa. Pode ser
   * marca própria: não confirma nem reprova, mas um valor baixo impede confirmar.
   */
  otherSubject?: boolean;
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

/** Começo e fim de palavra que respeitam acentos (o \\b do JS não respeita). */
const WORD_START = String.raw`(?<!\p{L})`;
const WORD_END = String.raw`(?!\p{L})`;
/**
 * O número só é movimentação, plano ou parte quando é objeto direto do verbo
 * ("demitiu 300", "vai contratar mais 200"). Com qualquer outra palavra no meio
 * ("comprou a rival e fechou o ano com 1.200") ele continua valendo como total,
 * para que um total baixo nunca seja escondido.
 */
function directObjectOf(verbs: string): RegExp {
  return new RegExp(
    `${WORD_START}(?:${verbs})(?:\\s+(?:mais|outr[oa]s|nov[oa]s|de|another|more))*\\s*$`,
    "iu",
  );
}
const HEADCOUNT = String.raw`(?:(?:o|seu|its|the)\s+)?(?:quadro|efetivo|workforce|headcount)(?:\s+de\s+(?:pessoal|funcion[áa]rios))?`;
/** Planos e projeções ("vai contratar", "terá"): ainda não são fato. */
const PLANNED = directObjectOf(
  String.raw`(?:vai|v[ãa]o|ir[áa]|ir[ãa]o|pretendem?|planejam?|prev[êe]|prev[êe]em|deve|devem|dever[áa]|dever[ãa]o)\s+(?:contratar|admitir|demitir|desligar|cortar|comprar|adquirir|instalar|ativar|ter|chegar\s+a|(?:expandir|ampliar|aumentar|reduzir)\s+${HEADCOUNT}\s+(?:para|em))|ter[áa]|ter[ãa]o|contratar[áa]|contratar[ãa]o|demitir[áa]|demitir[ãa]o|ativar[áa]|(?:will|plans?\s+to|intends?\s+to|expects?\s+to)\s+(?:have|hire|reach|buy|add|cut|lay\s+off)`,
);
/** Saídas: não informam o total nem são parte dele. */
const REDUCTION = directObjectOf(
  String.raw`demit(?:iu|iram|ir|e|em)|demiss(?:[ãa]o|[õo]es)(?:\s+em\s+massa)?(?:\s+dos|\s+ating(?:e|em|iu|iram))?|deslig(?:ou|aram|ar|amentos?)|dispens(?:ou|aram|ar)|cort(?:ou|aram|ar|es?)|desativ(?:ou|aram|ar)|aposent(?:ou|aram)|vend(?:eu|eram|er)|(?:reduz(?:iu|iram|ir)?|cut)\s+${HEADCOUNT}\s+(?:em|by)|la(?:id|ying)\s+off|layoffs?\s+of|fired|cut|decommissioned`,
);
/** Totais que deixaram de valer. */
const FORMER_TOTAL = directObjectOf(
  String.raw`j[áa]\s+teve|chegou\s+a\s+ter|used\s+to\s+have`,
);
/**
 * Entradas e ações sobre parte. Para empregados não informam o total; para
 * servidores e licenças comprovam um mínimo ("contratou 80 VMs na AWS").
 */
const ADDITION = directObjectOf(
  String.raw`contrat(?:ou|aram|ar)|contrata[çc](?:[ãa]o|[õo]es)|admiti(?:u|ram)|trein(?:ou|aram|ar)|capacit(?:ou|aram|ar)|(?:ampliou|aumentou)\s+${HEADCOUNT}\s+em|(?:comprou|adquiriu)(?:\s+(?:uma\s+)?empresa\s+com)?|compraram|adquiriram|hired|trained|bought`,
);
/** Parte do parque ou do quadro: comprova um mínimo, nunca reprova. */
const SUBSET_VERB = directObjectOf(
  String.raw`migr(?:ou|aram)|virtualiz(?:ou|aram)|instal(?:ou|aram)|ating(?:iu|iram)|afet(?:ou|aram)|criptograf(?:ou|aram)|compromet(?:eu|eram)|migrated|encrypted|affected|compromised`,
);
/**
 * Exige um local em maiúscula ("a fábrica de Betim emprega"): "a fábrica de
 * calçados Acme tem" pode ser a própria empresa.
 */
const SUBSET_SITE =
  /(?<!\p{L})(?:[Aa]|[Nn]a|[Dd]a)\s+(?:nova\s+)?(?:unidade|f[áa]brica|filial|planta)\s+(?:de|do|da|em|no|na)\s+(?!Brasil)\p{Lu}\p{L}+(?:\s+\p{Lu}\p{L}+)?\s+(?:emprega|tem|possui|opera|conta\s+com)\s*$/u;
const REDUCTION_AFTER = new RegExp(
  `^\\s*(?:(?:foram|ser[ãa]o|were|will\\s+be|have\\s+been)\\s+(?:demitid|desligad|dispensad|desativad|vendid|laid\\s+off|fired|decommissioned)|(?:demitid|dispensad)[oa]s${WORD_END})`,
  "iu",
);
const ADDITION_AFTER =
  /^\s*(?:foram|were|have\s+been)\s+(?:contratad|admitid|treinad|capacitad|hired|trained)/iu;
const PLANNED_AFTER =
  /^\s*(?:ser[ãa]o|will\s+be)\s+(?:contratad|admitid|treinad|capacitad|comprad|adquirid|instalad|ativad|hired|trained|bought|installed)/iu;
const SUBSET_AFTER =
  /^\s*(?:foram|were)\s+(?:migrad|virtualizad|comprad|adquirid|instalad|atingid|afetad|criptografad|comprometid|migrated|bought|encrypted|affected|compromised)/iu;
/** "demitiu 1.200 funcionários em São Paulo e 900 funcionários no Rio". */
const LIST_LINK =
  /^(?:\s+(?:em|no|na|in|at)\s+\p{L}+(?:\s+\p{L}+){0,2})?\s*,?\s*(?:e|and)(?:\s+(?:outr[oa]s|mais|another))*\s*$/iu;

/**
 * Outra empresa citada no trecho. Sem flag "i": nomes próprios dependem da
 * maiúscula. "Cliente" fica de fora porque, em estudo de caso de fornecedor,
 * costuma ser a própria empresa pesquisada.
 */
const RIVAL = String.raw`(?:empresas?\s+)?(?:rival|rivais|concorrentes?|competitors?)(?:\s+(?:diret[oa]s?|loca(?:l|is)|naciona(?:l|is)|do\s+setor)(?!\p{L}))?`;
const PARTNER = String.raw`(?:empresas?\s+)?(?:parceir[oa]s?|fornecedor(?:as?|es)?|partners?|suppliers?|vendors?)`;
const PROPER_NAME = String.raw`(?:\s+(?:(?:e|and)\s+)?\p{Lu}[\p{L}\d]*){0,4}`;
/** "Concorrentes como Beta, Gama e Delta". */
const EXAMPLES = String.raw`(?:,?\s+(?:como|such\s+as|like)\s+(?:[ao]s?\s+)?\p{Lu}[\p{L}\d]*(?:(?:,\s+|\s+(?:e|and)\s+|\s+)(?:[ao]s?\s+)?\p{Lu}[\p{L}\d]*){0,5},?)?`;
const DETERMINER = String.raw`(?:[AaOo]s?|[Uu]ma?|[Ss]uas?|[Ss]eus?|[Nn]oss[oa]s?|[Oo]utr[oa]s|[Tt]od[oa]s\s+[ao]s|[Tt]he|[Ii]ts|[Oo]ur|[Tt]heir)\s+(?:principa(?:l|is)\s+|maior(?:es)?\s+|main\s+)?`;
/**
 * Plural dispensa artigo: "Concorrentes têm 5.000 funcionários". Com verbo no
 * singular o sujeito é a empresa: "após superar rivais e concorrentes tem 5.000".
 */
const BARE_RIVALS = String.raw`(?:[Ee]mpresas\s+)?(?:[Rr]ivais|[Cc]oncorrentes|[Cc]ompetitors)${EXAMPLES}(?!\s+(?:(?:hoje|j[áa]|atualmente|tamb[ée]m|now|currently|also)\s+)?(?:tem|tinha|possui|mant[ée]m|emprega|opera|conta|soma|oferece|publica|publicou|exp[õo]e|lan[çc]ou|vende|has|employs|operates|offers|publishes)(?!\p{L}))`;
/**
 * Parceiro e fornecedor só sem nome: "a fornecedora Acme" pode ser a própria
 * empresa pesquisada.
 */
const THIRD_PARTY_NAME = String.raw`(?:${DETERMINER}(?:${RIVAL}(?:${PROPER_NAME}|${EXAMPLES})|${PARTNER})|${BARE_RIVALS})`;
/**
 * Terceiro como sujeito: abre a oração ou é retomado por "que". Em "depois de
 * comprar a rival tem 1.400", o sujeito é a empresa.
 */
const thirdPartySubject = (name: string) =>
  String.raw`(?:(?:^|[.;,]\s*|(?<!\p{L})(?:e|mas|enquanto|and|but|while|[Ee]nquanto|[Ww]hile)\s+)${name}|(?<!\p{L})(?:[Dd])?${name},?\s+(?:que|which))(?:\s+(?:hoje|j[áa]|atualmente|tamb[ée]m|now|currently|also))?`;
/** "A rival tem 1.400": colado ao número, senão o sujeito pode ser outro. */
const THIRD_PARTY_BEFORE = new RegExp(
  `${thirdPartySubject(THIRD_PARTY_NAME)}\\s+(?:t[eê]m|tinham?|possu(?:i|em)|mant[ée]m|mantêm|empregam?|operam?|contam?(?:\\s+hoje)?\\s+com|somam?|ha[sd]|have|employs?|operates?)(?:\\s+(?:hoje|atualmente|juntas|juntos))?\\s*$`,
  "u",
);
/** "The competitor's workforce is 5,000", "o quadro da rival é de 5.000". */
const RIVAL_POSSESSIVE_BEFORE = new RegExp(
  `(?<!\\p{L})(?:${RIVAL}${PROPER_NAME}['’]s?(?:\\s+(?:total\\s+)?(?:workforce|headcount|staff)\\s+(?:is|has|of|totals|reached))?|(?:quadro|efetivo)\\s+d[ao]s?\\s+${RIVAL}${PROPER_NAME}\\s+(?:[ée]\\s+de|tem|soma|conta\\s+com))\\s*$`,
  "u",
);
/** "1.400 funcionários da rival". */
const ownedBy = (owner: string) =>
  new RegExp(
    `^\\s+(?:d[ao]s?|de(?:\\s+uma?)?|of)\\s+(?:suas?\\s+|seus?\\s+|its\\s+|the\\s+|a\\s+)?${owner}(?!\\p{L})`,
    "u",
  );
const RIVAL_OWNER = ownedBy(RIVAL);
/** Não vale para servidores: "80 servidores do fornecedor Dell" são da empresa. */
const PARTNER_OWNER = ownedBy(PARTNER);
/**
 * Estados e grandes cidades. Lista fechada: "Na Acme, são 1.400" é a empresa, e
 * "no Brasil" continua valendo como total da operação pesquisada.
 */
const REGION = String.raw`(?:S[ãa]o\s+Paulo|Rio(?:\s+de\s+Janeiro|\s+Grande\s+do\s+(?:Sul|Norte))?|Minas(?:\s+Gerais)?|Belo\s+Horizonte|Esp[íi]rito\s+Santo|Vit[óo]ria|Paran[áa]|Curitiba|Santa\s+Catarina|Florian[óo]polis|Joinville|Porto\s+Alegre|Bahia|Salvador|Sergipe|Aracaju|Alagoas|Macei[óo]|Pernambuco|Recife|Para[íi]ba|Jo[ãa]o\s+Pessoa|Cear[áa]|Fortaleza|Piau[íi]|Teresina|Maranh[ãa]o|S[ãa]o\s+Lu[íi]s|Par[áa]|Bel[ée]m|Amap[áa]|Macap[áa]|Amazonas|Manaus|Roraima|Boa\s+Vista|Rond[ôo]nia|Porto\s+Velho|Acre|Rio\s+Branco|Tocantins|Palmas|Goi[áa]s|Goi[âa]nia|Distrito\s+Federal|Bras[íi]lia|Mato\s+Grosso(?:\s+do\s+Sul)?|Cuiab[áa]|Campo\s+Grande|Campinas|Guarulhos|Osasco|Barueri|Betim|Contagem|Uberl[âa]ndia)`;
/**
 * Sigla do estado, sempre em maiúsculas: "em SP", "no RJ". PR e MS ficam de
 * fora: também são relações públicas ("Vendas, PR e jurídico") e Microsoft.
 */
const STATE_CODE = String.raw`(?:A[CLMP]|BA|CE|DF|ES|GO|M[AGT]|P[ABEI]|R[JNORS]|S[CEP]|TO)`;
/**
 * Cidades cujo nome também é outra coisa ("no Natal", "na Serra"): só valem
 * depois de "em".
 */
const CITY = String.raw`(?:Natal|Santos|Sorocaba|Ribeir[ãa]o\s+Preto|S[ãa]o\s+Jos[ée]\s+d(?:os\s+Campos|o\s+Rio\s+Preto|os\s+Pinhais)|S[ãa]o\s+Bernardo(?:\s+do\s+Campo)?|Santo\s+Andr[ée]|S[ãa]o\s+Caetano(?:\s+do\s+Sul)?|Diadema|Mau[áa]|Jundia[íi]|Piracicaba|Bauru|Cajamar|Taubat[ée]|Niter[óo]i|Duque\s+de\s+Caxias|Nova\s+Igua[çc]u|S[ãa]o\s+Gon[çc]alo|Petr[óo]polis|Maca[ée]|Volta\s+Redonda|Juiz\s+de\s+Fora|Montes\s+Claros|Ipatinga|Extrema|Londrina|Maring[áa]|Cascavel|Ponta\s+Grossa|Blumenau|Chapec[óo]|Itaja[íi]|Jaragu[áa]\s+do\s+Sul|Crici[úu]ma|Caxias\s+do\s+Sul|Novo\s+Hamburgo|Canoas|Pelotas|Feira\s+de\s+Santana|Cama[çc]ari|Olinda|Caruaru|Campina\s+Grande|Mossor[óo]|Juazeiro(?:\s+do\s+Norte)?|An[áa]polis|Aparecida\s+de\s+Goi[âa]nia|Rondon[óo]polis|Dourados|Tr[êe]s\s+Lagoas|Vila\s+Velha|Serra)`;
/** Qualquer município seguido da sigla: "Pindamonhangaba (SP)", "Itu/SP". */
const CITY_WITH_STATE = String.raw`\p{Lu}\p{L}+(?:\s+(?:d[aeo]s?\s+)?\p{Lu}\p{L}+){0,3}(?:\s*[-–/,]\s*${STATE_CODE}|\s+${STATE_CODE}|\s*\(${STATE_CODE}\))`;
/** "Na cidade de Santos": o tipo do lugar dispensa a lista fechada. */
const NAMED_PLACE = String.raw`(?:(?:[Nn]a\s+cidade|[Nn]o\s+(?:munic[íi]pio|estado))\s+d[aeo]|[Ii]n\s+the\s+(?:city|state)\s+of)\s+\p{Lu}\p{L}+(?:\s+(?:d[aeo]s?\s+)?\p{Lu}\p{L}+){0,3}`;
const IN_REGION = String.raw`(?:${NAMED_PLACE}|(?:[Ee]m|[Ii]n)\s+(?:${CITY_WITH_STATE}|${CITY})|(?:[Ee]m|[Nn][oa]|[Ii]n)\s+(?:${REGION}|${STATE_CODE}))`;
/** Resto do nome do lugar: "Santos (SP)", "São Bernardo do Campo", "Itu/SP". */
const REGION_TAIL = String.raw`(?:\s+d[aeo]s?\s+\p{Lu}\p{L}+)?(?:\s*[-–/,(]?\s*(?:${STATE_CODE}|PR|MS)\)?(?!\p{L}))?`;
/** "Em São Paulo, [a empresa] tem 1.400": abre a frase e vai até o número. */
const REGION_BEFORE = new RegExp(
  `(?:^|[.;]\\s*)${IN_REGION},?\\s+(?:(?:[ao]|the)\\s+(?:empresa|companhia|company|\\p{Lu}[\\p{L}\\d]*)\\s+)?(?:tem|tinha|possui|mant[ée]m|emprega|opera|conta\\s+com|s[ãa]o|has|employs|operates)\\s*$`,
  "u",
);
/**
 * "Tem 1.400 funcionários em São Paulo". "Na Bahia Mineração" é nome de empresa
 * e "sua única sede" cobre a empresa inteira.
 */
const REGION_AFTER = new RegExp(
  `^(?:\\s+(?:in)?diretos)?\\s+${IN_REGION}(?!\\p{L})(?!\\s+(?!${STATE_CODE}(?!\\p{L}))\\p{Lu})(?!${REGION_TAIL},?\\s+(?:sua|its)\\s+(?:[úu]nica|only))`,
  "u",
);

/** O local cobre a empresa inteira: "onde fica sua única fábrica". */
const WHOLE_COMPANY_AFTER =
  /^[^.;]{0,60}?,\s+(?:onde\s+(?:fica|est[áa])\s+(?:a\s+)?sua\s+[úu]nica|seu\s+quadro\s+total)(?!\p{L})/u;

/** Verbo de total colado ao número: "... e tem 1.400 funcionários". */
const STOCK_ANCHOR = new RegExp(
  `${WORD_START}(?:tem|tinha|possui|mant[ée]m|emprega|opera|restam|restaram|s[ãa]o|com|has|employs|operates)\\s*$`,
  "iu",
);

/**
 * Frases inteiras em que o segundo número é, sem dúvida, o quadro atual:
 * "[A empresa] demitiu 300 funcionários e [hoje] tem 5.000 funcionários." ou
 * "... e 5.000 funcionários seguem na empresa.". A forma é fechada de propósito:
 * outro sujeito (rival, filial), local, prazo ou oração a mais deixa pendente.
 */
const COMPANY_SUBJECT = String.raw`^\s*(?:(?:a\s+(?:empresa|companhia)|the\s+company)\s+)?`;
const MOVEMENT_OPENING = new RegExp(
  `${COMPANY_SUBJECT}(?:(?:vai\\s+)?(?:contratar|demitir)|contratou|admitiu|treinou|capacitou|demitiu|desligou|dispensou|cortou|j[áa]\\s+teve|hired|trained|laid\\s+off|fired|used\\s+to\\s+have)\\s*$`,
  "iu",
);
const CURRENT_TOTAL_LINK =
  /^\s*,?\s*(?:e|mas|and|but)\s+(?:(?:hoje|agora|atualmente|ainda|now|currently|still)\s+)?(?:tem|possui|emprega|has|employs)\s*$/iu;
const CURRENT_TOTAL_END =
  /^\s*(?:(?:no\s+total|ao\s+todo|in\s+total)\s*)?\.?\s*$/iu;
const REMAINING_LINK = /^\s*,?\s*(?:e|mas|and|but)\s*$/iu;
const REMAINING_END =
  /^\s+(?:ainda\s+|still\s+)?(?:seguem|continuam|permanecem|remain)\s+(?:na\s+(?:empresa|companhia)|(?:at|with|in)\s+the\s+company)\s*\.?\s*$/iu;

function isExplicitCurrentTotal(
  text: string,
  found: RawObservation[],
  index: number,
): boolean {
  const [movement, total] = found;
  if (index !== 1 || found.length !== 2 || !movement || !total) return false;
  if (movement.metric !== "employees" || total.metric !== "employees")
    return false;
  if (!["reduction", "flow", "planned"].includes(movement.scope)) return false;
  if (!MOVEMENT_OPENING.test(text.slice(0, movement.start))) return false;
  const link = text.slice(movement.end, total.start);
  const end = text.slice(total.end);
  return (
    (CURRENT_TOTAL_LINK.test(link) && CURRENT_TOTAL_END.test(end)) ||
    (REMAINING_LINK.test(link) && REMAINING_END.test(end))
  );
}

type CountScope =
  "total" | "subset" | "reduction" | "flow" | "planned" | "thirdParty";

/** O número é o total da empresa, uma parte, uma movimentação ou um plano? */
function countScope(
  text: string,
  start: number,
  end: number,
  metric: MetricKind,
): CountScope {
  const before = text.slice(Math.max(0, start - 100), start);
  const after = text.slice(end);
  const addition: CountScope = metric === "employees" ? "flow" : "subset";
  if (
    RIVAL_OWNER.test(after) ||
    (metric !== "servers" && PARTNER_OWNER.test(after)) ||
    THIRD_PARTY_BEFORE.test(before) ||
    RIVAL_POSSESSIVE_BEFORE.test(before)
  )
    return "thirdParty";
  if (PLANNED_AFTER.test(after) || PLANNED.test(before)) return "planned";
  if (REDUCTION_AFTER.test(after) || REDUCTION.test(before)) return "reduction";
  if (FORMER_TOTAL.test(before)) return "flow";
  if (ADDITION_AFTER.test(after) || ADDITION.test(before)) return addition;
  // "A unidade de Betim emprega 800": o total é da unidade.
  if (
    SUBSET_AFTER.test(after) ||
    SUBSET_VERB.test(before) ||
    SUBSET_SITE.test(before) ||
    (!WHOLE_COMPANY_AFTER.test(after) &&
      (REGION_AFTER.test(after) || REGION_BEFORE.test(before)))
  )
    return "subset";
  return "total";
}

const METRIC_NOUNS: Record<MetricKind, string> = {
  servers: String.raw`(?:servidores\s+\(?(?:f[íi]sicos|virtuais|de\s+aplica[çc][ãa]o|linux|windows|em\s+(?:data\s*center|nuvem))|servers\b|vms\b|m[áa]quinas\s+virtuais|virtual\s+machines|hosts\s+f[íi]sicos)`,
  employees: String.raw`(?:funcion[áa]rios|colaboradores|empregados|employees|trabalhadores|servidores\s+(?:p[úu]blicos|efetivos|ativos\s+no\s+quadro))`,
  workforceUsers: String.raw`(?:usu[áa]rios\s+(?:internos|corporativos|de\s+rede|de\s+ti|ativos\s+(?:no|em)\s+(?:ad|active\s+directory|microsoft\s+365|office\s+365|google\s+workspace))|contas\s+corporativas|licen[çc]as\s+(?:de\s+usu[áa]rio|microsoft\s+365|office\s+365|google\s+workspace)|(?:workforce|internal|corporate)\s+users)`,
};

/** Trechos que falam de terceiros (CVE, incidentes globais), não da empresa. */
const WRONG_ENTITY_CONTEXT =
  /\bcve-\d{4}-\d+|vulnerabilidade|vulnerability|no\s+mundo|worldwide|globalmente|globally|em\s+todo\s+o\s+mundo|expostos?\s+na\s+internet|exposed\s+on\s+the\s+internet|grupo\s+controlador|controladora|holding|parent\s+company|empresa[- ]m[ãa]e/i;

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
  scope: CountScope;
  otherSubject?: boolean;
  /** Total atual inequívoco: a movimentação ao lado não o torna parcial. */
  explicitTotal?: boolean;
  min: number;
  max: number;
  approximate: boolean;
  matchedText: string;
  start: number;
  end: number;
};

function findRawObservations(
  text: string,
  subject: SubjectMatcher | null,
): RawObservation[] {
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
          scope: countScope(text, start, end, metric),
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
          scope: countScope(text, start, end, metric),
          ...bounds,
          matchedText: match[0].trim(),
          start,
          end,
        });
      }
    }
  }
  // Itens de uma lista herdam o sentido do primeiro ("demitiu 300 e 200").
  found.sort((a, b) => a.start - b.start);
  found.forEach((obs, index) => {
    const previous = found[index - 1];
    obs.otherSubject =
      subject?.isOtherSubject(text, obs.start, obs.end) ||
      // "80 servidores físicos da Dell" são da empresa: só vale para pessoas.
      (obs.metric === "employees" && subject?.isOtherOwner(text, obs.end)) ||
      (previous?.otherSubject &&
        LIST_LINK.test(text.slice(previous.end, obs.start)));
    if (obs.scope === "total" && isExplicitCurrentTotal(text, found, index)) {
      obs.explicitTotal = true;
      return;
    }
    if (
      previous &&
      // "Demitiu 300 funcionários e 2.000 funcionários no Rio": o local torna o
      // número parcial, mas ele continua sendo item da lista de demissões.
      (obs.scope === "total" ||
        (obs.scope === "subset" && REGION_AFTER.test(text.slice(obs.end)))) &&
      // O dono vale para a lista toda: "a rival tem 900 VMs e 80 servers".
      (previous.metric === obs.metric || previous.scope === "thirdParty") &&
      LIST_LINK.test(text.slice(previous.end, obs.start))
    )
      obs.scope = previous.scope;
  });
  return found;
}

export function extractMetricObservations(
  evidence: EvidenceRecord[],
  company?: CompanyIdentity,
): MetricObservation[] {
  const matcher = createSubjectMatcher(company);
  const observations: MetricObservation[] = [];
  const seen = new Map<string, number>();
  for (const item of evidence) {
    // Métricas vêm só da alegação verificada; o restante do excerpt pode
    // falar de outra coisa. O contexto completo serve apenas para rejeitar.
    const context = `${item.claim} ${item.excerpt ?? ""}`;
    const notDecisive = isDecisiveEvidence(item);
    const wrongEntity = WRONG_ENTITY_CONTEXT.test(context);
    const citesClients = mentionsClients(context);
    // No site oficial, outro nome costuma ser marca da própria empresa.
    const subject = matcher?.isOfficialSource(item.sourceUrl) ? null : matcher;
    const raw = findRawObservations(item.claim, subject);
    for (const obs of raw) {
      // Várias contagens da mesma métrica na mesma fonte podem ser parciais
      // ("49 físicos e 30 virtuais"): nenhuma delas reprova sozinha.
      const distinctSameMetric = new Set(
        raw
          .filter(
            // Uma saída só fica de fora quando este número é claramente o
            // total: vem antes dela ou logo após um verbo de total. Senão pode
            // ser outro item da lista de demissões e não reprova a empresa.
            (o) =>
              o.metric === obs.metric &&
              (o === obs || o.scope !== "thirdParty") &&
              !(
                o.scope === "reduction" &&
                (obs.start < o.start ||
                  STOCK_ANCHOR.test(item.claim.slice(0, obs.start)))
              ),
          )
          .map((o) => `${o.min}|${o.max}`),
      );
      const partial =
        !obs.explicitTotal &&
        (distinctSameMetric.size > 1 || obs.scope === "subset");
      const bounds = {
        min: obs.min,
        max: partial ? Infinity : obs.max,
        approximate: obs.approximate,
      };
      const key = `${item.sourceUrl}|${obs.metric}|${bounds.min}|${bounds.max}|${bounds.approximate}|${Boolean(obs.otherSubject)}`;
      let ignoredReason: string | undefined;
      if (notDecisive) ignoredReason = notDecisive;
      else if (obs.negated)
        ignoredReason = "Métrica aparece negada no trecho; não é prova.";
      else if (obs.scope === "flow" || obs.scope === "reduction")
        ignoredReason =
          "Número de movimentação ou total antigo (demissão, contratação, desativação), não o total atual da empresa.";
      else if (obs.scope === "thirdParty")
        ignoredReason =
          "Número de outra empresa (concorrente, parceiro ou fornecedor).";
      else if (obs.scope === "planned")
        ignoredReason = "Número planejado ou projetado; ainda não é fato.";
      else if (
        wrongEntity ||
        (citesClients &&
          !isOwnCountDespiteClients(
            item,
            obs.metric,
            obs.start,
            obs.end,
            matcher,
          ))
      )
        ignoredReason =
          "Trecho cita CVE, contexto global, clientes ou grupo controlador; métrica pode não ser da empresa.";
      else if (bounds.approximate)
        ignoredReason = "Valor aproximado ou estimado não comprova o limite.";
      const otherSubject = !ignoredReason && Boolean(obs.otherSubject);
      if (otherSubject)
        ignoredReason =
          "O trecho atribui o número a outro nome; confirmar se é a empresa.";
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
        ...(otherSubject ? { otherSubject } : {}),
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
  const fail =
    verdicts.includes("FAIL") ||
    // Pode ser marca da própria empresa: impede confirmar, mas não reprova.
    (pass &&
      all.some((o) => o.otherSubject && o.max !== null && o.max < minimum));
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

const SURFACE_NOUN = String.raw`(?:e-?commerce|loja\s+virtual|portal|aplica[çc](?:[ãa]o|[õo]es)\s+web|web\s+applications?|internet\s+banking|site\s+transacional|marketplace|apis?(?!\p{L}))`;
/**
 * Superfície planejada ou encerrada. O substantivo precisa ser o objeto direto
 * do verbo ("encerrou 2025 com alta no e-commerce" fala de superfície atual), e
 * o trecho termina onde pode começar uma superfície atual ("e já opera...").
 */
const SURFACE_NOT_CURRENT = new RegExp(
  `${WORD_START}(?:(?:vai|v[ãa]o|ir[áa]|ir[ãa]o|deve|pretendem?|planejam?|prev[êe]|estudam?|will|plans?\\s+to|intends?\\s+to)\\s+(?:lan[çc]ar|criar|publicar|abrir|desenvolver|implantar|ter|o\\s+lan[çc]amento\\s+de|launch|build|create|publish)|lan[çc]ar[áa]|encerrou|descontinuou|desativou|fechou|shut\\s+down|discontinued)\\s+(?:(?:os?|as?|uma?|seus?|suas?|nov[oa]s?|pr[óo]pri[oa]s?|its|an|the|new)\\s+){0,3}${SURFACE_NOUN}(?:(?!\\s+(?:(?:e|and)\\s+(?:j[áa]\\s+)?(?:tem|possui|opera|mant[ée]m|segue|oferece|publica|exp[õo]e|vende|has|operates|offers)|em|n[oa]s?|seus?|suas?|al[ée]m|para|com\\s+[ao]s?)(?!\\p{L}))[^.;,\\n])*|${SURFACE_NOUN}\\s+foi\\s+(?:encerrad|descontinuad|desativad)[oa]`,
  "giu",
);

/**
 * "Encerrou o marketplace e as APIs seguem ativas.": só a segunda superfície é
 * atual. Forma fechada: dono, prazo, ambiente ou ressalva deixam pendente.
 */
const OTHER_SURFACE_ACTIVE = new RegExp(
  `${COMPANY_SUBJECT}(?:encerrou|descontinuou|desativou|fechou|vai\\s+lan[çc]ar|shut\\s+down|discontinued|will\\s+launch)\\s+(?:(?:os?|as?|uma?|seus?|suas?|its|an|the)\\s+)?(${SURFACE_NOUN})\\s+(?:e|mas|and|but)\\s+(?:(?:os?|as?|its|the)\\s+)?(${SURFACE_NOUN})(?:\\s+(?:p[úu]blicas?|pr[óo]pri[oa]s?|d[oe]\\s+clientes?|ainda|tamb[ée]m|still))?\\s+(?:seguem?|continuam?|permanecem?|est[áa]|est[ãa]o|remains?|continues?|is|are)\\s+(?:ativ[oa]s?|no\\s+ar|em\\s+(?:opera[çc][ãa]o|produ[çc][ãa]o)|active|live|online)\\s*\\.?\\s*$`,
  "iu",
);

/**
 * Superfície de outra empresa. "Portal do parceiro" e "portal do fornecedor"
 * são da própria empresa; "API do parceiro" não. "API para parceiros" também é
 * própria e não casa.
 */
const THIRD_PARTY_SURFACE = new RegExp(
  `(?:${SURFACE_NOUN}\\s+(?:\\p{L}+\\s+)?(?:d[ao]s?|de(?:\\s+uma?)?)\\s+(?:suas?\\s+|seus?\\s+)?${RIVAL}|(?<!\\p{L})apis?\\s+(?:p[úu]blicas?\\s+)?(?:d[ao]s?|de\\s+uma?)\\s+(?:suas?\\s+|seus?\\s+)?${PARTNER}|${RIVAL}['’]s?\\s+${SURFACE_NOUN}|${PARTNER}['’]s?\\s+apis?)s?(?!\\p{L})`,
  "giu",
);
/**
 * "A concorrente opera e-commerce ...", até a frase voltar para a empresa. Só
 * concorrente: "o parceiro vende no marketplace da empresa" comprova a dela.
 */
const THIRD_PARTY_CLAUSE = new RegExp(
  `${thirdPartySubject(`(?:${DETERMINER}${RIVAL}(?:${PROPER_NAME}|${EXAMPLES})|${BARE_RIVALS})`)}\\s+(?:t[eê]m|possu(?:i|em)|mant[ée]m|mantêm|operam?|oferecem?|publicam?|publicou|publicaram|exp[õo]em?|lan[çc]ou|lan[çc]aram|vendem?|has|have|operates?|offers?|launched|publish(?:es)?)(?!\\p{L})(?![^.;\\n]*(?:\\s(?:da|na)\\s+(?:empresa|companhia)|company['’]s))(?:(?!,?\\s+(?:e|mas|por[ée]m|j[áa]|enquanto|and|but|while)\\s+(?:[ao]|the)\\s+(?:empresa|companhia|company|\\p{Lu})|,?\\s+(?:but|while|and)\\s+\\p{Lu}|,\\s+(?:[ao]|the)\\s+(?:empresa|companhia|company|\\p{Lu}))[^.;\\n])*`,
  "gu",
);
/**
 * Só em ambiente de teste: ainda não é superfície exposta em produção. "Em
 * testes de carga" e "em sandbox e em produção" falam de algo já no ar.
 */
const TEST_ENVIRONMENT = String.raw`(?:em|n[oa]|in)\s+(?:(?:um\s+)?ambiente\s+de\s+|fase\s+de\s+|a\s+)?(?:sandbox|homologa[çc][ãa]o|testes?|staging)(?!\p{L})(?!\s+(?:de\s|A\/B))(?!(?:(?!\s(?:n[ãa]o|sem|not|no|without)\s)[^.;\n])*(?:produ[çc][ãa]o|production)(?!\s+(?:(?:est[áa]\s+)?(?:previst|planejad|programad)|planned|expected|scheduled)))`;
/**
 * "A API de pagamentos", "a API para clientes, bancos e parceiros". Com artigo
 * ou outra superfície depois do "e", começa outro assunto e o trecho para ali.
 */
const COMPLEMENT_WORD = String.raw`(?!(?:e|que|cuj[oa]s?|onde|enquanto|mas|quando|est[áa]|est[ãa]o|and|but|which|while|where|whose|is|are)\s)\p{L}+`;
const SURFACE_COMPLEMENT = String.raw`(?:\s+(?:de|d[ao]s?|para|for)(?:\s+${COMPLEMENT_WORD}){1,4}?(?:(?:\s*,\s*|\s+(?:e|and)\s+)(?!(?:[ao]s?|uma?|seus?|suas?|j[áa]|the|its)\s|${SURFACE_NOUN})${COMPLEMENT_WORD}(?:\s+${COMPLEMENT_WORD})?){0,3}?)?`;
/** "API Pix", "portal Acme Pro": nome do produto colado à superfície. */
const SURFACE_LABEL = String.raw`(?:(?:\s+(?!${SURFACE_NOUN}|(?:de|d[ao]s?|para|for)\s)${COMPLEMENT_WORD}){1,2}?)?`;
const TEST_ONLY_SURFACE = new RegExp(
  `${SURFACE_NOUN}(?:\\s+(?:p[úu]blicas?|pr[óo]pri[oa]s?))?${SURFACE_LABEL}${SURFACE_COMPLEMENT},?\\s+(?:(?:ainda|s[óo]|still)\\s+)?(?:(?:(?:est[áa]|est[ãa]o|segue|seguem|is|are)\\s+)?(?:ainda\\s+)?(?:(?:dispon[íi]vel|dispon[íi]veis|expost[oa]s?|publicad[oa]s?|available|exposed|published)\\s+)?(?:apenas|somente|s[óo]|only)\\s+(?:(?:est[áa]|est[ãa]o)\\s+)?(?:dispon[íi]vel\\s+|dispon[íi]veis\\s+|available\\s+)?|(?:est[áa]|est[ãa]o|seguem?|continuam?|permanecem?|is|are)\\s+(?:ainda\\s+|atualmente\\s+|still\\s+|currently\\s+)?|(?=(?:em|in)\\s+(?:ambiente\\s+de\\s+|fase\\s+de\\s+)?(?:sandbox|homologa|staging)))${TEST_ENVIRONMENT}`,
  "giu",
);

/** Ignora hífen e plural: as três primeiras letras distinguem os tipos. */
const surfaceKind = (noun: string) =>
  noun.toLowerCase().replace("-", "").slice(0, 3);

/** Parte da alegação que pode comprovar superfície atual. */
function currentSurfaceText(
  claim: string,
  subject: SubjectMatcher | null,
): string {
  const [, ended, active] = OTHER_SURFACE_ACTIVE.exec(claim) ?? [];
  // "Encerrou a API e a API segue ativa" se contradiz: não comprova.
  if (ended && active && surfaceKind(ended) !== surfaceKind(active))
    return active;
  // Encerradas e planejadas saem primeiro: em "encerrou a API da rival e a API
  // própria", apagar antes o objeto do verbo faria a segunda parecer atual.
  const own = claim
    .replace(SURFACE_NOT_CURRENT, " ")
    .replace(THIRD_PARTY_CLAUSE, " ")
    .replace(THIRD_PARTY_SURFACE, " ")
    .replace(TEST_ONLY_SURFACE, " ");
  // Por último: cortar antes o sujeito deixaria "e o portal" da rival órfão.
  return subject?.stripOtherSurfaces(own) ?? own;
}

function evaluateSurfaceProduct(
  product: "WAAP" | "API Security",
  evidence: EvidenceRecord[],
  matcher: SubjectMatcher | null,
): Omit<ProductFitResult, "product"> {
  const textRegex = product === "WAAP" ? WEB_APP_TEXT : API_TEXT;
  const types =
    product === "WAAP"
      ? new Set(["application", "ecommerce"])
      : new Set(["api", "integration"]);
  const context = (item: EvidenceRecord) =>
    `${item.claim} ${item.excerpt ?? ""}`;
  /** Parte da alegação que fala da empresa; vazia se pode ser de clientes. */
  const ownClaim = (item: EvidenceRecord) =>
    mentionsClients(context(item))
      ? ownSurfaceDespiteClients(item, matcher)
      : item.claim;
  // Negações verificadas sobre esta superfície contam como evidência contrária.
  const negatives = evidence.filter(
    (item) =>
      !isDecisiveEvidence(item) &&
      SURFACE_NEGATION.test(item.claim) &&
      textRegex.test(item.claim),
  );
  const related = evidence.filter((item) => {
    const text = context(item);
    if (WRONG_ENTITY_CONTEXT.test(text) || !ownClaim(item)) return false;
    if (SURFACE_NEGATION.test(text) || MEDIA_MENTION.test(text)) return false;
    return (
      item.relevantSolutions.includes(product) ||
      types.has(item.type) ||
      textRegex.test(item.claim)
    );
  });
  // Tags amplas (relevantSolutions/type) só indicam potencial: confirmar
  // exige menção explícita de aplicação web / API na alegação verificada.
  // Trechos sobre planos ou serviços encerrados não provam superfície atual.
  const decisive = related.filter(
    (item) =>
      !isDecisiveEvidence(item) &&
      textRegex.test(
        currentSurfaceText(
          ownClaim(item),
          matcher?.isOfficialSource(item.sourceUrl) ? null : matcher,
        ),
      ),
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
  /** Sem identidade, nomes próprios no trecho não são conferidos. */
  company?: CompanyIdentity;
}): ProductFitReport {
  const observations = extractMetricObservations(input.evidence, input.company);
  const matcher = createSubjectMatcher(input.company);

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
    ...evaluateSurfaceProduct("WAAP", input.evidence, matcher),
  };
  const api: ProductFitResult = {
    product: "API Security",
    ...evaluateSurfaceProduct("API Security", input.evidence, matcher),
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
