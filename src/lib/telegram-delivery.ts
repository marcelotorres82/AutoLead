/**
 * Entrega confiável de mensagens pela Bot API do Telegram, sem dependência de
 * banco ou de variáveis de ambiente, para poder ser testada e reaproveitada
 * por qualquer agendador (Vercel, GitHub Actions ou outro host em nuvem).
 *
 * - Divide textos acima do limite da Bot API (4096 caracteres) em partes.
 * - Respeita `retry_after` em respostas 429 e repete falhas transitórias
 *   (5xx e erros de rede) com espera crescente e limite de tentativas.
 * - Só considera entregue a parte para a qual o Telegram devolveu `ok: true`
 *   com um `message_id`; esses ids são a confirmação real de entrega.
 * - Permite retomar uma entrega parcial sem reenviar as partes já confirmadas.
 * - Remove o token do bot de qualquer mensagem de erro antes de registrá-la.
 */

import { createHash } from "node:crypto";

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
/** Margem abaixo do limite oficial, para cabeçalhos como "(2/3)". */
export const TELEGRAM_CHUNK_LENGTH = 3900;

const TELEGRAM_API = "https://api.telegram.org";
const MAX_RETRY_AFTER_SECONDS = 60;

export type TelegramFetch = (
  url: string,
  init: RequestInit,
) => Promise<Pick<Response, "ok" | "status" | "json">>;

export type TelegramDeliveryOptions = {
  token: string;
  chatId: string;
  chunks: string[];
  /** Partes já confirmadas numa tentativa anterior; são puladas. */
  alreadyDelivered?: number[];
  replyMarkup?: unknown;
  maxAttemptsPerChunk?: number;
  fetchImpl?: TelegramFetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  /**
   * Tempo total máximo desta entrega, incluindo esperas de 429. Fica bem abaixo
   * do `maxDuration` das rotas (30-60 s), para que o resultado seja gravado
   * antes de a função ser encerrada. Padrão: 20 s.
   */
  budgetMs?: number;
  now?: () => number;
  /** Chamado a cada parte confirmada, para gravar o progresso na hora. */
  onChunkDelivered?: (messageIds: number[]) => Promise<void> | void;
};

export type TelegramDeliveryResult = {
  /** `message_id` confirmado pelo Telegram para cada parte entregue, em ordem. */
  messageIds: number[];
  delivered: boolean;
  /** Erro redigido, sem token, quando alguma parte não foi entregue. */
  error?: string;
  /** Quantas chamadas à Bot API foram feitas nesta execução. */
  requests: number;
  /**
   * O Telegram aceitou a chamada (200, `ok: true`) mas não devolveu
   * `message_id`. A mensagem pode ter chegado; não reenvie automaticamente.
   */
  unconfirmed?: boolean;
};

/** Substitui tokens de bot (`123456:ABC...`) por um marcador. */
export function redactTelegramSecrets(value: string) {
  return value
    .replace(/\/bot[^/\s]+\//g, "/bot[REDACTED]/")
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]");
}

function stripTags(html: string) {
  return html.replace(/<[^>]*>/g, "");
}

/** Corta texto sem tags HTML, sem partir entidades como `&amp;`. */
function hardSplit(plain: string, limit: number) {
  const parts: string[] = [];
  let rest = plain;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    const ampersand = rest.lastIndexOf("&", cut - 1);
    if (ampersand >= 0 && ampersand > cut - 10) {
      const semicolon = rest.indexOf(";", ampersand);
      if (semicolon === -1 || semicolon >= cut) cut = ampersand;
    }
    if (cut <= 0) cut = limit;
    // Não separar os dois códigos UTF-16 de um emoji.
    const code = rest.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff && cut > 1) cut--;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Divide HTML do Telegram em partes de até `limit` caracteres, preferindo
 * quebras de parágrafo e de linha. As mensagens do AutoLead abrem e fecham as
 * tags na mesma linha, então quebrar entre linhas mantém o HTML válido. Uma
 * linha sozinha maior que o limite da Bot API perde a formatação e é cortada
 * em espaços, porque cortar no meio de uma tag faria o Telegram recusar a
 * mensagem. `limit` é o tamanho alvo das partes; `maxLength` é o máximo que
 * uma mensagem ou linha pode ter para seguir intacta.
 */
export function splitTelegramText(
  text: string,
  limit: number = TELEGRAM_CHUNK_LENGTH,
  maxLength: number = Math.max(limit, TELEGRAM_MAX_MESSAGE_LENGTH),
) {
  if (limit < 20) throw new Error("Limite de mensagem muito pequeno");
  if (text.length <= maxLength) return text ? [text] : [];

  const lines = text.split("\n");
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) chunks.push(current.replace(/\n+$/, ""));
    current = "";
  };

  for (const line of lines) {
    if (line.length > maxLength) {
      flush();
      chunks.push(...hardSplit(stripTags(line), limit));
      continue;
    }
    if (line.length > limit) {
      // Cabe numa mensagem sozinha: vai inteira, com a formatação.
      flush();
      chunks.push(line);
      continue;
    }
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > limit) {
      flush();
      current = line;
    } else current = candidate;
  }
  flush();
  return chunks;
}

type BotApiPayload = {
  ok?: boolean;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
  result?: { message_id?: number };
};

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * Envia as partes em ordem. Para na primeira parte que não puder ser
 * entregue, para não deixar mensagens fora de ordem no chat.
 */
