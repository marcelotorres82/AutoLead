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
  maxAiCallsPerRun: 3,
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
    scheduleLabel: "07:00 e 12:00 BRT",
    scheduleCron: "0 7,12 * * 1-5",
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
    scheduleLabel: "A cada hora (BRT)",
    scheduleCron: "0 * * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: true,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 1,
    defaultMaxAiCallsPerRun: 0,
  },
  HUNTER: {
    name: "HUNTER",
    displayName: "HUNTER",
    role: "RFPs & Licitações Oficiais",
    description:
      "Monitora PNCP, Compras.gov.br e portais públicos autorizados, validando prazos em Brasília e status oficial.",
    scheduleLabel: "Diário 06:00 BRT",
    scheduleCron: "0 6 * * *",
    timezone: "America/Sao_Paulo",
    requiresSearch: true,
    requiresExa: false,
    requiresAi: false,
    requiresTelegram: false,
    costBearing: false,
    defaultMaxSearchesPerRun: 1,
    defaultMaxAiCallsPerRun: 0,
  },
  ORACLE: {
    name: "ORACLE",
    displayName: "ORACLE",
    role: "Evidências & ICP (50+)",
    description:
      "Executa validação determinística de evidências, enquadramento canônico de verticais e Purchase Fit Score >= 50.",
    scheduleLabel: "Pós-coleta",
    scheduleCron: "0 7,12 * * 1-5",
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
    scheduleLabel: "08:00 BRT + alertas",
    scheduleCron: "0 8 * * 1-5",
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
    scheduleLabel: "Revisão 22:00 BRT",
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
    telegram: boolean;
  },
) {
  const definition = AGENT_DEFINITIONS[agentName];
  return (
    integrations.database &&
    (!definition.requiresExa || integrations.exa) &&
    (!definition.requiresAi || integrations.gemini) &&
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
  const maxAiCallsPerRun =
    input.limits?.maxAiCallsPerRun ?? GLOBAL_DEFAULT_LIMITS.maxAiCallsPerRun;
  const dailySearchQuota =
    input.limits?.dailySearchQuota ?? GLOBAL_DEFAULT_LIMITS.dailySearchQuota;
  const dailyAiQuota =
    input.limits?.dailyAiQuota ?? GLOBAL_DEFAULT_LIMITS.dailyAiQuota;
  const monthlyBudgetUsd =
    input.limits?.monthlyBudgetUsd ?? GLOBAL_DEFAULT_LIMITS.monthlyBudgetUsd;

  if (input.plannedAiCalls > 0) {
    return { allowed: false, reason: "Free-only: chamadas de IA tarifáveis bloqueadas." };
  }
  if (input.plannedSearches > maxSearchesPerRun) {
    return {
      allowed: false,
      reason: `Limite por execução excedido: ${input.plannedSearches} buscas > máximo ${maxSearchesPerRun}.`,
    };
  }
  if (input.plannedAiCalls > maxAiCallsPerRun) {
    return {
      allowed: false,
      reason: `Limite por execução excedido: ${input.plannedAiCalls} chamadas IA > máximo ${maxAiCallsPerRun}.`,
    };
  }
  if (input.searchesToday + input.plannedSearches > dailySearchQuota) {
    return {
      allowed: false,
      reason: `Quota diária global de buscas atingida (${input.searchesToday}/${dailySearchQuota}).`,
    };
  }
  if (input.aiCallsToday + input.plannedAiCalls > dailyAiQuota) {
    return {
      allowed: false,
      reason: `Quota diária global de chamadas IA atingida (${input.aiCallsToday}/${dailyAiQuota}).`,
    };
  }
  if (
    monthlyBudgetUsd > 0 &&
    (input.plannedSearches > 0 || input.plannedAiCalls > 0) &&
    input.monthlyCostUsd >= monthlyBudgetUsd
  ) {
    return {
      allowed: false,
      reason: `Orçamento mensal atingido (US$ ${input.monthlyCostUsd.toFixed(2)} / US$ ${monthlyBudgetUsd.toFixed(2)}).`,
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

/** Returns agents scheduled to run in the current America/Sao_Paulo hour window. */
export function selectAgentsDueForWindow(now = new Date()): AgentName[] {
  const { hour, isWeekday } = getSaoPauloParts(now);
  const due: AgentName[] = ["SENTINEL"]; // Sentinel runs hourly

  if (hour === 6) due.push("HUNTER");
  if ((hour === 7 || hour === 12) && isWeekday) due.push("ARGUS", "ORACLE");
  if (hour === 8 && isWeekday) due.push("IRIS");
  if (hour === 18) due.push("ATLAS");
  if (hour === 22) due.push("HEPHAESTUS", "AEGIS_HERMES");

  return due;
}

export function computeNextRunIso(agentName: AgentName, now = new Date()): string {
  const { hour } = getSaoPauloParts(now);
  const scheduleHours: Record<AgentName, number[]> = {
    SENTINEL: Array.from({ length: 24 }, (_, h) => h),
    HUNTER: [6],
    ARGUS: [7, 12],
    ORACLE: [7, 12],
    IRIS: [8],
    ATLAS: [18],
    HEPHAESTUS: [22],
    AEGIS_HERMES: [22],
  };
  const hours = scheduleHours[agentName];
  const weekdaysOnly = ["ARGUS", "ORACLE", "IRIS"].includes(agentName);

  for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
    const candidateDate = new Date(now.getTime() + dayOffset * 86_400_000);
    const candidateParts = getSaoPauloParts(candidateDate);
    if (weekdaysOnly && !candidateParts.isWeekday) continue;

    const candidateHour = hours.find(
      (scheduledHour) => dayOffset > 0 || scheduledHour > hour,
    );
    if (candidateHour !== undefined) {
      return new Date(
        `${candidateParts.dateStr}T${String(candidateHour).padStart(2, "0")}:00:00-03:00`,
      ).toISOString();
    }
  }

  throw new Error(`Nenhuma próxima janela encontrada para ${agentName}.`);
}
