import { agentNames, type AgentName } from "@/lib/agents/registry";
import { dateInSaoPaulo } from "@/lib/domain";

/**
 * Data (BRT) da execução de `/pesquisar`. Usa o `message.date` do Telegram,
 * que é o mesmo em todos os reenvios do update; o relógio do servidor só
 * entra quando a data falta ou é inválida.
 */
export function telegramResearchDate(
  messageDateSeconds: number | undefined,
  now: Date = new Date(),
) {
  if (
    typeof messageDateSeconds === "number" &&
    Number.isSafeInteger(messageDateSeconds) &&
    messageDateSeconds > 0
  ) {
    return dateInSaoPaulo(new Date(messageDateSeconds * 1000));
  }
  return dateInSaoPaulo(now);
}

export type TelegramCommand =
  | { type: "help" }
  | { type: "list"; limit: number }
  | { type: "radar"; limit: number }
  | { type: "rfp"; limit: number }
  | { type: "incidents"; limit: number }
  | { type: "status" }
  | { type: "pause"; target: AgentName | "ALL" }
  | { type: "resume"; target: AgentName | "ALL" }
  | {
      type: "feedback";
      companyQuery: string;
      rating: "GOOD_FIT" | "FALSE_POSITIVE";
      reason?: string;
    }
  | { type: "verticals" }
  | { type: "vertical"; query: string; limit: number }
  | { type: "research"; query?: string }
  | { type: "forbidden"; reason: string }
  | { type: "unknown" };

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 30;

const FORBIDDEN_CHAT_COMMAND_REGEX =
  /^\/?(?:shell|sh|bash|cmd|powershell|exec|eval|sql|query|drop|delete|migrate|deploy|publish|merge|push|env|secrets?)\b|;\s*(?:drop|delete|alter|insert|update)\s+/i;

function parseLimit(value?: string) {
  if (!value || !/^\d+$/.test(value)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Number(value)));
}

export function normalizeTelegramText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function resolveAgentTarget(raw?: string): AgentName | "ALL" | null {
  if (!raw || ["all", "todos", "tudo", "geral"].includes(raw.toLowerCase())) {
    return "ALL";
  }
  const upper = raw.toUpperCase().replace(/[^A-Z_]/g, "");
  if (upper === "AEGIS" || upper === "HERMES") return "AEGIS_HERMES";
  if (agentNames.includes(upper as AgentName)) return upper as AgentName;
  return null;
}

export function parseTelegramCommand(text: string): TelegramCommand {
  const trimmed = text.trim();
  if (!trimmed) return { type: "unknown" };

  if (FORBIDDEN_CHAT_COMMAND_REGEX.test(trimmed)) {
    return {
      type: "forbidden",
      reason:
        "Comandos de shell, SQL, deploy, merge ou leitura de segredos não são permitidos via Telegram.",
    };
  }

  const [rawCommand, ...parts] = trimmed.split(/\s+/);
  const command = rawCommand.toLowerCase().replace(/@[^\s]+$/, "");

  if (["/start", "/ajuda", "/help"].includes(command)) return { type: "help" };
  if (command === "/verticais") return { type: "verticals" };
  if (command === "/status") return { type: "status" };
  if (command === "/empresas")
    return { type: "list", limit: parseLimit(parts[0]) };
  if (command === "/radar")
    return { type: "radar", limit: parseLimit(parts[0]) };
  if (command === "/rfp" || command === "/rfps")
    return { type: "rfp", limit: parseLimit(parts[0]) };
  if (command === "/incidentes" || command === "/cyber")
    return { type: "incidents", limit: parseLimit(parts[0]) };
  if (command === "/pause" || command === "/pausar") {
    const target = resolveAgentTarget(parts[0]);
    return target ? { type: "pause", target } : { type: "unknown" };
  }
  if (command === "/resume" || command === "/retomar") {
    const target = resolveAgentTarget(parts[0]);
    return target ? { type: "resume", target } : { type: "unknown" };
  }
  if (command === "/feedback") {
    const rest = parts.join(" ").trim();
    const match = rest.match(
      /^(.+?)\s+(positivo|bom|aprovar|ok|negativo|ruim|falso|rejeitar)(?:\s+(.+))?$/i,
    );
    if (!match) return { type: "unknown" };
    const [, companyQuery, rawSentiment, reason] = match;
    const isPositive = /^(?:positivo|bom|aprovar|ok)$/i.test(rawSentiment);
    return {
      type: "feedback",
      companyQuery: companyQuery.trim(),
      rating: isPositive ? "GOOD_FIT" : "FALSE_POSITIVE",
      reason: reason?.trim(),
    };
  }
  if (command === "/vertical") {
    const possibleLimit = parts.at(-1);
    const hasLimit = Boolean(possibleLimit && /^\d+$/.test(possibleLimit));
    const query = (hasLimit ? parts.slice(0, -1) : parts).join(" ").trim();
    return query
      ? { type: "vertical", query, limit: parseLimit(possibleLimit) }
      : { type: "unknown" };
  }
  if (command === "/pesquisar") {
    const query = parts.join(" ").trim();
    return {
      type: "research",
      query:
        !query ||
        ["geral", "todas", "todos"].includes(normalizeTelegramText(query))
          ? undefined
          : query,
    };
  }

  const normalized = normalizeTelegramText(trimmed);
  if (normalized === "empresas") return { type: "list", limit: DEFAULT_LIMIT };
  if (normalized === "status") return { type: "status" };
  if (normalized === "radar") return { type: "radar", limit: DEFAULT_LIMIT };
  if (normalized.startsWith("empresas de "))
    return {
      type: "vertical",
      query: trimmed.slice(trimmed.toLowerCase().indexOf(" de ") + 4),
      limit: DEFAULT_LIMIT,
    };
  if (normalized === "pesquisar empresas" || normalized === "pesquisar geral")
    return { type: "research" };
  if (normalized.startsWith("pesquisar "))
    return { type: "research", query: trimmed.slice(10).trim() };

  return { type: "unknown" };
}

const verticalAliases: Record<string, string[]> = {
  government: ["State, Regional and Local", "Federal and Central"],
  governo: ["State, Regional and Local", "Federal and Central"],
  varejo: ["Retail"],
  retail: ["Retail"],
  educacao: ["Education"],
  education: ["Education"],
  nonprofit: ["Non-Profit"],
  "non profit": ["Non-Profit"],
  ong: ["Non-Profit"],
  hospitalidade: ["Hospitality"],
  turismo: ["Hospitality"],
  travel: ["Hospitality"],
  hospitality: ["Hospitality"],
  midia: ["Other Media", "Video Media"],
  media: ["Other Media", "Video Media"],
  video: ["Video Media"],
  servicos: ["Business Services"],
  "servicos empresariais": ["Business Services"],
  "business services": ["Business Services"],
};

export function resolveTelegramVertical(
  query: string,
  availableVerticals: string[],
): string[] {
  const normalized = normalizeTelegramText(query)
    .replace(/^empresas\s+(?:de|da|do)\s+/, "")
    .replace(/^vertical\s+/, "");
  const aliases = verticalAliases[normalized];
  if (aliases)
    return aliases.filter((name) => availableVerticals.includes(name));
  const exact = availableVerticals.filter(
    (name) => normalizeTelegramText(name) === normalized,
  );
  if (exact.length) return exact;
  return availableVerticals.filter((name) =>
    normalizeTelegramText(name).includes(normalized),
  );
}
