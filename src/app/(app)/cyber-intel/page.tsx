"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { PageHeading } from "@/components/page-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { verticalNames } from "@/lib/domain";
import type { IntelligenceEventView } from "@/lib/intelligence-repository";
import { safeExternalHref } from "@/lib/utils";

type EventsResponse = {
  mode: "real" | "demo";
  configured: boolean;
  events: IntelligenceEventView[];
  total: number;
  message?: string;
  fetchedAt?: string;
};

function verificationBadge(status: string) {
  if (status === "VERIFIED") {
    return (
      <Badge className="border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="size-3.5" />
        Confirmado
      </Badge>
    );
  }
  if (status === "ALLEGED") {
    return (
      <Badge className="border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300">
        <AlertTriangle className="size-3.5" />
        Alegação (não confirmada)
      </Badge>
    );
  }
  return (
    <Badge className="border-slate-400/40 bg-slate-500/15 text-slate-700 dark:text-slate-300">
      <HelpCircle className="size-3.5" />
      Pendente de verificação
    </Badge>
  );
}

export default function CyberIntelPage() {
  const [data, setData] = useState<EventsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("Todos");
  const [verticalFilter, setVerticalFilter] = useState("Todas");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ type: "CYBER_INCIDENT", limit: "50" });
      if (statusFilter !== "Todos") params.set("status", statusFilter);
      if (verticalFilter !== "Todas") params.set("vertical", verticalFilter);
      if (search.trim()) params.set("q", search.trim());
      const res = await fetch(`/api/intelligence/events?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as EventsResponse);
    } catch {
      setError("Não foi possível carregar o feed de Cyber Intel.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, verticalFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <>
      <PageHeading
        title="Cyber Intel · SENTINEL"
        description="Monitoramento ético de notícias públicas e comunicados oficiais de incidentes cibernéticos. Nunca trata alegação como fato nem realiza varreduras ativas."
        action={
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-4" />
            Atualizar
          </Button>
        }
      />

      <div className="mb-5 grid gap-3 rounded-xl border border-[#d5dfec] bg-white p-4 dark:border-[#26364a] dark:bg-[#111c2e] md:grid-cols-3">
        <Input
          aria-label="Buscar incidente por organização ou título"
          placeholder="Buscar por organização ou título…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Filtrar estado de confirmação"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-11 rounded-lg border border-[#d5dfec] bg-white px-3 text-sm dark:border-[#26364a] dark:bg-[#090e19]"
        >
          <option value="Todos">Todos os estados</option>
          <option value="VERIFIED">Somente confirmados</option>
          <option value="ALLEGED">Alegações públicas</option>
          <option value="UNVERIFIED">Pendentes de verificação</option>
        </select>
        <select
          aria-label="Filtrar vertical"
          value={verticalFilter}
          onChange={(e) => setVerticalFilter(e.target.value)}
          className="h-11 rounded-lg border border-[#d5dfec] bg-white px-3 text-sm dark:border-[#26364a] dark:bg-[#090e19]"
        >
          <option value="Todas">Todas as verticais</option>
          {verticalNames.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <div className="mb-5 flex items-center justify-between rounded-xl border border-red-400/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            Tentar novamente
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-32 animate-pulse rounded-xl border border-[#d5dfec] bg-white/60 dark:border-[#26364a] dark:bg-[#111c2e]/60"
            />
          ))}
        </div>
      ) : !data?.configured ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <ShieldAlert className="size-10 text-amber-400" />
            <h2 className="text-lg font-semibold">
              Ambiente em modo demonstração / não configurado
            </h2>
            <p className="max-w-xl text-sm text-slate-500 dark:text-slate-400">
              {data?.message ??
                "Nenhum incidente fictício é exibido em produção ou demo. Conecte Neon e as fontes públicas e execute o agente SENTINEL."}
            </p>
            <Button asChild variant="outline">
              <Link href="/agents">Abrir painel de Agentes</Link>
            </Button>
          </CardContent>
        </Card>
      ) : !data.events.length ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <ShieldAlert className="size-10 text-[#38bdf8]" />
            <h2 className="text-lg font-semibold">
              Nenhum incidente encontrado para os filtros atuais
            </h2>
            <p className="max-w-lg text-sm text-slate-500 dark:text-slate-400">
              Execute o agente SENTINEL ou aguarde a coleta horária (America/Sao_Paulo).
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {data.events.map((ev) => {
            const href = safeExternalHref(ev.sourceUrl);
            return (
              <Card key={ev.id}>
                <CardHeader className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {verificationBadge(ev.verificationStatus)}
                      {ev.recommendedSolution ? (
                        <Badge>{ev.recommendedSolution}</Badge>
                      ) : null}
                      {ev.vertical ? <Badge>{ev.vertical}</Badge> : null}
                      <Badge>Relevância {ev.relevanceScore}/100</Badge>
                    </div>
                    <CardTitle className="text-base">{ev.title}</CardTitle>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Organização: <strong>{ev.organizationName}</strong> · Fonte:{" "}
                      {ev.sourceName} · Publicação:{" "}
                      {ev.publishedAt ? ev.publishedAt.slice(0, 10) : "Não informada"}{" "}
                      · Ocorrência:{" "}
                      {ev.occurredAt ? ev.occurredAt.slice(0, 10) : "Não informada"}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {ev.companyId ? (
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/companies/${ev.companyId}`}>
                          Ver conta vinculada
                        </Link>
                      </Button>
                    ) : null}
                    {href ? (
                      <Button asChild size="sm" variant="outline">
                        <a href={href} target="_blank" rel="noopener noreferrer">
                          Fonte original
                          <ExternalLink className="size-3.5" />
                        </a>
                      </Button>
                    ) : null}
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {ev.summary}
                  </p>
                  <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                    Deduplicação: {ev.dedupeKey} · Coletado em{" "}
                    {new Date(ev.collectedAt).toLocaleString("pt-BR", {
                      timeZone: "America/Sao_Paulo",
                    })}{" "}
                    BRT
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
