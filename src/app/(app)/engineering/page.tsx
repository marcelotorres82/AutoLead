"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  GitPullRequest,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeading } from "@/components/page-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { safeExternalHref } from "@/lib/utils";

type BacklogItem = {
  id: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  sourceError?: string;
  prUrl?: string;
  ciStatus?: string;
  notes?: string;
  createdAt: string;
};

type EngineeringResponse = {
  configured: boolean;
  runnerConnected: boolean;
  runnerNotice: string;
  items: BacklogItem[];
};

export default function EngineeringPage() {
  const [data, setData] = useState<EngineeringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("reliability");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/engineering", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as EngineeringResponse);
    } catch {
      toast.error("Falha ao carregar backlog de engenharia");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function addBacklogItem(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/engineering", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          category,
          notes: notes.trim() || undefined,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Erro ao salvar item");
      toast.success("Item adicionado ao backlog de engenharia");
      setTitle("");
      setNotes("");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeading
        title="Engenharia · HEPHAESTUS & AEGIS"
        description="Backlog incremental, auditoria de erros sanitizados, status de CI e aprovações de PR. Nenhum botão executa merge ou deploy automático em produção."
        action={
          <Button size="sm" variant="outline" onClick={() => void load()}>
            <RefreshCw className="size-4" />
            Atualizar
          </Button>
        }
      />

      <div className="mb-5 grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <AlertTriangle className="size-4 text-amber-400" />
              Status do Runner de Código
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
            <Badge
              className={
                data?.runnerConnected
                  ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
              }
            >
              {data?.runnerConnected
                ? "Runner isolado conectado"
                : "Sem runner headless conectado"}
            </Badge>
            <p>{data?.runnerNotice ?? "Verificando configuração…"}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="size-4 text-emerald-400" />
              Guardrails de Governança
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
            <p>• Branch protegida: nenhuma operação executa merge em main.</p>
            <p>• Máximo de 1 melhoria delimitada por ciclo em branch isolada.</p>
            <p>• Revisão humana obrigatória para thresholds, segurança e migrations.</p>
          </CardContent>
        </Card>
      </div>

      {data?.configured ? (
        <Card className="mb-5">
          <CardHeader>
            <CardTitle className="text-sm">Registrar item de backlog</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={addBacklogItem} className="grid gap-3 md:grid-cols-4">
              <Input
                placeholder="Título da melhoria ou investigação…"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="md:col-span-2"
              />
              <select
                aria-label="Categoria"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-11 rounded-lg border border-[#d5dfec] bg-white px-3 text-sm dark:border-[#26364a] dark:bg-[#090e19]"
              >
                <option value="reliability">Confiabilidade</option>
                <option value="scoring">Scoring / ICP</option>
                <option value="security">Segurança</option>
                <option value="cost">Custos / Quotas</option>
                <option value="ui">Interface</option>
                <option value="testing">Testes</option>
              </select>
              <Button type="submit" disabled={saving || !title.trim()}>
                <Plus className="size-4" />
                {saving ? "Salvando…" : "Adicionar"}
              </Button>
              <Input
                placeholder="Notas técnicas opcionais…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="md:col-span-4"
              />
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Backlog e aprovações pendentes
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Carregando backlog…
            </p>
          ) : !data?.items.length ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              <GitPullRequest className="size-8 text-[#38bdf8]" />
              <p>
                Nenhum item de engenharia aberto. O ciclo HEPHAESTUS (22:00 BRT)
                registra automaticamente falhas sanitizadas quando ocorrerem.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {data.items.map((item) => {
                const prHref = safeExternalHref(item.prUrl);
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-[#d5dfec] p-4 dark:border-[#26364a]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="mb-1.5 flex flex-wrap gap-2">
                          <Badge>{item.status}</Badge>
                          <Badge>{item.category}</Badge>
                          <Badge>Severidade: {item.severity}</Badge>
                          {item.ciStatus ? <Badge>CI: {item.ciStatus}</Badge> : null}
                        </div>
                        <p className="font-semibold">{item.title}</p>
                        {item.notes ? (
                          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                            {item.notes}
                          </p>
                        ) : null}
                        {item.sourceError ? (
                          <p className="mt-2 rounded bg-red-500/10 p-2 font-mono text-[11px] text-red-700 dark:text-red-300">
                            {item.sourceError}
                          </p>
                        ) : null}
                      </div>
                      {prHref ? (
                        <Button asChild size="sm" variant="outline">
                          <a href={prHref} target="_blank" rel="noopener noreferrer">
                            Ver PR
                            <ExternalLink className="size-3.5" />
                          </a>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
