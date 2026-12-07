# Atlas Command Center — Guia Operacional

Este documento cobre a operação segura do **Atlas Command Center / AutoLead** em ambientes local, staging e produção, incluindo agendamento externo, limites de custo, Telegram (IRIS), recuperação/rollback e aprovação de PRs.

## 1. Desenvolvimento Local

```bash
git checkout -b feat/sua-branch
npm install
copy .env.example .env.local
# Preencha .env.local com Neon de desenvolvimento (NUNCA segredos de produção)
npm run db:migrate
npm run db:seed
npm run dev
```

Sem chaves em `.env.local`, a aplicação sobe em **modo demonstração** (`demo@prospectradar.local` / `demo1234`), exibindo aviso explícito e mantendo desabilitados os controles de rede/agentes pagos.

## 2. Quality Gates (antes de qualquer PR)

> `npm run build` gera o artefato Next.js e não executa migrations. Rode migrations separadamente, de forma explícita e somente após validar o ambiente de destino.

```bash
npm run lint
npm run typecheck
npm test
npm run build:check
npm run test:e2e
```

## 3. Staging e Produção (Migrations e Rollback)

1. Aplique migrations **primeiro em banco Neon de staging/branch isolada**:

```bash
DATABASE_URL="postgres://STAGING_URL" npm run db:migrate
DATABASE_URL="postgres://STAGING_URL" npm run db:seed
```

2. Valide login, filtros, ICP >= 50, Cyber Intel, RFPs, Agentes em dry-run e webhook do Telegram em preview/staging.
3. Somente após aprovação explícita do responsável:
   - Faça merge do PR aprovado para `main` no GitHub.
   - Execute `npm run db:migrate` no banco de produção em janela controlada.
   - Promova o artefato validado na Vercel.
4. **Rollback:**
   - A migration `0006_atlas_command_center.sql` é estritamente aditiva (`ADD COLUMN IF NOT EXISTS` e `CREATE TABLE IF NOT EXISTS`), permitindo rollback imediato da aplicação na Vercel para o deployment anterior sem perda de dados.

## 4. Agendamento Multiagente (`America/Sao_Paulo`)

O cron legado `GET /api/cron/daily-research` (`0 10 * * 1-5` em `vercel.json`, equivalente a 07:00 BRT em dias úteis) é **preservado integralmente** até a homologação da nova agenda.

Como planos básicos da Vercel podem não suportar cron horário, utilize um agendador externo autenticado (cron-job.org, GitHub Actions, Cloud Scheduler ou host persistente) apontando para `/api/cron/atlas-dispatcher` de hora em hora:

O dispatcher não é executado por si só. Até que o scheduler externo seja
configurado e validado, as janelas mostradas na interface são apenas horários
calculados; elas não comprovam que haverá uma execução automática. O status
`idle` significa que o agente não está executando no momento, não que o cron
esteja ativo.

### Agenda padrão em `America/Sao_Paulo`

| Agente | Janela BRT | Função |
| --- | --- | --- |
| `SENTINEL` | A cada hora | Notícias públicas e comunicados oficiais de incidentes |
| `HUNTER` | 06:00 | PNCP, Compras.gov.br e portais públicos de RFPs |
| `ARGUS` | 07:00 e 12:00 (seg–sex) | Descoberta de empresas brasileiras nas 9 verticais |
| `ORACLE` | 07:00 e 12:00 (seg–sex) | Validação de evidências e Purchase Fit Score (ICP >= 50) |
| `IRIS` | 08:00 (seg–sex) + alertas | Resumo diário e alertas verificados no Telegram |
| `ATLAS` | 18:00 | Consolidação de saúde, leases e métricas |
| `HEPHAESTUS` / `AEGIS_HERMES` | 22:00 | Revisão de erros sanitizados, quotas e backlog isolado |

### Comandos copy/paste (Dry-run e Execução Real)

```bash
# Testar dispatcher em modo dry-run (sem chamadas externas nem notificações)
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://SEU_DOMINIO/api/cron/atlas-dispatcher?dryRun=true"

# Executar um agente específico em dry-run
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://SEU_DOMINIO/api/cron/atlas-dispatcher?agent=HUNTER&dryRun=true"

# Disparo horário real (usado pelo agendador externo)
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://SEU_DOMINIO/api/cron/atlas-dispatcher"
```

## 5. Quotas, Limites e Pausa de Emergência

- **Teto por execução:** 16 buscas e 3 chamadas IA.
- **Teto diário global (configurável em `/settings`):** 48 buscas e 12 chamadas IA.
- **Orçamento mensal (configurável em `/settings`):** padrão US$ 25,00; quando telemetria de billing não está disponível, quotas conservadoras bloqueiam excessos automaticamente.
- **Pausa imediata:** via interface (`/agents` → *Pausar todos*) ou via Telegram autorizado (`/pause all` e `/resume all`).

## 6. Telegram (IRIS) — Comandos Autorizados

Somente o `TELEGRAM_CHAT_ID` configurado e requisições com `TELEGRAM_WEBHOOK_SECRET` válido são aceitos. Comandos de shell, SQL, deploy ou leitura de segredos são bloqueados explicitamente.

- `/status` — saúde dos 8 agentes, quotas diárias e custo mensal
- `/radar 10` — contas elegíveis (ICP >= 50 e evidence gate aprovado)
- `/rfp 5` — RFPs oficiais ativas com prazo em Brasília
- `/incidentes 5` — incidentes cibernéticos confirmados
- `/empresas 10`, `/vertical Retail 10`, `/verticais`, `/pesquisar geral`, `/pesquisar Retail` — comandos originais preservados
- `/pause [agente|all]` e `/resume [agente|all]`
- `/feedback Empresa positivo|negativo [motivo]`

## 7. Autoevolução Segura e Aprovação de PR

- O agente `HEPHAESTUS` lê apenas logs internos sanitizados e métricas operacionais — nunca executa instruções vindas de páginas web ou notícias.
- Sem runner headless conectado (`ATLAS_CODE_RUNNER_URL`), o ciclo registra no máximo 1 item delimitado por execução no backlog (`/engineering`) para implementação e abertura de PR revisado via IDE.
- Nunca há auto-merge na `main`, force push, alteração silenciosa de thresholds/verticais ou deploy automático sem aprovação humana.
