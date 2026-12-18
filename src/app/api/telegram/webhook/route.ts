import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { safeCompareSecrets } from "@/lib/security";
import { sendTelegramMessage } from "@/lib/providers/telegram";
import { handleTelegramText } from "@/lib/telegram";
import { parseTelegramCommand } from "@/lib/telegram-command";
import {
  claimTelegramUpdate,
  describeErrorSafely,
  finishTelegramUpdate,
  releaseTelegramUpdate,
  type TelegramUpdateClaim,
} from "@/lib/telegram-update-dedupe";

export const runtime = "nodejs";
export const maxDuration = 30;

const updateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      text: z.string().max(4096).optional(),
      // Unix (segundos) definido pelo Telegram; igual em todos os reenvios.
      date: z.number().int().positive().optional().catch(undefined),
      chat: z.object({ id: z.union([z.number(), z.string()]) }),
    })
    .optional(),
});

export async function POST(request: Request) {
  if (
    !env.TELEGRAM_WEBHOOK_SECRET ||
    !safeCompareSecrets(
      request.headers.get("x-telegram-bot-api-secret-token"),
      env.TELEGRAM_WEBHOOK_SECRET,
    )
  )
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });

  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: "Atualização inválida" },
      { status: 400 },
    );
  if (!parsed.data.message?.text) return NextResponse.json({ ok: true });

  const chatId = String(parsed.data.message.chat.id);
  if (!env.TELEGRAM_CHAT_ID || chatId !== env.TELEGRAM_CHAT_ID) {
    console.warn(
      JSON.stringify({
        level: "warn",
        message: "telegram_chat_rejected",
        updateId: parsed.data.update_id,
      }),
    );
    return NextResponse.json({ ok: true });
  }

  const updateId = parsed.data.update_id;
  const text = parsed.data.message.text;
  const repeatable = isRepeatableCommand(text);
  let claim: TelegramUpdateClaim;
  try {
    claim = await claimTelegramUpdate(chatId, updateId, {
      reclaimStale: repeatable,
    });
  } catch (error) {
    // Nada foi executado: o Telegram pode reenviar com segurança.
    log("error", "telegram_update_claim_failed", updateId, error);
    return retryLater("Falha ao registrar comando");
  }

  if (claim.status === "in_flight") {
    // Outra execução ainda está em andamento: não confirma, pede reenvio.
    log("warn", "telegram_update_in_flight", updateId);
    return retryLater("Comando em processamento");
  }
  if (claim.status === "duplicate") {
    log("warn", "telegram_update_duplicate", updateId);
    return NextResponse.json({ ok: true, duplicate: true });
  }
  if (claim.status === "abandoned") {
    // Execução anterior de comando não repetível foi interrompida e pode ter
    // gravado algo: não repete e avisa o usuário.
    log("warn", "telegram_update_abandoned", updateId);
    await failWithoutRetry(chatId, updateId, claim.key, "Abandoned");
    return NextResponse.json({ ok: false });
  }

  try {
    await handleTelegramText(chatId, text, updateId, parsed.data.message.date);
  } catch (error) {
    log("error", "telegram_update_failed", updateId, error);
    if (claim.status === "untracked") {
      // Sem banco não há deduplicação; mantém o comportamento anterior.
      return NextResponse.json(
        { error: "Falha ao processar comando" },
        { status: 500 },
      );
    }
    // Comandos repetíveis (consultas e /pesquisar, cuja execução é chaveada
    // pelo update_id) liberam a reserva e respondem 500 para o Telegram
    // reenviar, como antes.
    if (repeatable) {
      const released = await releaseTelegramUpdate(claim.key).then(
        () => true,
        (releaseError) => {
          log(
            "error",
            "telegram_update_release_failed",
            updateId,
            releaseError,
          );
          return false;
        },
      );
      if (released)
        return NextResponse.json(
          { error: "Falha ao processar comando" },
          { status: 500 },
        );
    }
    await failWithoutRetry(
      chatId,
      updateId,
      claim.key,
      describeErrorSafely(error),
    );
    return NextResponse.json({ ok: false });
  }

  if (claim.status === "claimed") {
    await finishTelegramUpdate(claim.key, "DONE").catch((error) =>
      log("error", "telegram_update_finish_failed", updateId, error),
    );
  }
  return NextResponse.json({ ok: true });
}

/**
 * Comandos que gravam algo a cada execução não podem ser repetidos:
 * `/feedback` insere uma linha e `/pause`/`/resume` gravam auditoria.
 */
function isRepeatableCommand(text: string) {
  const { type } = parseTelegramCommand(text);
  return type !== "feedback" && type !== "pause" && type !== "resume";
}

function retryLater(error: string) {
  return NextResponse.json(
    { error },
    { status: 503, headers: { "retry-after": "60" } },
  );
}

/**
 * Responde sem pedir reenvio: grava FAILED (só classe e código do erro) e
 * avisa o usuário para conferir e reenviar.
 */
async function failWithoutRetry(
  chatId: string,
  updateId: number,
  key: string,
  reason: string,
) {
  await finishTelegramUpdate(key, "FAILED", reason).catch((finishError) =>
    log("error", "telegram_update_finish_failed", updateId, finishError),
  );
  await sendTelegramMessage(
    chatId,
    "Não consegui concluir esse comando. Ele não será repetido automaticamente: confira o resultado e envie de novo se precisar.",
  ).catch((notifyError) =>
    log("error", "telegram_update_notify_failed", updateId, notifyError),
  );
}

/**
 * Logs só com classe e código do erro: mensagens do Drizzle trazem a SQL e os
 * parâmetros, que podem conter o texto do comando.
 */
function log(
  level: "warn" | "error",
  message: string,
  updateId: number,
  error?: unknown,
) {
  const entry = {
    level,
    message,
    updateId,
    ...(error === undefined ? {} : { error: describeErrorSafely(error) }),
  };
  if (level === "error") console.error(JSON.stringify(entry));
  else console.warn(JSON.stringify(entry));
}
