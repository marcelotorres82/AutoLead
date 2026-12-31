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

Fonte da verdade: `vercel.json` (1 execução por dia por agente no plano Hobby, com folga de até 59 minutos) e `.github/workflows/agents-schedule.yml` (rodadas extras de SENTINEL e HUNTER, desligadas até existir a variável `AUTOLEAD_URL` e o segredo `CRON_SECRET` no GitHub). O antigo `/api/cron/daily-research` não é mais agendado.

Fins de semana: ARGUS, HUNTER e ORACLE ficam pausados (`WEEKEND_PAUSED_AGENTS`); o monitoramento de incidentes segue.

Quando um agente agendado falha, o IRIS envia um aviso no Telegram (no máximo um por agente por dia), porque o Hobby guarda logs por só 1 hora.

### Agenda em `America/Sao_Paulo`

| Agente | Vercel (diário) | GitHub Actions (extra) | Função |
| --- | --- | --- | --- |
| `SENTINEL` | 06:00 | 10:00, 14:00, 18:00, 22:00 | Notícias públicas e comunicados oficiais de incidentes |
| `HUNTER` | 07:00 | 13:00, 17:00 (seg–sex) | Busca textual do PNCP (editais abertos de WAF, DDoS, zero trust, APIs), listagem do PNCP e portais públicos de RFPs |
| `ARGUS` | 08:00 (seg–sex) | — | Descoberta de empresas brasileiras nas verticais |
| `ORACLE` | 09:00 (seg–sex) | — | Validação de evidências e Purchase Fit Score (ICP >= 50) |
| `IRIS` | 10:00 + alertas | — | Resumo diário e alertas verificados no Telegram |
| `ATLAS` | 18:00 | — | Consolidação de saúde, leases e métricas |
| `HEPHAESTUS` | 21:00 | — | Revisão de erros sanitizados e backlog isolado |
| `AEGIS_HERMES` | 22:00 | — | Quotas |

## 5. Quotas, Limites e Pausa de Emergência

- **Teto por execução:** 16 buscas e 3 chamadas IA.
- **Teto diário global (configurável em `/settings`):** 48 buscas e 12 chamadas IA.
- **O que consome a quota de buscas:** agentes, pesquisa manual, `/pesquisar`, pesquisa de leads, `daily-research` e atualização de empresa. Uma pesquisa na fila ou em execução reserva o máximo do seu tipo (empresas 8, leads 5, atualização 4) até terminar ou ficar 1 hora sem atualização. SENTINEL (2) e HUNTER (4) reservam o máximo ao iniciar; se o processo cair, a reserva vale até o fim do dia. Sem quota, a API responde 429 e o Telegram avisa que a pesquisa não começou.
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

### Entrega de alertas e relatórios

`src/lib/telegram-delivery.ts` cuida do envio pela Bot API:

- mensagens acima de 4096 caracteres são divididas em partes, quebrando entre linhas;
- 429 respeita `retry_after`; 5xx e erro de rede são repetidos com espera crescente, tudo dentro de um limite de 20 s para caber no `maxDuration` das rotas;
- só conta como entregue a parte que voltou com `message_id`;
- o token do bot é removido de qualquer erro antes de ser gravado.

Na tabela `telegram_notifications`, a chave `dedupe_key` é o ID do relatório. Uma reserva atômica (`SENDING`) impede que o cron da Vercel e o GitHub Actions enviem o mesmo alerta ao mesmo tempo; uma reserva parada há mais de 10 minutos é liberada. As partes confirmadas ficam em `payload.delivery`, então uma nova tentativa do mesmo texto só envia o que faltou. Resposta 200 sem `message_id` vira `UNCONFIRMED` e não é reenviada sozinha, porque a mensagem pode ter chegado.

## 7. Autoevolução Segura e Aprovação de PR

- O agente `HEPHAESTUS` lê apenas logs internos sanitizados e métricas operacionais — nunca executa instruções vindas de páginas web ou notícias.
- Sem runner headless conectado (`ATLAS_CODE_RUNNER_URL`), o ciclo registra no máximo 1 item delimitado por execução no backlog (`/engineering`) para implementação e abertura de PR revisado via IDE.
- Nunca há auto-merge na `main`, force push, alteração silenciosa de thresholds/verticais ou deploy automático sem aprovação humana.

## Pesquisa manual sem custo

Contas pesquisadas na web aberta podem passar pelas mesmas regras de evidência e ICP dos agentes, sem gravar no banco:

```bash
npm run research:score -- pesquisa.json --out resultado.json
```

O formato está em `src/lib/curated-research.ts`. Cada fonte leva um trecho literal da página e a afirmação copiada dele; afirmações que não estão no trecho são rejeitadas.
