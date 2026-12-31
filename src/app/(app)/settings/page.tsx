import { CheckCircle2, CircleAlert } from "lucide-react";
import { PageHeading } from "@/components/page-heading";
import { SettingsControls } from "@/components/settings-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AGENT_DEFINITIONS, agentNames } from "@/lib/agents/registry";
import { integrationStatus } from "@/lib/env";
import { registerTelegramWebhookAction } from "@/app/(app)/settings/actions";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ telegram?: string }>;
}) {
  const status = integrationStatus();
  // Sem banco a aplicação está em demonstração e não aciona o bot real.
  const telegramEnabled = status.telegram && status.database;
  const telegramResult = (await searchParams).telegram;
  return (
    <>
      <PageHeading
        title="Configurações"
        description="Fontes, metas, quotas globais, agenda America/Sao_Paulo, canal Telegram (IRIS) e estado das integrações de servidor."
      />
      {telegramResult === "connected" ? (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>
            Webhook registrado. O bot enviou uma confirmação no Telegram.
          </span>
        </div>
      ) : telegramResult === "error" ? (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-red-400/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            Não foi possível registrar o webhook. Confira as variáveis do
            Telegram na Vercel e tente novamente.
          </span>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Metas, thresholds e agenda (BRT)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between border-b pb-3">
              <span>Meta diária / semanal</span>
              <strong>30 revisadas · 150/sem</strong>
            </div>
            <div className="flex justify-between border-b pb-3">
              <span>Evidence gate original</span>
              <strong>Opp ≥ 65 · Conf ≥ 70 · ≥ 3 evid.</strong>
            </div>
            <div className="flex justify-between border-b pb-3">
              <span>ICP mínimo (purchaseFitScore)</span>
              <strong>≥ 50 + evidência financeira</strong>
            </div>
            <div className="flex justify-between border-b pb-3">
              <span>Período de exclusão (cooldown)</span>
              <strong>90 dias</strong>
            </div>
            <div className="pt-1">
              <p className="mb-2 text-xs font-semibold uppercase text-slate-500 dark:text-slate-400">
                Agenda multiagente (America/Sao_Paulo)
              </p>
              <div className="grid gap-1.5 text-xs">
                {agentNames.map((name) => (
                  <div key={name} className="flex justify-between">
                    <span className="font-medium">
                      {AGENT_DEFINITIONS[name].displayName}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {AGENT_DEFINITIONS[name].scheduleLabel}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Saúde das integrações</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {Object.entries(status).map(([name, ok]) => (
              <div
                key={name}
                className="flex items-center justify-between text-sm"
              >
                <span className="capitalize">{name}</span>
                <Badge
                  className={
                    ok
                      ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  }
                >
                  {ok ? "Configurada" : "Pendente"}
                </Badge>
              </div>
            ))}
            <p className="pt-3 text-xs text-slate-500 dark:text-slate-400">
              Chaves e segredos nunca são renderizados ou enviados ao cliente.
            </p>
            <form action={registerTelegramWebhookAction} className="pt-2">
              <Button type="submit" disabled={!telegramEnabled}>
                Conectar webhook do Telegram
              </Button>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Registra o endereço no Telegram usando as chaves diretamente no
                servidor, sem expô-las no navegador.
              </p>
            </form>
          </CardContent>
        </Card>
      </div>

      <SettingsControls
        databaseConfigured={status.database}
        telegramConfigured={telegramEnabled}
      />
    </>
  );
}
