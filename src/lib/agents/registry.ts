export const agentNames = [
  "ATLAS",
  "ARGUS",
  "SENTINEL",
  "HUNTER",
  "ORACLE",
  "IRIS",
  "HEPHAESTUS",
  "AEGIS_HERMES",
] as const;
export type AgentName = (typeof agentNames)[number];

export type AgentOperationalStatus =
  | "idle"
  | "running"
  | "paused"
  | "failed"
  | "not_configured";

export type AgentDefinition = {
  name: AgentName;
  displayName: string;
  role: string;
  description: string;
  scheduleLabel: string;
  scheduleCron: string;
  timezone: "America/Sao_Paulo";
  requiresSearch: boolean;
  requiresExa: boolean;
  requiresAi: boolean;
  requiresTelegram: boolean;
  costBearing: boolean;
  defaultMaxSearchesPerRun: number;
  defaultMaxAiCallsPerRun: number;
};

export const GLOBAL_DEFAULT_LIMITS = {
  maxSearchesPerRun: 16,
  maxAiCallsPerRun: 0,
  dailySearchQuota: 48,
  dailyAiQuota: 0,
  monthlyBudgetUsd: 0,
} as const;

export const AGENT_DEFINITIONS: Record<AgentName, AgentDefinition> = {
  ATLAS: {
    name: "ATLAS",
    displayName: "ATLAS",
    role: "Orquestrador & Governança",
    description:
      "Coordena fila persistente, leases, quotas globais, auditoria e consolidação diária de saúde operacional.",
    scheduleLabel: "Diário 18:00 BRT",
    scheduleCron: "0 18 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: false,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 0,
    defaultMaxAiCallsPerRun: 0,
  },
  ARGUS: {
    name: "ARGUS",
    displayName: "ARGUS",
    role: "Descoberta Comercial Brasil",
    description:
      "Pesquisa organizações com operação comprovada no Brasil, expansão, investimentos, contratações e canais digitais.",
    scheduleLabel: "Diário 08:00 BRT",
    scheduleCron: "0 8 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: true,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 8,
    defaultMaxAiCallsPerRun: 0,
  },
  SENTINEL: {
    name: "SENTINEL",
    displayName: "SENTINEL",
    role: "Inteligência de Incidentes",
    description:
      "Monitora notícias públicas e comunicados oficiais de incidentes cibernéticos, distinguindo alegação de confirmação.",
    scheduleLabel: "Diário 06:00 BRT",
    scheduleCron: "0 6 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: true,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 2,
    defaultMaxAiCallsPerRun: 0,
  },
  HUNTER: {
    name: "HUNTER",
    displayName: "HUNTER",
    role: "RFPs & Licitações Oficiais",
    description:
      "Monitora PNCP, Compras.gov.br e portais públicos autorizados, validando prazos em Brasília e status oficial.",
    scheduleLabel: "Diário 07:00 BRT",
    scheduleCron: "0 7 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: true,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 4,
    defaultMaxAiCallsPerRun: 0,
  },
  ORACLE: {
    name: "ORACLE",
    displayName: "ORACLE",
    role: "Evidências & ICP (50+)",
    description:
      "Executa validação determinística de evidências, enquadramento canônico de verticais e Purchase Fit Score >= 50.",
    scheduleLabel: "Diário 09:00 BRT",
    scheduleCron: "0 9 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: false,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 0,
    defaultMaxAiCallsPerRun: 0,
  },
  IRIS: {
    name: "IRIS",
    displayName: "IRIS",
    role: "Notificações & Telegram",
    description:
      "Entrega resumos diários e alertas verificados no canal privado autorizado do Telegram com deduplicação.",
    scheduleLabel: "Diário 10:00 BRT",
    scheduleCron: "0 10 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: false,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: true,
    costBearing: false,
    defaultMaxSearchesPerRun: 0,
    defaultMaxAiCallsPerRun: 0,
  },
  HEPHAESTUS: {
    name: "HEPHAESTUS",
    displayName: "HEPHAESTUS",
    role: "Engenharia Incremental",
    description:
      "Analisa erros sanitizados e métricas para manter o backlog de engenharia e sugestões de PR sem auto-merge.",
    scheduleLabel: "Diário 21:00 BRT",
    scheduleCron: "0 21 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: false,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 0,
    defaultMaxAiCallsPerRun: 0,
  },
  AEGIS_HERMES: {
    name: "AEGIS_HERMES",
    displayName: "AEGIS / HERMES",
    role: "Segurança, Quotas & Custos",
    description:
      "Monitora orçamento mensal, quotas de busca/IA, saúde de backups, segurança e capacidade de rollback.",
    scheduleLabel: "Diário 22:00 BRT",
    scheduleCron: "0 22 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: false,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 0,
    defaultMaxAiCallsPerRun: 0,
  },
};

