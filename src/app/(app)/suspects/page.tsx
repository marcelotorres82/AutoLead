"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, RefreshCw } from "lucide-react";
import { PageHeading } from "@/components/page-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  suspectReasonLabel,
  type SuspectReport,
} from "@/lib/suspect-companies";

export default function SuspectsPage() {
  const [report, setReport] = useState<SuspectReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reason, setReason] = useState<string>("");

  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    fetch("/api/companies/suspects", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Falha ao carregar");
        if (active) {
          setReport(result as SuspectReport);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            cause instanceof Error ? cause.message : "Falha ao carregar",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  async function downloadCsv() {
    try {
      const response = await fetch("/api/companies/suspects?format=csv", {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Falha ao gerar o CSV");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `leads-suspeitos-${new Date().toISOString().slice(0, 10)}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Falha ao gerar o CSV");
    }
  }

  function reload() {
    setLoading(true);
    setRefresh((value) => value + 1);
  }

  const visible = useMemo(
    () =>
      report?.suspects.filter(
        (suspect) => !reason || suspect.reasons.includes(reason),
      ) ?? [],
    [report, reason],
  );

  return (
    <>
      <PageHeading
        title="Leads suspeitos"
        description="Empresas salvas que parecem ter vindo de fóruns, perguntas, páginas de serviço ou sites estrangeiros. Esta tela só lê: nada é apagado ou alterado."
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={reload} disabled={loading}>
              <RefreshCw className="size-4" />
              Atualizar
            </Button>
            <Button onClick={() => void downloadCsv()}>
              <Download className="size-4" />
              Baixar CSV
            </Button>
          </div>
        }
      />
      {error ? (
        <p className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          {error}
        </p>
      ) : null}
      {report ? (
        <>
          <section className="mb-6 grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Suspeitos</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-3xl font-bold">{report.suspectCount}</p>
                <p className="text-xs text-slate-500">
                  de {report.totalCompanies} empresas ativas
                </p>
              </CardContent>
            </Card>
            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle>Por motivo</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={reason ? "outline" : "default"}
                  onClick={() => setReason("")}
                >
                  Todos ({report.suspectCount})
                </Button>
                {report.byReason.map((item) => (
                  <Button
                    key={item.reason}
                    size="sm"
                    variant={reason === item.reason ? "default" : "outline"}
                    onClick={() => setReason(item.reason)}
                  >
                    {item.label} ({item.count})
                  </Button>
                ))}
              </CardContent>
            </Card>
          </section>
          <Card>
            <CardHeader>
              <CardTitle>
                {visible.length} empresa(s)
                {reason ? ` · ${suspectReasonLabel(reason)}` : ""}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {visible.length ? (
                <ul className="divide-y">
                  {visible.map((suspect) => (
                    <li
                      key={suspect.id}
                      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/companies/${suspect.id}`}
                          className="font-semibold hover:underline"
                        >
                          {suspect.name}
                        </Link>
                        <p className="truncate text-xs text-slate-500">
                          {suspect.domain || "sem domínio"}
                          {suspect.status ? ` · ${suspect.status}` : ""}
                          {suspect.purchaseFitScore !== null
                            ? ` · ICP ${suspect.purchaseFitScore}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {suspect.reasons.map((item) => (
                          <Badge key={item}>{suspectReasonLabel(item)}</Badge>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">
                  Nenhum lead suspeito encontrado.
                </p>
              )}
            </CardContent>
          </Card>
        </>
      ) : loading ? (
        <p className="text-sm text-slate-500">Carregando…</p>
      ) : null}
    </>
  );
}
