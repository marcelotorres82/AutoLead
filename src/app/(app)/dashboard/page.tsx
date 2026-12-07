"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Coins,
  DollarSign,
  FileSearch,
  Gauge,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { DashboardCharts } from "@/components/dashboard-charts";
import { useDemoStore } from "@/components/demo-store";
import { PageHeading } from "@/components/page-heading";
import { Progress } from "@/components/progress";
import { ResearchRunList } from "@/components/research-run-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OverviewMetricsPayload } from "@/lib/analytics-repository";
import { countsTowardGoal, dateInSaoPaulo, lushaMetrics } from "@/lib/domain";
import { scoreLabel } from "@/lib/evidence-intelligence";

export default function Dashboard() {
  const { companies, lushaUsed, generate, demoMode } = useDemoStore();
  const [isResearching, setIsResearching] = useState(false);
  const [periodDays, setPeriodDays] = useState<7 | 30 | 90>(30);
  const [overview, setOverview] = useState<OverviewMetricsPayload | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [referenceDate] = useState(() => new Date());
  const [dailyQueue, setDailyQueue] = useState<
    Array<{ id: string; companyId: string; status: string }>
  >([]);

  const fetchOverview = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setOverviewError(null);
        const res = await fetch(`/api/analytics/overview?days=${periodDays}`, {
          cache: "no-store",
          signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as OverviewMetricsPayload;
        setOverview(data);
        setLastUpdated(new Date().toISOString());
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        setOverviewError("Não foi possível atualizar as métricas do painel.");
      } finally {
        setLoadingOverview(false);
      }
    },
    [periodDays],
  );

  // Initial fetch + visibility-aware polling (45s, backoff on error, never triggers paid search)
  useEffect(() => {
    const controller = new AbortController();
    const initialTimer = window.setTimeout(
      () => void fetchOverview(controller.signal),
      0,
    );

    let backoffMs = 45_000;
    let timer: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(async () => {
        if (document.visibilityState === "visible") {
          try {
            await fetchOverview(controller.signal);
            backoffMs = 45_000;
          } catch {
            backoffMs = Math.min(300_000, backoffMs * 2);
          }
        }
        schedule();
      }, backoffMs);
    };
    schedule();
    return () => {
      controller.abort();
      window.clearTimeout(initialTimer);
      if (timer) window.clearTimeout(timer);
    };
  }, [fetchOverview]);

  useEffect(() => {
    if (demoMode) return;
    const controller = new AbortController();
    void fetch("/api/daily-queue", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : { queue: [] }))
      .then((result) =>
        setDailyQueue(Array.isArray(result.queue) ? result.queue : []),
      )
      .catch((error) => {
        if (error instanceof Error && error.name !== "AbortError")
          toast.error("Não foi possível carregar a fila diária");
      });
    return () => controller.abort();
  }, [demoMode]);

  const today = dateInSaoPaulo(referenceDate);
  const weekStart = dateInSaoPaulo(
    new Date(referenceDate.getTime() - 6 * 86_400_000),
  );
  const reviewedToday = companies.filter(
    (c) => countsTowardGoal(c.status) && c.reviewedAt === today,
  ).length;
  const reviewedWeek = companies.filter(
    (c) =>
      countsTowardGoal(c.status) && c.reviewedAt && c.reviewedAt >= weekStart,
  ).length;
  const lusha = lushaMetrics(lushaUsed, 300);

  const queueByCompany = new Map(
    dailyQueue.map((item) => [item.companyId, item]),
  );
  const companiesById = new Map(
    companies.map((company) => [company.id, company]),
  );
  const radarCompanies = dailyQueue.length
    ? dailyQueue
        .map((item) => companiesById.get(item.companyId))
        .filter((company): company is (typeof companies)[number] =>
          Boolean(company),
        )
    : companies
        .filter((company) =>
          demoMode
            ? (company.purchaseFitScore ?? 0) >= 50
            : company.qualificationStatus === "READY" &&
              (company.purchaseFitScore ?? 0) >= 50 &&
              company.hasFinancialEvidence === true,
        )
        .slice()
        .sort(
          (a, b) =>
            (b.purchaseFitScore ?? b.opportunityScore ?? b.score) -
            (a.purchaseFitScore ?? a.opportunityScore ?? a.score),
        )
        .slice(0, 30);

  async function updateQueueStatus(
    queueId: string,
    status: "CLAIMED" | "CONTACTED",
  ) {
    const response = await fetch(`/api/daily-queue/${queueId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        status,
        actor: "SDR",
        outcome: status === "CONTACTED" ? "CONTACT_ATTEMPTED" : undefined,
      }),
    });
    if (!response.ok) throw new Error("Não foi possível atualizar a fila");
    setDailyQueue((items) =>
      items.map((item) => (item.id === queueId ? { ...item, status } : item)),
    );
  }

  const kpis = overview?.kpis;
  const ops = overview?.operations;

  const kpiCards = [
    {
      label: "Empresas elegíveis",
      value: kpis ? String(kpis.eligibleCompanies) : "—",
      sub: kpis
        ? `de ${kpis.totalCompanies} na base (ICP ≥ 50 + gate)`
        : "Carregando…",
      href: "/companies?qualification=READY&minIcp=50",
      icon: CheckCircle2,
      accent: "text-emerald-400 bg-emerald-500/15",
    },
    {
      label: "ICP médio avaliado",
      value:
        kpis && kpis.avgIcpScore !== null
          ? `${kpis.avgIcpScore}`
          : kpis
            ? "Sem avaliação"
            : "—",
      sub: kpis
        ? `${kpis.evaluatedIcpCount} avaliadas · ${kpis.pendingIcpCount} pendentes`
        : "Carregando…",
      href: "/companies",
      icon: Gauge,
      accent: "text-[#38bdf8] bg-[#38bdf8]/15",
    },
    {
      label: `Novas oportunidades (${periodDays}d)`,
      value: kpis ? String(kpis.newOpportunities) : "—",
      sub: "Qualificadas no período selecionado",
      href: "/companies?qualification=READY",
      icon: Sparkles,
      accent: "text-[#38bdf8] bg-[#38bdf8]/15",
    },
    {
      label: "Incidentes confirmados",
      value: kpis ? String(kpis.confirmedIncidents) : "—",
      sub: kpis ? `${kpis.totalIncidents} eventos coletados (SENTINEL)` : "…",
      href: "/cyber-intel",
      icon: ShieldAlert,
      accent: "text-amber-400 bg-amber-500/15",
    },
    {
      label: "RFPs ativas",
      value: kpis ? String(kpis.activeRfps) : "—",
      sub: kpis ? `${kpis.totalRfps} editais monitorados (HUNTER)` : "…",
      href: "/rfp",
      icon: FileSearch,
      accent: "text-emerald-400 bg-emerald-500/15",
    },
    {
      label: "Agentes saudáveis",
      value: kpis ? `${kpis.healthyAgents}/${kpis.totalAgents}` : "—",
      sub: demoMode
        ? "Configure Neon para ativar runtime"
        : "Runtime conectado; cron externo não verificado",
      href: "/agents",
      icon: Bot,
      accent:
        kpis && kpis.healthyAgents > 0
          ? "text-emerald-400 bg-emerald-500/15"
          : "text-amber-400 bg-amber-500/15",
    },
    {
      label: "Custo mensal estimado",
      value: kpis ? `US$ ${kpis.monthlyCostUsd.toFixed(2)}` : "—",
      sub: kpis
        ? `Teto configurado: US$ ${kpis.monthlyBudgetUsd.toFixed(2)}`
        : "…",
      href: "/agents",
      icon: DollarSign,
      accent: "text-[#38bdf8] bg-[#38bdf8]/15",
    },
  ];

  return (
    <>
      <PageHeading
        title="Visão geral"
        description="Atlas Command Center — inteligência comercial semi-autônoma com evidência verificável e ICP mínimo de 50."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Período de análise"
              className="inline-flex rounded-lg border border-[#d5dfec] bg-white p-1 dark:border-[#26364a] dark:bg-[#111c2e]"
            >
              {([7, 30, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setPeriodDays(d)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    periodDays === d
                      ? "bg-[#38bdf8] text-[#090e19]"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void fetchOverview()}
              aria-label="Atualizar métricas"
            >
              <RefreshCw className="size-4" />
              Atualizar
            </Button>
            <Button
              disabled={isResearching}
              onClick={async () => {
                setIsResearching(true);
                try {
                  const result = await generate();
                  toast.success(
                    `${result.created} empresas adicionadas pela pesquisa`,
                  );
                  void fetchOverview();
                } catch (error) {
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : "Falha ao executar pesquisa",
                  );
                } finally {
                  setIsResearching(false);
                }
              }}
            >
              <Play className="size-4" />
              {isResearching ? "Pesquisando…" : "Iniciar pesquisa de hoje"}
            </Button>
          </div>
        }
      />

      {demoMode ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-200">
          <div>
            <strong>Modo demonstração.</strong> Todos os fatos, fontes e
            empresas desta sessão são fictícios. Configure as integrações para
            iniciar pesquisas públicas reais.
          </div>
          <Badge className="border-amber-400/40 bg-amber-500/20 text-amber-900 dark:text-amber-200">
            Dados de demonstração
          </Badge>
        </div>
      ) : (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-sm text-emerald-950 dark:text-emerald-200">
          <div>
            <strong>Ambiente conectado.</strong> Dados reais persistidos no
            Neon, qualificados por evidência verificável e ICP ≥ 50. O
            agendamento autônomo depende de um scheduler externo e não é
            confirmado por esta aplicação.
          </div>
          <span className="text-xs opacity-80">
            Última coleta:{" "}
            {overview?.lastCollectionAt
              ? new Date(overview.lastCollectionAt).toLocaleString("pt-BR", {
                  timeZone: "America/Sao_Paulo",
                })
              : "Ainda não executada"}
            {lastUpdated
              ? ` · Painel atualizado às ${new Date(lastUpdated).toLocaleTimeString("pt-BR")}`
              : ""}
          </span>
        </div>
      )}

      {overviewError ? (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-red-400/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300">
          <span>{overviewError}</span>
          <Button size="sm" variant="outline" onClick={() => void fetchOverview()}>
            Tentar novamente
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7">
        {kpiCards.map(({ label, value, sub, href, icon: Icon, accent }) => (
          <Link key={label} href={href} className="group block">
            <Card className="h-full transition hover:border-[#38bdf8]/60">
              <CardContent className="flex h-full flex-col justify-between gap-3 pt-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    {label}
                  </p>
                  <span
                    className={`grid size-8 shrink-0 place-items-center rounded-lg ${accent}`}
                  >
                    <Icon className="size-4" />
                  </span>
                </div>
                <div>
                  <p className="text-2xl font-bold tracking-tight">
                    {loadingOverview ? "…" : value}
                  </p>
                  <p className="mt-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                    {sub}
                  </p>
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      {ops ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Card>
            <CardContent className="pt-4 text-xs">
              <p className="text-slate-500 dark:text-slate-400">
                Precisão (feedback humano)
              </p>
              <p className="mt-1 text-lg font-bold">
                {ops.humanPrecisionRate !== null
                  ? `${ops.humanPrecisionRate}%`
                  : "Sem feedback"}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {ops.positiveFeedback} positivos de {ops.totalFeedback} avaliações
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4 text-xs">
              <p className="text-slate-500 dark:text-slate-400">
                Taxa de duplicação
              </p>
              <p className="mt-1 text-lg font-bold">
                {ops.duplicationRate !== null
                  ? `${ops.duplicationRate}%`
                  : "Sem histórico"}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {ops.totalDuplicates} duplicatas / {ops.totalDiscovered} coletadas
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4 text-xs">
              <p className="text-slate-500 dark:text-slate-400">
                Cobertura de verticais
              </p>
              <p className="mt-1 text-lg font-bold">
                {ops.verticalCoverageCount} / {ops.totalCanonicalVerticals}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                9 verticais canônicas do repositório
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4 text-xs">
              <p className="text-slate-500 dark:text-slate-400">
                Custo por oportunidade
              </p>
              <p className="mt-1 text-lg font-bold">
                {ops.costPerOpportunityUsd !== null
                  ? `US$ ${ops.costPerOpportunityUsd.toFixed(2)}`
                  : "N/D"}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Baseado no custo mensal / elegíveis
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4 text-xs">
              <p className="text-slate-500 dark:text-slate-400">
                Quotas diárias globais
              </p>
              <p className="mt-1 text-lg font-bold">
                {overview?.quotas.searchesToday}/{overview?.quotas.dailySearchQuota}{" "}
                buscas
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {overview?.quotas.aiCallsToday}/{overview?.quotas.dailyAiQuota}{" "}
                chamadas IA hoje
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {overview ? <DashboardCharts data={overview} /> : null}

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Progresso de revisão</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div>
              <div className="mb-2 flex justify-between text-sm">
                <span>Hoje</span>
                <strong>{Math.min(reviewedToday, 30)} de 30 revisadas</strong>
              </div>
              <Progress value={Math.min(reviewedToday, 30)} max={30} />
            </div>
            <div>
              <div className="mb-2 flex justify-between text-sm">
                <span>Semana</span>
                <strong>{Math.min(reviewedWeek, 150)} de 150 avaliadas</strong>
              </div>
              <Progress
                value={Math.min(reviewedWeek, 150)}
                max={150}
                color="bg-[#38bdf8]"
              />
            </div>
            {reviewedToday < 30 ? (
              <div className="flex gap-3 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
                <AlertTriangle className="size-5 shrink-0" />A meta diária ainda
                não foi atingida. Revise {30 - Math.min(reviewedToday, 30)}{" "}
                empresas para concluir.
              </div>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Coins className="size-5 text-[#38bdf8]" />
              Créditos Lusha
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{lusha.remaining}</p>
            <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
              restantes de {lusha.limit}
            </p>
            <Progress
              value={lusha.used}
              max={lusha.limit}
              color={lusha.alert ? "bg-amber-500" : "bg-[#38bdf8]"}
            />
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              {lusha.percent}% consumidos neste mês
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="mt-5 grid gap-5">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>Radar do Dia (Contas Elegíveis · ICP ≥ 50)</CardTitle>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Contas abaixo de ICP 50 ou sem evidência financeira permanecem
                exclusivamente na fila de revisão.
              </p>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/companies">Ver radar completo</Link>
            </Button>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {radarCompanies.length ? (
              <table className="w-full min-w-[1050px] text-left text-sm">
                <thead className="border-b text-xs uppercase whitespace-nowrap text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="p-3">Empresa</th>
                    <th className="p-3">Vertical</th>
                    <th className="p-3">ICP</th>
                    <th className="p-3">Opportunity</th>
                    <th className="p-3">Confidence</th>
                    <th className="p-3">WAAP</th>
                    <th className="p-3">API Sec</th>
                    <th className="p-3">Guardicore</th>
                    <th className="p-3">Solução</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {radarCompanies.map((c) => (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className="p-3 font-semibold">{c.name}</td>
                      <td className="p-3">{c.vertical}</td>
                      <td className="p-3">
                        <Badge className="border-emerald-400/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          {c.purchaseFitScore ?? "Pendente"}
                        </Badge>
                      </td>
                      <td className="p-3">
                        {c.opportunityScore ?? c.score}
                        <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">
                          {scoreLabel(c.opportunityScore ?? c.score)}
                        </span>
                      </td>
                      <td className="p-3">{c.confidenceScore ?? 0}</td>
                      <td className="p-3">{c.waapScore}</td>
                      <td className="p-3">{c.apiScore}</td>
                      <td className="p-3">{c.guardicoreScore}</td>
                      <td className="p-3">
                        <Badge>{c.solution}</Badge>
                      </td>
                      <td className="p-3">
                        <Badge>{c.qualificationStatus ?? "DEMO"}</Badge>
                      </td>
                      <td className="p-3">
                        <div className="flex gap-1">
                          <Button asChild size="sm" variant="ghost">
                            <Link href={`/companies/${c.id}`}>
                              Abrir <ArrowRight className="size-4" />
                            </Link>
                          </Button>
                          {queueByCompany.get(c.id)?.status === "READY" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void updateQueueStatus(
                                  queueByCompany.get(c.id)!.id,
                                  "CLAIMED",
                                ).catch((error) => toast.error(error.message))
                              }
                            >
                              Assumir
                            </Button>
                          ) : null}
                          {queueByCompany.get(c.id)?.status === "CLAIMED" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void updateQueueStatus(
                                  queueByCompany.get(c.id)!.id,
                                  "CONTACTED",
                                ).catch((error) => toast.error(error.message))
                              }
                            >
                              Contatado
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Nenhuma conta elegível (ICP ≥ 50 com evidência financeira e
                evidence gate aprovado) no radar atual.
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Últimas execuções</CardTitle>
          </CardHeader>
          <CardContent>
            <ResearchRunList limit={4} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
