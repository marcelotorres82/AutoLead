"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Moon, Save, Send, Sun } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { GLOBAL_DEFAULT_LIMITS } from "@/lib/agents/registry";

export function SettingsControls({
  databaseConfigured,
  telegramConfigured,
}: {
  databaseConfigured: boolean;
  telegramConfigured: boolean;
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const [dailySearchQuota, setDailySearchQuota] = useState<number>(
    GLOBAL_DEFAULT_LIMITS.dailySearchQuota,
  );
  const [dailyAiQuota, setDailyAiQuota] = useState<number>(
    GLOBAL_DEFAULT_LIMITS.dailyAiQuota,
  );
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState<number>(
    GLOBAL_DEFAULT_LIMITS.monthlyBudgetUsd,
  );
  const [saving, setSaving] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);

  useEffect(() => {
    if (!databaseConfigured) return;
    void fetch("/api/agents", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (payload?.usage?.limits) {
          setDailySearchQuota(payload.usage.limits.dailySearchQuota);
          setDailyAiQuota(payload.usage.limits.dailyAiQuota);
          setMonthlyBudgetUsd(payload.usage.limits.monthlyBudgetUsd);
        }
      })
      .catch(() => {});
  }, [databaseConfigured]);

  async function saveQuotas(e: React.FormEvent) {
    e.preventDefault();
    const ok = window.confirm(
      `Confirmar alteração das quotas globais (${dailySearchQuota} buscas/dia, ${dailyAiQuota} chamadas IA/dia, teto US$ ${monthlyBudgetUsd}/mês)?`,
    );
    if (!ok) return;
    setSaving(true);
    try {
      const res = await fetch("/api/agents", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dailySearchQuota,
          dailyAiQuota,
          monthlyBudgetUsd,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Erro ao salvar quotas");
      toast.success("Quotas operacionais atualizadas com auditoria");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  async function sendTelegramTest() {
    const ok = window.confirm(
      "Enviar mensagem de teste para o chat privado autorizado do Telegram?",
    );
    if (!ok) return;
    setTestingTelegram(true);
    try {
      const res = await fetch("/api/telegram/test", { method: "POST" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Falha no teste do Telegram");
      toast.success("Mensagem de teste enviada no Telegram");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha no envio");
    } finally {
      setTestingTelegram(false);
    }
  }

  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Quotas e orçamento global (AEGIS / HERMES)</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveQuotas} className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-xs">
                <span>Buscas / dia</span>
                <Input
                  type="number"
                  min={1}
                  max={200}
                  value={dailySearchQuota}
                  onChange={(e) => setDailySearchQuota(Number(e.target.value))}
                  disabled={!databaseConfigured}
                />
              </label>
              <label className="space-y-1 text-xs">
                <span>Chamadas IA / dia</span>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={dailyAiQuota}
                  onChange={(e) => setDailyAiQuota(Number(e.target.value))}
                  disabled={!databaseConfigured}
                />
              </label>
              <label className="space-y-1 text-xs">
                <span>Orçamento mensal (US$)</span>
                <Input
                  type="number"
                  min={1}
                  max={1000}
                  step="0.5"
                  value={monthlyBudgetUsd}
                  onChange={(e) => setMonthlyBudgetUsd(Number(e.target.value))}
                  disabled={!databaseConfigured}
                />
              </label>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Teto por execução preservado: 16 buscas e 3 chamadas IA. Alterações
              exigem confirmação explícita e são gravadas em auditoria.
            </p>
            <Button type="submit" disabled={!databaseConfigured || saving}>
              <Save className="size-4" />
              {saving ? "Salvando…" : "Salvar quotas"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Preferências visuais e teste de canal IRIS</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 text-sm">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase text-slate-500 dark:text-slate-400">
              Tema da interface (escuro por padrão)
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={resolvedTheme === "dark" ? "default" : "outline"}
                onClick={() => setTheme("dark")}
              >
                <Moon className="size-4" />
                Tema escuro
              </Button>
              <Button
                type="button"
                size="sm"
                variant={resolvedTheme === "light" ? "default" : "outline"}
                onClick={() => setTheme("light")}
              >
                <Sun className="size-4" />
                Tema claro
              </Button>
            </div>
          </div>

          <div className="border-t border-[#d5dfec] pt-4 dark:border-[#26364a]">
            <p className="mb-2 text-xs font-semibold uppercase text-slate-500 dark:text-slate-400">
              Teste autorizado do Telegram (IRIS)
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={!telegramConfigured || testingTelegram}
              onClick={() => void sendTelegramTest()}
            >
              <Send className="size-4" />
              {testingTelegram
                ? "Enviando…"
                : "Enviar alerta de teste autorizado"}
            </Button>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Envia somente para o chat privado autorizado em servidor; tokens e
              segredos nunca são expostos no navegador.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
