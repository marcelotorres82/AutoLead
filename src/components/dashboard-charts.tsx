"use client";

import { useRouter } from "next/navigation";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OverviewMetricsPayload } from "@/lib/analytics-repository";

const SOLUTION_COLORS: Record<string, string> = {
  WAAP: "#38bdf8",
  "API Security": "#10b981",
  Guardicore: "#f59e0b",
};

export function DashboardCharts({ data }: { data: OverviewMetricsPayload }) {
  const router = useRouter();
  const maxFunnel = Math.max(1, ...data.funnel.map((f) => f.count));
  const verticalSummary = data.byVertical
    .filter((v) => v.total > 0)
    .map((v) => `${v.vertical}: ${v.total} (${v.eligible} elegíveis)`)
    .join("; ");

  return (
    <div className="mt-5 grid gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Atividade nos últimos {data.timeSeries.length} dias
          </CardTitle>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Empresas descobertas, incidentes cibernéticos e RFPs coletadas por
            dia (horário de Brasília).
          </p>
        </CardHeader>
        <CardContent>
          <div className="h-64 w-full" role="img" aria-label="Gráfico de série temporal de descobertas, incidentes e RFPs">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={data.timeSeries}
                margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#26364a" opacity={0.35} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: "#94a3b8" }}
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#94a3b8" }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#111c2e",
                    border: "1px solid #26364a",
                    borderRadius: "8px",
                    color: "#e6edf7",
                    fontSize: "12px",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="companies"
                  name="Empresas"
                  stroke="#38bdf8"
                  fill="#38bdf8"
                  fillOpacity={0.2}
                />
                <Area
                  type="monotone"
                  dataKey="rfps"
                  name="RFPs"
                  stroke="#10b981"
                  fill="#10b981"
                  fillOpacity={0.18}
                />
                <Area
                  type="monotone"
                  dataKey="incidents"
                  name="Incidentes"
                  stroke="#f59e0b"
                  fill="#f59e0b"
                  fillOpacity={0.18}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="sr-only">
            Série temporal cobrindo {data.timeSeries.length} dias.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Distribuição por vertical canônica
          </CardTitle>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Clique em qualquer barra para abrir o Radar filtrado pela vertical.
          </p>
        </CardHeader>
        <CardContent>
          <div className="h-64 w-full" role="img" aria-label={`Distribuição por vertical: ${verticalSummary || "sem dados"}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.byVertical}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#26364a" opacity={0.35} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: "#94a3b8" }} />
                <YAxis
                  type="category"
                  dataKey="vertical"
                  width={132}
                  tick={{ fontSize: 11, fill: "#94a3b8" }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#111c2e",
                    border: "1px solid #26364a",
                    borderRadius: "8px",
                    color: "#e6edf7",
                    fontSize: "12px",
                  }}
                />
                <Bar
                  dataKey="total"
                  name="Total"
                  fill="#38bdf8"
                  radius={[0, 4, 4, 0]}
                  cursor="pointer"
                  onClick={(entry) => {
                    const payload = entry?.payload as
                      | { vertical?: string }
                      | undefined;
                    if (payload?.vertical) {
                      router.push(
                        `/companies?vertical=${encodeURIComponent(payload.vertical)}`,
                      );
                    }
                  }}
                />
                <Bar
                  dataKey="eligible"
                  name="Elegíveis (ICP 50+)"
                  fill="#10b981"
                  radius={[0, 4, 4, 0]}
                  cursor="pointer"
                  onClick={(entry) => {
                    const payload = entry?.payload as
                      | { vertical?: string }
                      | undefined;
                    if (payload?.vertical) {
                      router.push(
                        `/companies?vertical=${encodeURIComponent(payload.vertical)}&minIcp=50`,
                      );
                    }
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Resumo: {verticalSummary || "Nenhuma vertical preenchida no período."}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Funil de qualificação comercial
          </CardTitle>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Descoberta → Validação → Qualificação (ICP 50+ e gate) → Aprovação.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.funnel.map((step) => {
            const pct = Math.round((step.count / maxFunnel) * 100);
            const href =
              step.stage.startsWith("Qualificação")
                ? "/companies?minIcp=50&qualification=READY"
                : step.filterStatus
                  ? `/companies?status=${encodeURIComponent(step.filterStatus)}`
                  : "/companies";
            return (
              <button
                key={step.stage}
                type="button"
                onClick={() => router.push(href)}
                className="block w-full rounded-lg border border-transparent p-2 text-left transition hover:border-[#38bdf8]/40 hover:bg-slate-50 dark:hover:bg-[#16243a]"
              >
                <div className="mb-1.5 flex items-center justify-between text-sm">
                  <span className="font-medium">{step.stage}</span>
                  <strong className="tabular-nums">
                    {step.count}{" "}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      ({pct}%)
                    </span>
                  </strong>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#090e19]">
                  <div
                    className="h-full rounded-full bg-[#38bdf8]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Distribuição por solução</CardTitle>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Soluções preservadas: API Security, WAAP e Guardicore (clique para
            filtrar).
          </p>
        </CardHeader>
        <CardContent>
          <div className="h-52 w-full" role="img" aria-label="Distribuição de contas por solução">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.bySolution}
                margin={{ top: 8, right: 16, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#26364a" opacity={0.35} />
                <XAxis dataKey="solution" tick={{ fontSize: 12, fill: "#94a3b8" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#94a3b8" }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#111c2e",
                    border: "1px solid #26364a",
                    borderRadius: "8px",
                    color: "#e6edf7",
                    fontSize: "12px",
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Contas"
                  radius={[6, 6, 0, 0]}
                  cursor="pointer"
                  onClick={(entry) => {
                    const payload = entry?.payload as
                      | { solution?: string }
                      | undefined;
                    if (payload?.solution) {
                      router.push(
                        `/companies?solution=${encodeURIComponent(payload.solution)}`,
                      );
                    }
                  }}
                >
                  {data.bySolution.map((entry) => (
                    <Cell
                      key={entry.solution}
                      fill={SOLUTION_COLORS[entry.solution] ?? "#38bdf8"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {data.bySolution.map((s) => `${s.solution}: ${s.count}`).join(" · ")}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
