"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeading } from "@/components/page-heading";
import { Progress } from "@/components/progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type {
  AgentName,
  AgentOperationalStatus,
  AgentStatusView,
  AgentTaskView,
} from "@/lib/agents/registry";

type AgentsApiPayload = {
  configured: boolean;
  agents: AgentStatusView[];
  tasks: AgentTaskView[];
  usage: {
    searchesToday: number;
    aiCallsToday: number;
    monthlyCostUsd: number;
    limits: {
      maxSearchesPerRun: number;
      maxAiCallsPerRun: number;
      dailySearchQuota: number;
      dailyAiQuota: number;
      monthlyBudgetUsd: number;
    };
  };
};

function statusBadge(status: AgentOperationalStatus) {
  if (status === "running") {
    return (
      <Badge className="border-[#38bdf8]/40 bg-[#38bdf8]/15 text-[#0284c7] dark:text-[#38bdf8]">
        <RefreshCw className="size-3 animate-spin" />
        Executando
      </Badge>
    );
  }
  if (status === "idle") {
    return (
      <Badge className="border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="size-3.5" />
        Saudável (idle)
      </Badge>
    );
  }
  if (status === "paused") {
    return (
      <Badge className="border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300">
        <Pause className="size-3.5" />
        Pausado
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge className="border-red-400/40 bg-red-500/15 text-red-700 dark:text-red-300">
        <XCircle className="size-3.5" />
        Falha
      </Badge>
    );
  }
  return (
    <Badge className="border-slate-400/40 bg-slate-500/15 text-slate-600 dark:text-slate-300">
      <AlertTriangle className="size-3.5" />
      Não configurado
    </Badge>
  );
}