export async function deliverTelegramChunks(
  options: TelegramDeliveryOptions,
): Promise<TelegramDeliveryResult> {
  const fetchImpl: TelegramFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = Math.max(1, options.maxAttemptsPerChunk ?? 4);
  const now = options.now ?? Date.now;
  const deadline = now() + (options.budgetMs ?? 20_000);
  const messageIds = [...(options.alreadyDelivered ?? [])];
  let requests = 0;

  if (!options.token) {
    return {
      messageIds,
      delivered: false,
      error: "TELEGRAM_BOT_TOKEN não configurado",
      requests,
    };
  }
  if (!options.chunks.length) {
    return {
      messageIds,
      delivered: false,
      error: "Mensagem vazia",
      requests,
    };
  }

  for (let index = messageIds.length; index < options.chunks.length; index++) {
    const isLast = index === options.chunks.length - 1;
    let lastError = "erro desconhecido";
    let sentId: number | null = null;
    let unconfirmed = false;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const remainingMs = deadline - now();
      if (remainingMs <= 0) {
        lastError = `${lastError} (tempo limite da entrega esgotado)`;
        break;
      }
      requests++;
      let status = 0;
      let payload: BotApiPayload | null = null;
      try {
        const response = await fetchImpl(
          `${TELEGRAM_API}/bot${options.token}/sendMessage`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              chat_id: options.chatId,
              text: options.chunks[index],
              parse_mode: "HTML",
              disable_web_page_preview: true,
              ...(isLast && options.replyMarkup
                ? { reply_markup: options.replyMarkup }
                : {}),
            }),
            signal: AbortSignal.timeout(
              Math.min(options.timeoutMs ?? 10_000, remainingMs),
            ),
          },
        );
        status = response.status;
        payload = (await response.json().catch(() => null)) as BotApiPayload;
        const messageId = payload?.result?.message_id;
        if (response.ok && payload?.ok && typeof messageId === "number") {
          sentId = messageId;
          break;
        }
        if (response.ok && payload?.ok) unconfirmed = true;
        lastError = `Telegram retornou ${status}: ${payload?.description ?? "resposta sem confirmação de entrega"}`;
      } catch (error) {
        lastError = `Falha de rede ao chamar o Telegram: ${error instanceof Error ? error.message : String(error)}`;
      }

      // 4xx (exceto 429) não melhora com nova tentativa. Uma resposta 200 sem
      // message_id também não é repetida, porque a mensagem pode ter chegado.
      // Timeout e 5xx são repetidos: a entrega passa a ser "pelo menos uma vez".
      const retryable = status === 0 || status === 429 || status >= 500;
      if (!retryable || attempt === maxAttempts) break;

      const retryAfter = payload?.parameters?.retry_after;
      const waitMs =
        status === 429 && typeof retryAfter === "number" && retryAfter > 0
          ? Math.min(retryAfter, MAX_RETRY_AFTER_SECONDS) * 1000
          : 500 * 2 ** (attempt - 1);
      // Se a espera não cabe no tempo que resta, desiste agora e deixa a
      // próxima execução tentar, em vez de ser encerrada no meio da espera.
      if (now() + waitMs >= deadline) {
        lastError = `${lastError} (nova tentativa não cabe no tempo limite)`;
        break;
      }
      await sleep(waitMs);
    }

    if (sentId === null) {
      return {
        messageIds,
        delivered: false,
        error: redactTelegramSecrets(
          options.chunks.length > 1
            ? `Parte ${index + 1}/${options.chunks.length}: ${lastError}`
            : lastError,
        ),
        requests,
        ...(unconfirmed ? { unconfirmed: true } : {}),
      };
    }
    messageIds.push(sentId);
    // Falha ao gravar o progresso não pode perder a confirmação já recebida:
    // os ids seguem em memória e são gravados no resultado final.
    try {
      await options.onChunkDelivered?.([...messageIds]);
    } catch {
      // ignorado de propósito
    }
  }

  return { messageIds, delivered: true, requests };
}

/**
 * Impressão digital do destino e do texto, para só retomar a mesma mensagem
 * no mesmo chat. Se `TELEGRAM_CHAT_ID` mudar entre tentativas, a entrega
 * recomeça do início no chat novo.
 */
export function telegramTextFingerprint(text: string, chatId: string) {
  return createHash("sha256")
    .update(chatId)
    .update("\0")
    .update(text)
    .digest("hex")
    .slice(0, 16);
}

/**
 * Lê os `message_id` já confirmados que uma tentativa anterior gravou em
 * `payload.delivery`. Só vale se o texto for o mesmo: se o relatório mudou
 * entre as tentativas, as partes não correspondem e a retomada recomeça.
 * Qualquer formato inesperado vira lista vazia.
 */
export function deliveredMessageIds(
  payload: unknown,
  fingerprint: string,
): number[] {
  if (!payload || typeof payload !== "object") return [];
  const delivery = (payload as { delivery?: unknown }).delivery;
  if (!delivery || typeof delivery !== "object") return [];
  const { messageIds: ids, fingerprint: stored } = delivery as {
    messageIds?: unknown;
    fingerprint?: unknown;
  };
  if (stored !== fingerprint || !Array.isArray(ids)) return [];
  return ids.every((id) => Number.isInteger(id)) ? (ids as number[]) : [];
}
