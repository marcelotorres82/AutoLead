"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSearch,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { PageHeading } from "@/components/page-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { IntelligenceEventView } from "@/lib/intelligence-repository";
import { safeExternalHref } from "@/lib/utils";

type EventsResponse = {
  mode: "real" | "demo";
  configured: boolean;
  events: IntelligenceEventView[];
  total: number;
  message?: string;
};

function rfpStatusBadge(status: string, deadlineAt?: string | null) {
  if (status === "OPEN") {
    const daysLeft = deadlineAt
      ? Math.ceil((new Date(deadlineAt).getTime() - Date.now()) / 86_400_000)
      : null;
    const urgent = daysLeft !== null && daysLeft <= 5;
    return (
      <Badge
        className={
          urgent
            ? "border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
            : "border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
        }
      >
        {urgent ? (
          <AlertTriangle className="size-3.5" />
        ) : (
          <CheckCircle2 className="size-3.5" />
        )}
        {urgent ? `Aberta · vence em ${daysLeft}d` : "Aberta (verificada)"}
      </Badge>
    );
  }
  if (status === "EXPIRED") {
    return (
      <Badge className="border-red-400/40 bg-red-500/15 text-red-700 dark:text-red-300">
        <XCircle className="size-3.5" />
        Prazo expirado
      </Badge>
    );
  }
  if (status === "CLOSED") {
    return (
      <Badge className="border-slate-400/40 bg-slate-500/15 text-slate-700 dark:text-slate-300">
        <XCircle className="size-3.5" />
        Encerrada / Homologada
      </Badge>
    );
  }
  return (
    <Badge className="border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300">
      <Clock className="size-3.5" />
      Status não validado
    </Badge>
  );
}

export default function RfpIntelligencePage() {
  const [data, setData] = useState<EventsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("Todos");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"deadline" | "recent" | "value">("deadline");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ type: "RFP", limit: "60" });
      if (statusFilter !== "Todos") params.set("status", statusFilter);
      if (search.trim()) params.set("q", search.trim());
      const res = await fetch(`/api/intelligence/events?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as EventsResponse);
    } catch {
      setError("Não foi possível carregar os editais e RFPs.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const sorted = useMemo(() => {
    const items = data?.events ?? [];
    return items.slice().sort((a, b) => {
      if (sortBy === "deadline") {
        const ta = a.deadlineAt
          ? new Date(a.deadlineAt).getTime()
          : Number.MAX_SAFE_INTEGER;
        const tb = b.deadlineAt
          ? new Date(b.deadlineAt).getTime()
          : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      }
      if (sortBy === "value") {
        return (b.estimatedValue ?? -1) - (a.estimatedValue ?? -1);
      }
      return b.collectedAt.localeCompare(a.collectedAt);
    });
  }, [data, sortBy]);

  return (
    <>
      <PageHeading
        title="RFP Intelligence · HUNTER"
        description="Monitoramento de PNCP, Compras.gov.br e portais públicos autorizados com prazo em horário de Brasília e verificação de status oficial."
        action={
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-4" />
            Atualizar
          </Button>
        }
      />

      <div className="mb-5 grid gap-3 rounded-xl border border-[#d5dfec] bg-white p-4 dark:border-[#26364a] dark:bg-[#111c2e] md:grid-cols-3">
        <Input
          aria-label="Buscar RFP por órgão, objeto ou identificador"
          placeholder="Buscar por órgão, objeto ou nº do edital…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Filtrar status da RFP"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-11 rounded-lg border border-[#d5dfec] bg-white px-3 text-sm dark:border-[#26364a] dark:bg-[#090e19]"
        >
          <option value="Todos">Todos os status</option>
          <option value="OPEN">Somente abertas (verificadas)</option>
          <option value="EXPIRED">Prazo expirado</option>
          <option value="CLOSED">Encerradas / Homologadas</option>
          <option value="UNVERIFIED">Status não validado</option>
        </select>
        <select
          aria-label="Ordenar RFPs"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="h-11 rounded-lg border border-[#d5dfec] bg-white px-3 text-sm dark:border-[#26364a] dark:bg-[#090e19]"
        >
          <option value="deadline">Ordenar: Prazo mais próximo</option>
          <option value="value">Ordenar: Maior valor publicado</option>
          <option value="recent">Ordenar: Mais recentes</option>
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
            <FileSearch className="size-10 text-amber-400" />
            <h2 className="text-lg font-semibold">
              Ambiente em modo demonstração / não configurado
            </h2>
            <p className="max-w-xl text-sm text-slate-500 dark:text-slate-400">
              Nenhuma licitação ou RFP fictícia é criada em produção ou demo.
              Conecte Neon e execute o agente HUNTER para consultar PNCP e
              portais oficiais autorizados.
            </p>
            <Button asChild variant="outline">
              <Link href="/agents">Abrir painel de Agentes</Link>
            </Button>
          </CardContent>
        </Card>
      ) : !sorted.length ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <FileSearch className="size-10 text-[#38bdf8]" />
            <h2 className="text-lg font-semibold">
              Nenhuma RFP encontrada para os filtros selecionados
            </h2>
            <p className="max-w-lg text-sm text-slate-500 dark:text-slate-400">
              O agente HUNTER executa diariamente às 06:00 BRT ou sob demanda no
              painel de Agentes.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {sorted.map((ev) => {
            const href = safeExternalHref(ev.sourceUrl);
            const deadlineBrt = ev.deadlineAt
              ? new Date(ev.deadlineAt).toLocaleString("pt-BR", {
                  timeZone: "America/Sao_Paulo",
                })
              : "Não publicado";
            return (
              <Card key={ev.id}>
                <CardHeader className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {rfpStatusBadge(ev.verificationStatus, ev.deadlineAt)}
                      {ev.recommendedSolution ? (
                        <Badge>{ev.recommendedSolution}</Badge>
                      ) : null}
                      {ev.officialId ? (
                        <Badge>ID: {ev.officialId}</Badge>
                      ) : null}
                      <Badge>{ev.sourceName}</Badge>
                    </div>
                    <CardTitle className="text-base">
                      {ev.organizationName}
                    </CardTitle>
                    <p className="text-sm text-slate-700 dark:text-slate-300">
                      {ev.title}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {ev.companyId ? (
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/companies/${ev.companyId}`}>
                          Ver conta
                        </Link>
                      </Button>
                    ) : null}
                    {href ? (
                      <Button asChild size="sm" variant="outline">
                        <a href={href} target="_blank" rel="noopener noreferrer">
                          Edital oficial
                          <ExternalLink className="size-3.5" />
                        </a>
                      </Button>
                    ) : null}
                  </div>
                </CardHeader>
                <CardContent className="grid gap-2 border-t border-[#d5dfec] pt-3 text-xs text-slate-600 dark:border-[#26364a] dark:text-slate-400 sm:grid-cols-3">
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Prazo (Brasília):
                    </span>{" "}
                    {deadlineBrt}
                  </div>
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Valor publicado:
                    </span>{" "}
                    {ev.estimatedValue !== null &&
                    ev.estimatedValue !== undefined
                      ? `R$ ${ev.estimatedValue.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
                      : "Não informado"}
                  </div>
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Última verificação:
                    </span>{" "}
                    {new Date(ev.lastVerifiedAt).toLocaleString("pt-BR", {
                      timeZone: "America/Sao_Paulo",
                    })}{" "}
                    BRT
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
