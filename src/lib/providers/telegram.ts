import "server-only";

import type { TelegramCompanySummary } from "@/lib/company-repository";
import { env } from "@/lib/env";
import {
  deliverTelegramChunks,
  redactTelegramSecrets,
  splitTelegramText,
} from "@/lib/telegram-delivery";

const TELEGRAM_API = "https://api.telegram.org";

export type TelegramReplyMarkup = {
  keyboard: Array<Array<{ text: string }>>;
  resize_keyboard: true;
};

export function escapeTelegramHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function telegramWebhookUrl(appUrl: string) {
  const webhookUrl = new URL("/api/telegram/webhook", appUrl);
  if (webhookUrl.protocol !== "https:")
    throw new Error("O webhook do Telegram exige uma URL HTTPS");
  return webhookUrl.toString();
}

export async function registerTelegramWebhook() {
  if (
    !env.TELEGRAM_BOT_TOKEN ||
    !env.TELEGRAM_CHAT_ID ||
    !env.TELEGRAM_WEBHOOK_SECRET
  )
    throw new Error("Integração do Telegram incompleta");

  const response = await fetch(
    `${TELEGRAM_API}/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: telegramWebhookUrl(env.NEXT_PUBLIC_APP_URL),
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ["message"],
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    description?: string;
  } | null;
  if (!response.ok || !payload?.ok)
    throw new Error(
      redactTelegramSecrets(
        `Telegram retornou ${response.status}: ${payload?.description ?? "erro desconhecido"}`,
      ),
    );

  await sendTelegramMessage(
    env.TELEGRAM_CHAT_ID,
    "<b>Prospect Radar conectado</b> ✅\n\nUse /ajuda para ver os comandos disponíveis.",
  );
}

/**
 * Envia uma mensagem, dividindo-a se passar do limite da Bot API e repetindo
 * em caso de 429/5xx. Devolve os `message_id` confirmados pelo Telegram.
 */
export async function sendTelegramMessage(
  chatId: string,
  text: string,
  replyMarkup?: TelegramReplyMarkup,
) {
  return sendTelegramParts(chatId, splitTelegramText(text), replyMarkup);
}

/**
 * Envia várias mensagens já prontas numa única entrega, com um só limite de
 * tempo para todas elas.
 */
export async function sendTelegramParts(
  chatId: string,
  parts: string[],
  replyMarkup?: TelegramReplyMarkup,
) {
  if (!env.TELEGRAM_BOT_TOKEN)
    throw new Error("TELEGRAM_BOT_TOKEN não configurado");
  const result = await deliverTelegramChunks({
    token: env.TELEGRAM_BOT_TOKEN,
    chatId,
    chunks: parts.flatMap((part) => splitTelegramText(part)),
    replyMarkup,
  });
  if (!result.delivered)
    throw new TelegramDeliveryError(
      result.error ?? "erro desconhecido",
      result.messageIds,
    );
  return result.messageIds;
}

/** Falha de entrega com as partes que já tinham sido confirmadas. */
export class TelegramDeliveryError extends Error {
  constructor(
    message: string,
    readonly deliveredMessageIds: number[],
  ) {
    super(message);
    this.name = "TelegramDeliveryError";
  }
}

export function formatTelegramCompanies(
  companies: TelegramCompanySummary[],
  title: string,
) {
  if (!companies.length)
    return [
      `<b>${escapeTelegramHtml(title)}</b>\n\nNenhuma empresa elegível encontrada.`,
    ];
  const header = `<b>${escapeTelegramHtml(title)}</b>\n`;
  const messages: string[] = [];
  let current = header;
  for (const [index, company] of companies.entries()) {
    const url = `${env.NEXT_PUBLIC_APP_URL}/companies/${company.id}`;
    const icpText =
      company.purchaseFitScore !== null &&
      company.purchaseFitScore !== undefined
        ? `ICP ${company.purchaseFitScore}`
        : "ICP pendente";
    const oppText = `Opp ${company.opportunityScore ?? company.score}`;
    const confText =
      company.confidenceScore !== undefined
        ? ` · Conf ${company.confidenceScore}`
        : "";
    const subText = company.subsegment ? ` / ${company.subsegment}` : "";
    const dateText = company.discoveredAt ? ` · ${company.discoveredAt}` : "";
    const whyLine = company.recommendation
      ? `\nMotivo: ${escapeTelegramHtml(company.recommendation.slice(0, 180))}`
      : "";
    const nextStep = `\nPróximo passo: revisar evidências no painel antes de abordar.`;
    const line = `\n${index + 1}. <a href="${escapeTelegramHtml(url)}"><b>${escapeTelegramHtml(company.name)}</b></a>\n${escapeTelegramHtml(company.vertical + subText)} · ${escapeTelegramHtml(company.solution)}\n${icpText} · ${oppText}${confText}${dateText}${whyLine}${nextStep}\n`;
    if (current.length + line.length > 3800) {
      messages.push(current);
      current = header + line;
    } else current += line;
  }
  messages.push(current);
  return messages;
}

export async function sendTelegramCompanies(
  chatId: string,
  companies: TelegramCompanySummary[],
  title: string,
) {
  await sendTelegramParts(chatId, formatTelegramCompanies(companies, title));
}
