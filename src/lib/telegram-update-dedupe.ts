import "server-only";

import { and, eq, lte, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "@/db";
import { researchCache } from "@/db/schema";

/**
 * Deduplicação de updates recebidos pelo webhook do Telegram.
 *
 * O Telegram reenvia o mesmo `update_id` quando o webhook responde com erro ou
 * demora demais. Sem deduplicação, um `/feedback` cujo registro já foi gravado
 * seria gravado de novo a cada reenvio. Aqui cada `update_id` é reservado de
 * forma atômica antes de executar o comando (no máximo uma execução).
 *
 * A reserva usa a tabela genérica `research_cache` (chave única + expiração),
 * com `kind = "telegram_update"`, para não exigir migração. Não guardamos o
 * texto da mensagem, só o identificador, o chat e o resultado.
 *
 * A reserva expira em 3 dias: o Telegram só guarda updates pendentes por 24 h,
 * e depois de uma semana sem updates o próximo `update_id` pode ser sorteado;
 * uma reserva vencida pode então ser reaproveitada.
 */

export const TELEGRAM_UPDATE_KIND = "telegram_update";
export const TELEGRAM_UPDATE_TTL_MS = 3 * 86_400_000;

export type TelegramUpdateClaim =
  | { status: "claimed"; key: string }
  | { status: "duplicate"; key: string }
  | { status: "untracked" };

export function telegramUpdateKey(updateId: number) {
  return `telegram-update:${updateId}`;
}

/**
 * Reserva o `update_id`. Retorna `duplicate` se ele já foi (ou está sendo)
 * processado e `untracked` quando não há banco configurado. Erros de banco são
 * propagados: nada foi executado, então o webhook pode pedir reenvio.
 */
export async function claimTelegramUpdate(
  chatId: string,
  updateId: number,
  now = new Date(),
): Promise<TelegramUpdateClaim> {
  if (!isDatabaseConfigured()) return { status: "untracked" };
  const key = telegramUpdateKey(updateId);
  const value = { status: "PROCESSING", chatId, updateId };
  const expiresAt = new Date(now.getTime() + TELEGRAM_UPDATE_TTL_MS);
  const rows = await getDb()
    .insert(researchCache)
    .values({ cacheKey: key, kind: TELEGRAM_UPDATE_KIND, value, expiresAt })
    .onConflictDoUpdate({
      target: researchCache.cacheKey,
      set: { kind: TELEGRAM_UPDATE_KIND, value, expiresAt, updatedAt: now },
      // Só reaproveita reserva vencida; uma reserva válida é duplicata.
      setWhere: lte(researchCache.expiresAt, now),
    })
    .returning({ id: researchCache.id });
  return rows.length
    ? { status: "claimed", key }
    : { status: "duplicate", key };
}

/** Remove tokens de bot (formato `123456:ABC...`) de mensagens de erro. */
export function redactTelegramToken(message: string) {
  return message.replace(/\d{5,}:[A-Za-z0-9_-]{20,}/g, "[token]");
}

/**
 * Descreve um erro sem copiar a mensagem: erros do Drizzle trazem a SQL e os
 * parâmetros (que podem conter o texto do comando). Só o nome da classe e um
 * código (ex.: SQLSTATE ou status HTTP) são gravados.
 */
export function describeErrorSafely(error: unknown) {
  if (!(error instanceof Error)) return "UnknownError";
  const source = (error.cause instanceof Error ? error.cause : error) as Error & {
    code?: unknown;
    status?: unknown;
  };
  const code = [source.code, source.status].find(
    (value) =>
      (typeof value === "string" && /^[A-Z0-9_]{1,12}$/.test(value)) ||
      (typeof value === "number" && Number.isInteger(value)),
  );
  return code === undefined ? error.name : `${error.name}:${String(code)}`;
}

/**
 * Libera a reserva quando o comando falhou e pode ser repetido sem efeito
 * duplicado, para que o reenvio do Telegram seja executado.
 */
export async function releaseTelegramUpdate(key: string) {
  if (!isDatabaseConfigured()) return;
  await getDb()
    .delete(researchCache)
    .where(
      and(
        eq(researchCache.cacheKey, key),
        eq(researchCache.kind, TELEGRAM_UPDATE_KIND),
      ),
    );
}

/**
 * Registra o resultado da execução na reserva, sem o texto da mensagem. O
 * `error` deve vir de `describeErrorSafely`, nunca de `error.message`.
 */
export async function finishTelegramUpdate(
  key: string,
  outcome: "DONE" | "FAILED",
  error?: string,
) {
  if (!isDatabaseConfigured()) return;
  await getDb()
    .update(researchCache)
    .set({
      value: sql`${researchCache.value} || ${JSON.stringify({
        status: outcome,
        ...(error ? { error: redactTelegramToken(error).slice(0, 300) } : {}),
      })}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(researchCache.cacheKey, key));
}