export function hasRequiredAgentIntegrations(
  agentName: AgentName,
  integrations: {
    database: boolean;
    exa: boolean;
    gemini: boolean;
    /** Qualquer provedor de IA (Gemini ou Groq). Sem o campo, vale o Gemini. */
    ai?: boolean;
    telegram: boolean;
  },
) {
  const definition = AGENT_DEFINITIONS[agentName];
  return (
    integrations.database &&
    (!definition.requiresExa || integrations.exa) &&
    (!definition.requiresAi || (integrations.ai ?? integrations.gemini)) &&
    (!definition.requiresTelegram || integrations.telegram)
  );
}

export type AgentStatusView = {
  name: AgentName;
  displayName: string;
  role: string;
  description: string;
  scheduleLabel: string;
  scheduleCron: string;
  status: AgentOperationalStatus;
  paused: boolean;
  costBearing: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastDurationMs: number | null;
  lastResultCount: number;
  lastError: string | null;
  monthlyCostUsd: number;
  dailySearchesUsed: number;
  dailyAiCallsUsed: number;
  progress: number | null;
};

export type AgentTaskView = {
  id: string;
  agentName: AgentName;
  taskType: string;
  status: string;
  dryRun: boolean;
  attempts: number;
  maxAttempts: number;
  searchCount: number;
  aiCallCount: number;
  estimatedCost: number;
  durationMs: number | null;
  errorMessage: string | null;
  scheduledFor: string;
  startedAt: string | null;
  completedAt: string | null;
};

export type QuotaCheckResult = {
  allowed: boolean;
  reason?: string;
};

export function checkQuotaGuard(input: {
  searchesToday: number;
  aiCallsToday: number;
  monthlyCostUsd: number;
  plannedSearches: number;
  plannedAiCalls: number;
  limits?: {
    maxSearchesPerRun?: number;
    maxAiCallsPerRun?: number;
    dailySearchQuota?: number;
    dailyAiQuota?: number;
    monthlyBudgetUsd?: number;
  };
}): QuotaCheckResult {
  const maxSearchesPerRun =
    input.limits?.maxSearchesPerRun ?? GLOBAL_DEFAULT_LIMITS.maxSearchesPerRun;
  const dailySearchQuota =
    input.limits?.dailySearchQuota ?? GLOBAL_DEFAULT_LIMITS.dailySearchQuota;

  if (input.plannedAiCalls > 0) {
    return { allowed: false, reason: "Free-only: chamadas de IA tarifáveis bloqueadas." };
  }
  if (input.plannedSearches > maxSearchesPerRun) {
    return {
      allowed: false,
      reason: `Limite por execução excedido: ${input.plannedSearches} buscas > máximo ${maxSearchesPerRun}.`,
    };
  }
  if (input.searchesToday + input.plannedSearches > dailySearchQuota) {
    return {
      allowed: false,
      reason: `Quota diária global de buscas atingida (${input.searchesToday}/${dailySearchQuota}).`,
    };
  }
  return { allowed: true };
}

export function getSaoPauloParts(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour === "24" ? "0" : parts.hour);
  const minute = Number(parts.minute);
  const isWeekday = !["Sat", "Sun"].includes(parts.weekday);
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  return { hour, minute, isWeekday, dateStr };
}

/** Daily schedule; each agent has a separate cron invocation. */
const DAILY_SCHEDULE_HOURS: Record<AgentName, number> = {
  ATLAS: 18,
  ARGUS: 8,
  SENTINEL: 6,
  HUNTER: 7,
  ORACLE: 9,
  IRIS: 10,
  HEPHAESTUS: 21,
  AEGIS_HERMES: 22,
};

export function selectAgentsDueForWindow(now = new Date()): AgentName[] {
  const { hour } = getSaoPauloParts(now);
  return agentNames.filter((agent) => DAILY_SCHEDULE_HOURS[agent] === hour);
}

export function computeNextRunIso(agentName: AgentName, now = new Date()): string {
  const hour = DAILY_SCHEDULE_HOURS[agentName];
  const { dateStr } = getSaoPauloParts(now);
  const today = new Date(`${dateStr}T${String(hour).padStart(2, "0")}:00:00-03:00`);
  let candidate =
    today.getTime() > now.getTime()
      ? today
      : new Date(today.getTime() + 86_400_000);
  // Agents paused on weekends report Monday as their next run.
  for (let i = 0; i < 3 && isPausedForWeekend(agentName, candidate); i += 1) {
    candidate = new Date(candidate.getTime() + 86_400_000);
  }
  return candidate.toISOString();
}

/**
 * Weekend policy: lead research pauses on Saturday and Sunday (São Paulo time),
 * while cyber-incident monitoring (SENTINEL), notifications and governance keep running.
 * HUNTER pauses too: its PNCP query looks back 7 days, so Monday's run still
 * catches anything published over the weekend.
 */
export const WEEKEND_PAUSED_AGENTS: readonly AgentName[] = [
  "ARGUS",
  "HUNTER",
  "ORACLE",
] as const;

export function isPausedForWeekend(agentName: AgentName, now = new Date()): boolean {
  return (
    !getSaoPauloParts(now).isWeekday && WEEKEND_PAUSED_AGENTS.includes(agentName)
  );
}
