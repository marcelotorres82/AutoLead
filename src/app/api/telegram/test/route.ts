import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/audit-log";
import { getSession } from "@/lib/auth";
import { demoMode, env } from "@/lib/env";
import { requestOriginValid } from "@/lib/security";
import { sendDeduplicatedTelegramAlert } from "@/lib/telegram";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!requestOriginValid(request)) {
    return NextResponse.json({ error: "Origem inválida" }, { status: 403 });
  }
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  if (demoMode || session.provider === "demo") {
    return NextResponse.json(
      { error: "Telegram desabilitado no modo demonstração" },
      { status: 403 },
    );
  }
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return NextResponse.json(
      { error: "Telegram não configurado nas variáveis de servidor" },
      { status: 503 },
    );
  }
  const result = await sendDeduplicatedTelegramAlert({
    dedupeKey: `manual-test:${Math.floor(Date.now() / 10_000)}`,
    chatId: env.TELEGRAM_CHAT_ID,
    category: "MANUAL_TEST",
    htmlText: `<b>Atlas Command Center · Teste autorizado</b> ✅\n\nCanal privado validado por ${session.email} em ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} BRT.`,
  });

  await recordAuditLog({
    actorEmail: session.email,
    action: "TELEGRAM_TEST_SENT",
    entity: "telegram",
    metadata: { sent: result.sent, error: result.error },
  });

  if (!result.sent && result.error) {
    return NextResponse.json({ error: result.error }, { status: 502 });
  }
  return NextResponse.json({ ok: true, ...result });
}
