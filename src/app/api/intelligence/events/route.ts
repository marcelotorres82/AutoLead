import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { demoMode } from "@/lib/env";
import {
  eventVerificationStatuses,
  intelligenceEventTypes,
  type EventVerificationStatus,
  type IntelligenceEventType,
} from "@/lib/intelligence-events";
import { listIntelligenceEvents } from "@/lib/intelligence-repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  if (demoMode) {
    return NextResponse.json(
      {
        mode: "demo",
        configured: false,
        events: [],
        total: 0,
        message:
          "Modo demonstração: nenhum evento fictício de incidente ou RFP é fabricado. Conecte Neon e fontes públicas para coletar eventos reais.",
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  const url = new URL(request.url);
  const rawType = url.searchParams.get("type")?.toUpperCase();
  const rawStatus = url.searchParams.get("status")?.toUpperCase();
  const vertical = url.searchParams.get("vertical") ?? undefined;
  const search = url.searchParams.get("q") ?? undefined;
  const limit = Number(url.searchParams.get("limit") ?? "50") || 50;
  const offset = Number(url.searchParams.get("offset") ?? "0") || 0;

  const eventType = intelligenceEventTypes.includes(
    rawType as IntelligenceEventType,
  )
    ? (rawType as IntelligenceEventType)
    : undefined;
  const verificationStatus = eventVerificationStatuses.includes(
    rawStatus as EventVerificationStatus,
  )
    ? (rawStatus as EventVerificationStatus)
    : undefined;

  const result = await listIntelligenceEvents({
    eventType,
    verificationStatus,
    vertical,
    search,
    limit,
    offset,
  });

  return NextResponse.json(
    {
      mode: "real",
      configured: true,
      ...result,
      fetchedAt: new Date().toISOString(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
