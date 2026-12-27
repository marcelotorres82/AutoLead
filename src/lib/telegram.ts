import "server-only";

import { and, eq, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/db";
import { companies, telegramNotifications } from "@/db/schema";
import { listAgentStatuses, setAgentPaused } from "@/lib/agents/orchestrator";
import { recordCompanyFeedback } from "@/lib/analytics-repository";
import { listCompanySummaries } from "@/lib/company-repository";
import { dateInSaoPaulo } from "@/lib/domain";
import { enqueueResearch } from "@/lib/enqueue-research";
import { SearchQuotaExceededError } from "@/lib/search-quota";
import { env } from "@/lib/env";
import { listIntelligenceEvents } from "@/lib/intelligence-repository";
import { listVerticals } from "@/lib/operations-repository";
import {
  escapeTelegramHtml,
  formatTelegramCompanies,
  sendTelegramCompanies,
  sendTelegramMessage,
  sendTelegramParts,
} from "@/lib/providers/telegram";
import {
  deliverTelegramChunks,
  deliveredMessageIds,
  redactTelegramSecrets,
  splitTelegramText,
  telegramTextFingerprint,
} from "@/lib/telegram-delivery";
import {
  parseTelegramCommand,
  resolveTelegramVertical,
  telegramResearchDate,
} from "@/lib/telegram-command";

const keyboard = {
  keyboard: [
    [{ text: "/radar 10" }, { text: "/status" }],
    [{ text: "/rfp 5" }, { text: "/incidentes 5" }],
    [{ text: "/empresas 10" }, { text: "/ajuda" }],
  ],
  resize_keyboard: true as const,
};

/** Tempo após o qual uma reserva SENDING é considerada abandonada. */
const STALE_SENDING_MS = 10 * 60 * 1000;

const helpMessage = `<b>Atlas Command Center · IRIS</b> 📡

/status — saúde dos agentes, quotas e custo mensal
/radar 10 — contas elegíveis (ICP >= 50 e gate aprovado)
/rfp 5 — RFPs e licitações oficiais ativas
/incidentes 5 — incidentes cibernéticos verificados
/empresas 10 — últimas empresas salvas
/vertical Retail 10 — empresas salvas por vertical
/verticais — mostra as 9 verticais canônicas
/pesquisar geral — inicia pesquisa ampla
/pesquisar Retail — inicia pesquisa por vertical
/pause [agente|all] — pausa agente(s)
/resume [agente|all] — retoma agente(s)
/feedback Empresa positivo|negativo [motivo] — registra precisão humana
/ajuda — mostra este menu`;

async function resolveVertical(query: string) {
  const available = (await listVerticals()).map((vertical) => vertical.name);
  return {
    available,
    matches: resolveTelegramVertical(query, available),
  };
}

export async function sendDeduplicatedTelegramAlert(input: {
  dedupeKey: string;
  chatId: string;
  category:
    | "DAILY_DIGEST"
    | "VERIFIED_ALERT"
    | "RFP_ALERT"
    | "INCIDENT_ALERT"
    | "MANUAL_TEST"
    | "AGENT_FAILURE";
  htmlText: string;
  /**
   * Mensagens já divididas pelo chamador (por exemplo, lista de empresas com
   * cabeçalho em cada parte). Quando presente, substitui a divisão automática
   * de `htmlText`.
   */
  htmlParts?: string[];
  payload?: Record<string, unknown>;
}): Promise<{ sent: boolean; duplicate: boolean; error?: string }> {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return {
      sent: false,
      duplicate: false,
      error: "TELEGRAM_BOT_TOKEN não configurado",
    };
  }

  if (isDatabaseConfigured()) {
    const db = getDb();
    const [existing] = await db
      .select({
        id: telegramNotifications.id,
        status: telegramNotifications.status,
      })
      .from(telegramNotifications)
      .where(eq(telegramNotifications.dedupeKey, input.dedupeKey))
      .limit(1);

    if (existing?.status === "SENT") {
      return { sent: false, duplicate: true };
    }

    const [record] = existing
      ? [existing]
      : await db
          .insert(telegramNotifications)
          .values({
            dedupeKey: input.dedupeKey,
            chatId: input.chatId,
            category: input.category,
            payload: input.payload ?? {},
            status: "PENDING",
            attempts: 0,
          })
          .onConflictDoNothing({ target: telegramNotifications.dedupeKey })
          .returning({
            id: telegramNotifications.id,
            status: telegramNotifications.status,
          });

    if (!record) return { sent: false, duplicate: true };

    // Reserva atômica: só quem muda o status para SENDING envia. Evita que
    // duas execuções simultâneas (cron da Vercel e GitHub Actions, por
    // exemplo) mandem a mesma mensagem. Uma reserva presa por queda do
    // processo volta a ficar disponível depois de STALE_SENDING_MS.
    const staleBefore = new Date(Date.now() - STALE_SENDING_MS);
    const [claimed] = await db
      .update(telegramNotifications)
      .set({
        status: "SENDING",
        attempts: sql`${telegramNotifications.attempts} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(telegramNotifications.id, record.id),
          or(
            inArray(telegramNotifications.status, ["PENDING", "FAILED"]),
            and(
              eq(telegramNotifications.status, "SENDING"),
              lt(telegramNotifications.updatedAt, staleBefore),
            ),
          ),
        ),
      )
      .returning({
        attempts: telegramNotifications.attempts,
        payload: telegramNotifications.payload,
      });

    if (!claimed) return { sent: false, duplicate: true };

    const storedPayload = (claimed.payload ?? {}) as Record<string, unknown>;
    const chunks = (input.htmlParts ?? [input.htmlText]).flatMap((part) =>
      splitTelegramText(part),
    );
    const fingerprint = telegramTextFingerprint(
      chunks.join("\u0000"),
      input.chatId,
    );
    const withDelivery = (messageIds: number[]) => ({
      ...storedPayload,
      ...(input.payload ?? {}),
      delivery: { fingerprint, messageIds },
    });
    const result = await deliverTelegramChunks({
      token,
      chatId: input.chatId,
      chunks,
      alreadyDelivered: deliveredMessageIds(storedPayload, fingerprint),
      replyMarkup: keyboard,
      // Grava cada parte confirmada na hora: se a função for encerrada no meio
      // de um relatório longo, a próxima tentativa não repete o que já chegou.
      // Também renova updatedAt, mantendo a reserva SENDING viva.
      onChunkDelivered: async (messageIds) => {
        await db
          .update(telegramNotifications)
          .set({ payload: withDelivery(messageIds), updatedAt: new Date() })
          .where(eq(telegramNotifications.id, record.id));
      },
    });
    const payload = withDelivery(result.messageIds);

    if (result.delivered) {
      await db
        .update(telegramNotifications)
        .set({
          status: "SENT",
          payload,
          sentAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(telegramNotifications.id, record.id));
      return { sent: true, duplicate: false };
    }

    const msg = redactTelegramSecrets(result.error ?? "erro desconhecido");
    await db
      .update(telegramNotifications)
      .set({
        // UNCONFIRMED não volta para a fila: o Telegram aceitou a chamada e a
        // mensagem pode ter chegado. Reenviar arriscaria duplicar no chat.
        status: result.unconfirmed ? "UNCONFIRMED" : "FAILED",
        payload,
        lastError: msg.slice(0, 300),
        updatedAt: new Date(),
      })
      .where(eq(telegramNotifications.id, record.id));
    return { sent: false, duplicate: false, error: msg };
  }

  try {
    await sendTelegramParts(
      input.chatId,
      input.htmlParts ?? [input.htmlText],
      keyboard,
    );
    return { sent: true, duplicate: false };
  } catch (error) {
    return {
      sent: false,
      duplicate: false,
      error: redactTelegramSecrets(
        error instanceof Error ? error.message : String(error),
      ),
    };
  }
}

export async function handleTelegramText(
  chatId: string,
  text: string,
  updateId: number,
  messageDate?: number,
) {
  const command = parseTelegramCommand(text);

  if (command.type === "forbidden") {
    return sendTelegramMessage(
      chatId,
      `<b>Ação bloqueada</b> ⛔\n\n${escapeTelegramHtml(command.reason)}`,
      keyboard,
    );
  }

  if (command.type === "help")
    return sendTelegramMessage(chatId, helpMessage, keyboard);

  if (command.type === "status") {
    const status = await listAgentStatuses();
    const lines = status.agents.map(
      (a) =>
        `• <b>${escapeTelegramHtml(a.displayName)}</b>: ${escapeTelegramHtml(a.status)}${a.paused ? " (pausado)" : ""}`,
    );
    const msg = `<b>Atlas Command Center — Status</b>\n\n${lines.join("\n")}\n\nBuscas hoje: ${status.usage.searchesToday}/${status.usage.limits.dailySearchQuota}\nChamadas IA hoje: ${status.usage.aiCallsToday}/${status.usage.limits.dailyAiQuota}\nCusto mensal: US$ ${status.usage.monthlyCostUsd.toFixed(2)} / US$ ${status.usage.limits.monthlyBudgetUsd.toFixed(2)}`;
    return sendTelegramMessage(chatId, msg, keyboard);
  }

  if (command.type === "radar") {
    const eligible = await listCompanySummaries({
      limit: command.limit,
      onlyEligible: true,
    });
    return sendTelegramCompanies(
      chatId,
      eligible,
      "Radar Elegível (ICP >= 50 · Evidence Gate OK)",
    );
  }

  if (command.type === "rfp") {
    const { events } = await listIntelligenceEvents({
      eventType: "RFP",
      verificationStatus: "OPEN",
      limit: command.limit,
    });
    if (!events.length) {
      return sendTelegramMessage(
        chatId,
        "<b>RFPs Ativas (HUNTER)</b>\n\nNenhuma RFP oficial aberta verificada no momento.",
        keyboard,
      );
    }
    const body = events
      .map((ev, i) => {
        const deadline = ev.deadlineAt
          ? new Date(ev.deadlineAt).toLocaleString("pt-BR", {
              timeZone: "America/Sao_Paulo",
            })
          : "Prazo não informado";
        const val = ev.estimatedValue
          ? ` · R$ ${ev.estimatedValue.toLocaleString("pt-BR")}`
          : "";
        return `${i + 1}. <a href="${escapeTelegramHtml(ev.sourceUrl)}"><b>${escapeTelegramHtml(ev.organizationName)}</b></a>\n${escapeTelegramHtml(ev.title.slice(0, 140))}\nPrazo (BRT): ${escapeTelegramHtml(deadline)}${val} · ${escapeTelegramHtml(ev.recommendedSolution ?? "WAAP")}`;
      })
      .join("\n\n");
    return sendTelegramMessage(
      chatId,
      `<b>RFPs Oficiais Ativas (HUNTER)</b>\n\n${body}`,
      keyboard,
    );
  }

  if (command.type === "incidents") {
    const { events } = await listIntelligenceEvents({
      eventType: "CYBER_INCIDENT",
      verificationStatus: "VERIFIED",
      limit: command.limit,
    });
    if (!events.length) {
      return sendTelegramMessage(
        chatId,
        "<b>Incidentes Verificados (SENTINEL)</b>\n\nNenhum incidente confirmado registrado recentemente. Alegações não confirmadas permanecem fora de alerta.",
        keyboard,
      );
    }
    const body = events
      .map((ev, i) => {
        const pub = ev.publishedAt ? ev.publishedAt.slice(0, 10) : "s/d";
        return `${i + 1}. <a href="${escapeTelegramHtml(ev.sourceUrl)}"><b>${escapeTelegramHtml(ev.organizationName)}</b></a> (${escapeTelegramHtml(ev.verificationStatus)})\n${escapeTelegramHtml(ev.title.slice(0, 140))}\nFonte: ${escapeTelegramHtml(ev.sourceName)} · Pub: ${pub} · Solução: ${escapeTelegramHtml(ev.recommendedSolution ?? "Guardicore")}`;
      })
      .join("\n\n");
    return sendTelegramMessage(
      chatId,
      `<b>Incidentes Verificados (SENTINEL)</b>\n\n${body}`,
      keyboard,
    );
  }

  if (command.type === "pause") {
    const res = await setAgentPaused(
      command.target,
      true,
      `telegram:${chatId}`,
    );
    return sendTelegramMessage(
      chatId,
      `<b>Pausa aplicada</b> ⏸️\n\nAlvo: ${escapeTelegramHtml(res.target)} (${res.updated} agente(s) pausado(s)).`,
      keyboard,
    );
  }

  if (command.type === "resume") {
    const res = await setAgentPaused(
      command.target,
      false,
      `telegram:${chatId}`,
    );
    return sendTelegramMessage(
      chatId,
      `<b>Execução retomada</b> ▶️\n\nAlvo: ${escapeTelegramHtml(res.target)} (${res.updated} agente(s) ativo(s)).`,
      keyboard,
    );
  }

  if (command.type === "feedback") {
    if (!isDatabaseConfigured()) {
      return sendTelegramMessage(
        chatId,
        "Banco de dados não configurado para registrar feedback.",
        keyboard,
      );
    }
    const [company] = await getDb()
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(
        and(
          isNull(companies.deletedAt),
          ilike(companies.name, `%${command.companyQuery}%`),
        ),
      )
      .limit(1);
    if (!company) {
      return sendTelegramMessage(
        chatId,
        `Empresa "${escapeTelegramHtml(command.companyQuery)}" não encontrada na base.`,
        keyboard,
      );
    }
    await recordCompanyFeedback({
      companyId: company.id,
      rating: command.rating,
      reason: command.reason,
      source: "TELEGRAM",
      actor: `telegram:${chatId}`,
    });
    return sendTelegramMessage(
      chatId,
      `<b>Feedback registrado</b> ✅\n\nEmpresa: ${escapeTelegramHtml(company.name)}\nAvaliação: ${command.rating === "GOOD_FIT" ? "Positivo (Good Fit)" : "Negativo (Falso Positivo)"}${command.reason ? `\nMotivo: ${escapeTelegramHtml(command.reason)}` : ""}`,
      keyboard,
    );
  }

  if (command.type === "verticals") {
    const verticals = await listVerticals();
    return sendTelegramMessage(
      chatId,
      `<b>Verticais disponíveis</b>\n\n${verticals.map((item) => `• ${item.name}`).join("\n")}`,
      keyboard,
    );
  }

  if (command.type === "list") {
    const listed = await listCompanySummaries({ limit: command.limit });
    return sendTelegramCompanies(chatId, listed, "Empresas mais recentes");
  }

  if (command.type === "vertical") {
    const { available, matches } = await resolveVertical(command.query);
    if (!matches.length)
      return sendTelegramMessage(
        chatId,
        `Vertical não encontrada. Use /verticais.\n\nDisponíveis: ${available.join(", ")}`,
      );
    const listed = await listCompanySummaries({
      limit: command.limit,
      verticalNames: matches,
    });
    return sendTelegramCompanies(
      chatId,
      listed,
      `Empresas — ${matches.join(" + ")}`,
    );
  }

  if (command.type === "research") {
    let criteria: string | undefined;
    let label = "todas as verticais ativas";
    if (command.query) {
      const { available, matches } = await resolveVertical(command.query);
      if (!matches.length)
        return sendTelegramMessage(
          chatId,
          `Vertical não encontrada. Use /verticais.\n\nDisponíveis: ${available.join(", ")}`,
        );
      label = matches.join(" + ");
      criteria = `Empresas brasileiras da vertical ${label}`;
    }
    // A data vem da mensagem, não do relógio: um reenvio do mesmo update após
    // a meia-noite (BRT) cai na mesma chave (runDate, kind) e não duplica.
    let run: Awaited<ReturnType<typeof enqueueResearch>>;
    try {
      run = await enqueueResearch(
        telegramResearchDate(messageDate),
        `telegram-${updateId}`,
        criteria,
      );
    } catch (error) {
      // Reenviar não resolve falta de quota: responde e encerra o comando.
      if (!(error instanceof SearchQuotaExceededError)) throw error;
      return sendTelegramMessage(
        chatId,
        `<b>Pesquisa não iniciada</b>\n\n${error.message}\nTente amanhã ou ajuste a quota em /settings no AutoLead.`,
        keyboard,
      );
    }
    // Reenvio de um comando cuja pesquisa já rodou e falhou. O workflow ainda
    // pode tentar de novo, então o texto não pede outra pesquisa de imediato.
    if (run.status === "failed")
      return sendTelegramMessage(
        chatId,
        "<b>A última tentativa desta pesquisa falhou</b>\n\nPode haver nova tentativa automática. Confira em /research no AutoLead antes de enviar /pesquisar de novo.",
        keyboard,
      );
    return sendTelegramMessage(
      chatId,
      `<b>Pesquisa iniciada</b> 🔎\n\nEscopo: ${label}\nVou enviar as contas elegíveis verificadas quando terminar.`,
      keyboard,
    );
  }

  return sendTelegramMessage(
    chatId,
    "Não entendi esse pedido. Use /ajuda para ver os comandos.",
    keyboard,
  );
}

export async function sendVerifiedDailyDigest(): Promise<{
  sent: number;
  skipped: boolean;
}> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return { sent: 0, skipped: true };
  }
  const today = dateInSaoPaulo();
  const [eligible, openRfps, verifiedIncidents] = await Promise.all([
    listCompanySummaries({ limit: 8, onlyEligible: true }),
    listIntelligenceEvents({
      eventType: "RFP",
      verificationStatus: "OPEN",
      limit: 5,
    }),
    listIntelligenceEvents({
      eventType: "CYBER_INCIDENT",
      verificationStatus: "VERIFIED",
      limit: 5,
    }),
  ]);

  const htmlText = [
    `<b>Atlas Command Center — Resumo Diário (${today})</b>`,
    `Contas elegíveis (ICP >= 50): <b>${eligible.length}</b>`,
    `RFPs oficiais abertas: <b>${openRfps.total}</b>`,
    `Incidentes confirmados: <b>${verifiedIncidents.total}</b>`,
    eligible.length
      ? `\n<b>Top Contas Elegíveis:</b>\n${eligible
          .slice(0, 5)
          .map(
            (c, i) =>
              `${i + 1}. <a href="${escapeTelegramHtml(`${env.NEXT_PUBLIC_APP_URL}/companies/${c.id}`)}">${escapeTelegramHtml(c.name)}</a> · ${escapeTelegramHtml(c.vertical)} · ICP ${c.purchaseFitScore ?? "-"} · ${escapeTelegramHtml(c.solution)}`,
          )
          .join("\n")}`
      : "\nNenhuma conta elegível nova para abordagem hoje.",
  ].join("\n");

  const result = await sendDeduplicatedTelegramAlert({
    dedupeKey: `daily-digest:${today}`,
    chatId: env.TELEGRAM_CHAT_ID,
    category: "DAILY_DIGEST",
    htmlText,
    payload: {
      eligibleCount: eligible.length,
      openRfps: openRfps.total,
      verifiedIncidents: verifiedIncidents.total,
    },
  });

  return { sent: result.sent ? 1 : 0, skipped: result.duplicate };
}

export async function notifyTelegramResearchResult(
  runId: string,
  created: number,
) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  try {
    // Only notify eligible accounts (READY + ICP >= 50); uncertain items stay in review queue
    const eligible = await listCompanySummaries({
      runId,
      limit: Math.max(1, created),
      onlyEligible: true,
    });
    const dedupeKey = `research-run:${runId}`;
    if (!eligible.length) {
      await sendDeduplicatedTelegramAlert({
        dedupeKey,
        chatId: env.TELEGRAM_CHAT_ID,
        category: "VERIFIED_ALERT",
        htmlText:
          created > 0
            ? `<b>Pesquisa concluída</b>\n\n${created} conta(s) coletada(s) encaminhada(s) para a fila de revisão (aguardando evidência financeira / ICP >= 50).`
            : "<b>Pesquisa concluída</b>\n\nNenhuma empresa nova elegível encontrada.",
        payload: { runId, created, eligible: 0 },
      });
      return;
    }

    // Mesmo caminho dos alertas: reserva atômica e retomada por parte, para
    // que execuções simultâneas ou repetidas não dupliquem o relatório.
    const result = await sendDeduplicatedTelegramAlert({
      dedupeKey,
      chatId: env.TELEGRAM_CHAT_ID,
      category: "VERIFIED_ALERT",
      htmlText: "",
      htmlParts: formatTelegramCompanies(
        eligible,
        `${eligible.length} conta${eligible.length === 1 ? " elegível" : "s elegíveis"} (ICP >= 50)`,
      ),
      payload: { runId, created, eligible: eligible.length },
    });
    if (result.error) throw new Error(result.error);
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "telegram_notification_failed",
        runId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