export default function AgentsPage() {
  const [data, setData] = useState<AgentsApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [dryRunMode, setDryRunMode] = useState(true);
  const [busyAgent, setBusyAgent] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/agents", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as AgentsApiPayload);
    } catch {
      toast.error("Não foi possível carregar o status dos agentes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const init = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    return () => {
      window.clearTimeout(init);
      window.clearInterval(timer);
    };
  }, [load]);

  async function triggerAgent(agent: AgentStatusView) {
    if (!data?.configured) return;
    if (!dryRunMode && agent.costBearing) {
      const ok = window.confirm(
        `Executar ${agent.displayName} em modo REAL? Este agente consome quota de buscas/IA dentro do teto configurado.`,
      );
      if (!ok) return;
    }
    setBusyAgent(agent.name);
    try {
      const res = await fetch(`/api/agents/${agent.name}/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dryRun: dryRunMode }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Falha ao executar agente");
      toast.success(
        `${agent.displayName}: ${dryRunMode ? "simulação dry-run concluída" : "execução concluída"}`,
      );
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyAgent(null);
    }
  }

  async function runCoreCollection() {
    if (!data?.configured || busyAgent !== null) return;
    if (!window.confirm("Executar pesquisa real em fontes públicas e qualificação ICP, sem IA tarifável?")) return;
    setBusyAgent("CORE");
    try {
      for (const name of ["SENTINEL", "HUNTER", "ORACLE"] as const) {
        try {
          const res = await fetch(`/api/agents/${name}/run`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ dryRun: false }),
          });
          const payload = await res.json();
          if (!res.ok) throw new Error(payload.error ?? `HTTP ${res.status}`);
          if (payload.status !== "completed") {
            toast.error(`${name}: ${payload.status ?? "status desconhecido"}`);
          } else {
            toast.success(`${name}: ${payload.resultCount ?? 0} resultados processados`);
          }
        } catch (error) {
          toast.error(`${name}: ${error instanceof Error ? error.message : "Falha"}`);
        }
        await load();
      }
    } finally {
      setBusyAgent(null);
    }
  }

  async function togglePause(target: AgentName | "ALL", paused: boolean) {
    setBusyAgent(target);
    try {
      const res = await fetch(`/api/agents/${target}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paused }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Falha ao atualizar pausa");
      toast.success(
        `${target}: ${paused ? "pausado" : "retomado"} com auditoria registrada`,
      );
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro inesperado");
    } finally {
      setBusyAgent(null);
    }
  }

  async function retryTask(taskId: string) {
    setBusyAgent(taskId);
    try {
      const res = await fetch(`/api/agents/tasks/${taskId}/retry`, {
        method: "POST",
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Falha no retry");
      toast.success("Reexecução concluída");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro no retry");
    } finally {
      setBusyAgent(null);
    }
  }

  return (
    <>
      <PageHeading
        title="Agentes · Atlas Multiagente"
        description="Orquestração persistente de ATLAS, ARGUS, SENTINEL, HUNTER, ORACLE, IRIS, HEPHAESTUS e AEGIS/HERMES com quotas, locks, dry-run e auditoria."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#d5dfec] bg-white px-3 py-2 text-xs font-medium dark:border-[#26364a] dark:bg-[#111c2e]">
              <input
                type="checkbox"
                checked={dryRunMode}
                onChange={(e) => setDryRunMode(e.target.checked)}
              />
              Modo Dry-run (sem rede/custo)
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={!data?.configured || busyAgent !== null}
              onClick={() => void togglePause("ALL", true)}
            >
              <Pause className="size-4" />
              Pausar todos
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!data?.configured || busyAgent !== null}
              onClick={() => void togglePause("ALL", false)}
            >
              <Play className="size-4" />
              Retomar todos
            </Button>
            <Button
              size="sm"
              disabled={!data?.configured || busyAgent !== null}
              onClick={() => void runCoreCollection()}
            >
              <Play className="size-4" />
              {busyAgent === "CORE" ? "Coletando..." : "Executar coleta real"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void load()}>
              <RefreshCw className="size-4" />
              Atualizar
            </Button>
          </div>
        }
      />

      {data && !data.configured ? (
        <div className="mb-5 rounded-xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
          <strong>Runtime persistente não configurado neste ambiente.</strong>{" "}
          Conecte o banco Neon (`DATABASE_URL`) para habilitar a fila
          persistente, controles de execução e auditoria dos agentes. Controles
          fictícios permanecem desabilitados.
        </div>
      ) : null}

      <div
        role="status"
        className="mb-5 rounded-xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm text-amber-950 dark:text-amber-200"
      >
        <strong>Agenda diária preparada; execução automática depende do ambiente.</strong>{" "}
        O cron nativo da Vercel só dispara em produção. As janelas indicadas são
        previsões até existir histórico real. Em Preview, use Executar coleta real
        para testar SENTINEL, HUNTER e ORACLE. Retomar todos apenas remove a pausa;
        o modo Dry-run simula execuções individuais sem buscar na rede.
      </div>

      {data ? (
        <div className="mb-5 grid gap-4 md:grid-cols-3">
          <Card>
            <CardContent className="space-y-2 pt-4 text-xs">
              <div className="flex justify-between">
                <span>Buscas hoje (teto global)</span>
                <strong>
                  {data.usage.searchesToday} / {data.usage.limits.dailySearchQuota}
                </strong>
              </div>
              <Progress
                value={data.usage.searchesToday}
                max={data.usage.limits.dailySearchQuota}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Máximo por execução: {data.usage.limits.maxSearchesPerRun} buscas
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-2 pt-4 text-xs">
              <div className="flex justify-between">
                <span>Chamadas IA hoje</span>
                <strong>
                  {data.usage.aiCallsToday} / {data.usage.limits.dailyAiQuota}
                </strong>
              </div>
              <Progress
                value={data.usage.aiCallsToday}
                max={data.usage.limits.dailyAiQuota}
                color="bg-emerald-500"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Máximo por execução: {data.usage.limits.maxAiCallsPerRun} chamadas
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-2 pt-4 text-xs">
              <div className="flex justify-between">
                <span>Orçamento mensal estimado</span>
                <strong>
                  US$ {data.usage.monthlyCostUsd.toFixed(2)} / US${" "}
                  {data.usage.limits.monthlyBudgetUsd.toFixed(2)}
                </strong>
              </div>
              <Progress
                value={Math.round(data.usage.monthlyCostUsd * 100)}
                max={Math.max(1, Math.round(data.usage.limits.monthlyBudgetUsd * 100))}
                color="bg-amber-500"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Quotas conservadoras aplicadas automaticamente sem telemetria de
                billing.
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-56 animate-pulse rounded-xl border border-[#d5dfec] bg-white/60 dark:border-[#26364a] dark:bg-[#111c2e]/60"
            />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {(data?.agents ?? []).map((agent) => (
            <Card key={agent.name} className="flex flex-col justify-between">
              <CardHeader className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="grid size-8 place-items-center rounded-lg bg-[#38bdf8]/15 text-[#38bdf8]">
                      <Bot className="size-4" />
                    </span>
                    <div>
                      <CardTitle className="text-sm">
                        {agent.displayName}
                      </CardTitle>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {agent.role}
                      </p>
                    </div>
                  </div>
                  {statusBadge(agent.status)}
                </div>
                <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
                  {agent.description}
                </p>
              </CardHeader>

              <CardContent className="space-y-3 text-xs">
                <div className="space-y-1 rounded-lg border border-[#d5dfec] bg-[#f4f7fb] p-2.5 dark:border-[#26364a] dark:bg-[#090e19]">
                  <p>
                    <span className="text-slate-500 dark:text-slate-400">
                      Agenda lógica (BRT):
                    </span>{" "}
                    <strong>{agent.scheduleLabel}</strong>
                  </p>
                  <p>
                    <span className="text-slate-500 dark:text-slate-400">
                      Última execução:
                    </span>{" "}
                    {agent.lastRunAt
                      ? new Date(agent.lastRunAt).toLocaleString("pt-BR", {
                          timeZone: "America/Sao_Paulo",
                        })
                      : "Nunca executado"}
                  </p>
                  <p>
                    <span className="text-slate-500 dark:text-slate-400">
                      Próxima janela calculada:
                    </span>{" "}
                    {agent.nextRunAt
                      ? new Date(agent.nextRunAt).toLocaleString("pt-BR", {
                          timeZone: "America/Sao_Paulo",
                        })
                      : "Sob demanda"}
                  </p>
                  <p>
                    <span className="text-slate-500 dark:text-slate-400">
                      Resultados / Duração / Custo:
                    </span>{" "}
                    {agent.lastResultCount} ·{" "}
                    {agent.lastDurationMs ? `${agent.lastDurationMs}ms` : "—"} ·
                    US$ {agent.monthlyCostUsd.toFixed(2)}
                  </p>
                </div>

                {agent.lastError ? (
                  <p className="rounded-lg border border-red-400/30 bg-red-500/10 p-2 text-[11px] text-red-700 dark:text-red-300">
                    Erro sanitizado: {agent.lastError}
                  </p>
                ) : null}

                <div className="flex gap-2">
                  <Button
                    size="sm"
                    className="flex-1"
                    disabled={
                      !data?.configured ||
                      agent.status === "not_configured" ||
                      agent.paused ||
                      busyAgent !== null
                    }
                    onClick={() => void triggerAgent(agent)}
                  >
                    <Play className="size-3.5" />
                    {busyAgent === agent.name
                      ? "Executando…"
                      : dryRunMode
                        ? "Dry-run"
                        : "Executar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!data?.configured || busyAgent !== null}
                    onClick={() => void togglePause(agent.name, !agent.paused)}
                  >
                    {agent.paused ? "Retomar" : "Pausar"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="text-base">
            Fila e histórico de tarefas dos agentes
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {data?.tasks.length ? (
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="border-b text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3">Agente</th>
                  <th className="p-3">Gatilho</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Modo</th>
                  <th className="p-3">Buscas / IA</th>
                  <th className="p-3">Duração</th>
                  <th className="p-3">Início (BRT)</th>
                  <th className="p-3">Erro / Ação</th>
                </tr>
              </thead>
              <tbody>
                {data.tasks.map((task) => (
                  <tr key={task.id} className="border-b last:border-0">
                    <td className="p-3 font-semibold">{task.agentName}</td>
                    <td className="p-3">{task.taskType}</td>
                    <td className="p-3">
                      <Badge>{task.status}</Badge>
                    </td>
                    <td className="p-3">{task.dryRun ? "Dry-run" : "Real"}</td>
                    <td className="p-3">
                      {task.searchCount} / {task.aiCallCount}
                    </td>
                    <td className="p-3">
                      {task.durationMs ? `${task.durationMs}ms` : "—"}
                    </td>
                    <td className="p-3">
                      {task.startedAt
                        ? new Date(task.startedAt).toLocaleString("pt-BR", {
                            timeZone: "America/Sao_Paulo",
                          })
                        : "—"}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        {task.errorMessage ? (
                          <span className="max-w-xs truncate text-red-500">
                            {task.errorMessage}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                        {task.status === "FAILED" &&
                        task.attempts < task.maxAttempts ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyAgent !== null}
                            onClick={() => void retryTask(task.id)}
                          >
                            <RotateCcw className="size-3" />
                            Retry
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              Nenhuma tarefa registrada ainda.
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
