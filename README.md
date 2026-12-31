# Atlas Command Center · AutoLead (Prospect Radar)

Plataforma semi-autônoma e multiagente de inteligência comercial para pesquisar, monitorar incidentes públicos, acompanhar RFPs oficiais, qualificar contas com **Purchase Fit Score (ICP >= 50)** e priorizar prospecção consultiva com evidências verificáveis. O produto separa fatos confirmados, sinais comerciais e hipóteses; não integra nem automatiza LinkedIn, Sales Navigator, Salesforce, SalesLoft ou Lusha.

> **Operação Atlas Command Center:** consulte o guia completo em [docs/atlas-operations.md](docs/atlas-operations.md) para comandos copy/paste de local, staging, produção, agendador externo (`/api/cron/atlas-dispatcher`), quotas, Telegram (IRIS), rollback e aprovação de PR.

## Novidades do Atlas Command Center v2

- **Dashboard responsivo (dark padrão `#090e19` / light opcional):** KPIs clicáveis com denominadores, gráficos Recharts interativos com drill-down, funil comercial, métricas de precisão humana, duplicação e cobertura das 9 verticais canônicas.
- **Purchase Fit Score (ICP 0–100, mínimo 50):** rubrica determinística em 5 componentes (`capacidade financeira 30`, `porte/complexidade 20`, `maturidade tecnológica 15`, `aderência técnica 20`, `investimento em TI 15`), exigindo evidência financeira confiável além do evidence gate original (`opportunity >= 65`, `confidence >= 70`, `>= 3` evidências e 1 FACT verificado).
- **Arquitetura multiagente persistente:** `ATLAS`, `ARGUS`, `SENTINEL` (Cyber Intel), `HUNTER` (RFP/PNCP), `ORACLE`, `IRIS` (Telegram), `HEPHAESTUS` (backlog isolado) e `AEGIS/HERMES` (custos, quotas e saúde), com locks/leases, dry-run, pausa global/individual e auditoria.
- **Telegram evoluído (IRIS):** preserva todos os comandos existentes e acrescenta `/status`, `/radar`, `/rfp`, `/incidentes`, `/pause`, `/resume` e `/feedback`, com deduplicação e bloqueio explícito de comandos de shell/SQL/deploy.

## Arquitetura e stack

- Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS 4, componentes shadcn/ui/Radix e Lucide.
- Neon Postgres via `@neondatabase/serverless`, Drizzle ORM/Kit e migrations versionadas.
- Exa para pesquisa pública e Gemini, Anthropic ou OpenAI para análise estruturada validada por Zod.
- Taxonomia fechada de nove verticais e suas subverticais, classificada pelo core business com fonte e justificativa obrigatórias.
- Vercel Blob privado para backups JSON; Vercel Cron para pesquisa nos dias úteis.
- Vitest para domínio e Playwright para fluxos essenciais.
- Pipeline evidence-first com sinais técnicos determinísticos, scores independentes, evidence gate, fila diária e cooldown de 90 dias.
- Telegram Bot API via webhook para consultas, pesquisas e notificações.

A documentação do Prospect Radar 2.0 está em `docs/architecture.md`, `docs/research-pipeline.md`, `docs/scoring.md`, `docs/evidence-model.md`, `docs/providers.md`, `docs/deployment.md` e no plano incremental `docs/prospect-radar-2-migration-plan.md`.

Server Components fazem leituras; mutações interativas usam endpoints/ações autenticados; integrações ficam em adaptadores de servidor (`src/lib/providers`). `getDb()` inicializa Neon de forma lazy, portanto o build não depende de `DATABASE_URL`. Sem segredos, o app funciona com empresas e fontes fictícias claramente marcadas.

## Pré-requisitos e instalação

- Node.js 24 LTS e npm 11+
- Uma conta Vercel para produção

```bash
npm install
copy .env.example .env.local
npm run dev
```

Abra `http://localhost:3000`. Em desenvolvimento, use `demo@prospectradar.local` / `demo1234`. Essas credenciais demo são recusadas em produção e em qualquer build (`next build`) com banco configurado; nesses ambientes `AUTH_SECRET` é obrigatória, inclusive em Preview. O `npm run dev` sempre as aceita: não o exponha em rede com um banco real.

## Variáveis de ambiente

| Variável                  | Uso                                                           |
| ------------------------- | ------------------------------------------------------------- |
| `DATABASE_URL`            | String de conexão Neon (somente servidor)                     |
| `EXA_API_KEY`             | Busca pública                                                 |
| `GEMINI_API_KEY`          | Análise estruturada principal                                 |
| `GEMINI_MODEL`            | Modelo, padrão `gemini-3.1-flash-lite`                        |
| `GROQ_API_KEY`            | Reserva gratuita quando o Gemini falha (conta sem cartão)     |
| `GROQ_MODEL`              | Modelo do Groq, padrão `openai/gpt-oss-120b`                  |
| `OPENAI_API_KEY`          | Fallback opcional para análise                                |
| `OPENAI_MODEL`            | Modelo OpenAI, padrão `gpt-5-mini`                            |
| `LLM_PROVIDER`            | Provider preferido: `auto`, `gemini`, `anthropic` ou `openai` |
| `LLM_MODEL`               | Override opcional do modelo do provider escolhido             |
| `RESEARCH_DEBUG`          | Logs estruturados de diagnóstico, sem secrets                 |
| `CRON_SECRET`             | Segredo aleatório com pelo menos 24 caracteres                |
| `BLOB_READ_WRITE_TOKEN`   | Vercel Blob privado                                           |
| `AUTH_SECRET`             | Segredo de sessão com pelo menos 32 caracteres                |
| `ADMIN_EMAIL`             | E-mail administrativo                                         |
| `ADMIN_PASSWORD_HASH`     | Hash bcrypt; nunca senha pura                                 |
| `TELEGRAM_BOT_TOKEN`      | Token fornecido pelo BotFather (servidor)                     |
| `TELEGRAM_CHAT_ID`        | Chat privado autorizado a usar o bot                          |
| `TELEGRAM_WEBHOOK_SECRET` | Segredo enviado pelo Telegram ao webhook                      |
| `NEXT_PUBLIC_APP_URL`     | Origem canônica, sem barra final                              |

Gere segredos com `openssl rand -base64 32`. Gere o hash da senha:

```bash
npm run auth:hash -- "uma-senha-longa-e-unica"
```

## Neon, migrations e seed

No painel Vercel, abra Marketplace, instale Neon Postgres no projeto e conecte todos os ambientes desejados. A integração cria a string de conexão; confirme que ela está disponível como `DATABASE_URL` ou copie a variável correspondente para esse nome.

```bash
npm run db:generate
npm run db:migrate
npm run db:seed
```

O seed é idempotente: cadastra as nove verticais e suas subverticais oficiais, metas 30/150, limites operacionais e o mês atual do controle Lusha. Rode-o novamente após atualizar uma instalação existente para incluir `Video Media` e atualizar as descrições da taxonomia.

## Exa, provedores de IA e Blob

Crie chaves nos painéis dos provedores e salve-as exclusivamente nas variáveis de servidor da Vercel. Gemini é usado primeiro; OpenAI fica como fallback opcional. Para Blob, instale Vercel Blob no Marketplace/Storage, selecione acesso privado e conecte o store ao projeto. Nunca prefixe essas chaves com `NEXT_PUBLIC_`.

Sem qualquer uma das integrações principais, o banner de demonstração permanece ativo e chamadas reais são desabilitadas com orientação na tela.

## Pesquisa de leads nas empresas aprovadas

Depois de mudar uma empresa para `Aprovada para pesquisar leads`, selecione até cinco contas na tabela e use **Leads**. Cada empresa inicia um workflow independente com consultas Exa complementares: cargos e liderança, perfis públicos indexados do LinkedIn, página institucional da equipe e movimentações profissionais recentes. O limite por lote contém o consumo da franquia já configurada.

O fluxo não acessa uma sessão do LinkedIn, não automatiza Sales Navigator e não coleta e-mail ou telefone. A IA só pode criar candidatos apoiados por URLs retornadas na pesquisa, limita a confiança quando o vínculo é provável ou incerto e salva tudo como `Pendente de validação`. Na tela Personas, confirme cargo e empresa atual manualmente — idealmente no Sales Navigator —, aprove ou descarte e somente então consulte o Lusha manualmente quando fizer sentido.

Resultados repetidos são comparados por URL de perfil ou pela combinação nome + cargo dentro da mesma empresa. Assim, uma nova pesquisa reaproveita o histórico sem eliminar homônimos que ocupem funções diferentes.

## Pesquisa diária e Cron

Os agentes são agendados em `vercel.json` (um cron por agente, horários em UTC) e, opcionalmente, em `.github/workflows/agents-schedule.yml`; a agenda completa está em `docs/atlas-operations.md`. Os endpoints exigem `Authorization: Bearer ${CRON_SECRET}` e usam a data de Brasília na chave de idempotência. A estratégia prevista é busca ampla por vertical, normalização/deduplicação, análise em lote e enriquecimento sob demanda — não 30 análises profundas dentro da mesma função.

A classificação considera a principal fonte de receita ou missão institucional. Canal digital, e-commerce, aplicativo ou portal secundário não altera a vertical. A persistência rejeita pares vertical/subvertical fora da taxonomia e exige uma fonte retornada pela busca para comprovar o core business; não há fallback automático para `Other Media`.

Antes de analisar as fontes, o fluxo envia à IA o inventário de nomes, nomes fantasia, aliases e domínios já persistidos. Os resultados das consultas são intercalados por posição, normalizados por URL e limitados por domínio antes do corte de contexto, evitando que as primeiras verticais ou um único portal ocupem toda a análise.

Teste manualmente:

```bash
curl -H "Authorization: Bearer SEU_CRON_SECRET" http://localhost:3000/api/cron/daily-research
```

Confira no plano Vercel escolhido a disponibilidade e precisão do Cron e o limite de duração de Functions. O handler declara Node.js runtime e `maxDuration = 60`; planos e limites mudam, então valide no painel antes do deploy.

## Telegram

Crie um bot com o `@BotFather`, envie uma primeira mensagem para ele e descubra o seu `chat.id` com `getUpdates`. Configure as três variáveis `TELEGRAM_*` na Vercel e registre o webhook após o deploy:

```bash
curl -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -H "Content-Type: application/json" \
  -d "{\"url\":\"https://SEU_DOMINIO/api/telegram/webhook\",\"secret_token\":\"$TELEGRAM_WEBHOOK_SECRET\",\"allowed_updates\":[\"message\"],\"drop_pending_updates\":true}"
```

Comandos disponíveis: `/empresas 10`, `/vertical Retail 10`, `/verticais`, `/pesquisar geral`, `/pesquisar Retail` e `/ajuda`. Somente o `TELEGRAM_CHAT_ID` configurado é aceito. Pesquisas rodam no workflow durável e o bot envia os nomes das novas empresas quando a execução termina.

Cada `update_id` é executado no máximo uma vez depois de concluído: o webhook reserva o identificador em `research_cache` (`kind = telegram_update`, validade de 3 dias, sem o texto da mensagem) antes de rodar o comando. Reservas vencidas são apagadas a cada nova reserva.

- Reenvio de um update já concluído é ignorado (200).
- Reenvio de um update ainda em processamento recebe 503 com `Retry-After`, para o Telegram tentar de novo depois.
- Comandos que gravam algo a cada execução (`/feedback`, `/pause`, `/resume`) não são repetidos: se falharem, ou se a execução anterior tiver sido interrompida há mais de 60 s, o webhook responde 200, grava `FAILED` (só a classe e o código do erro) e avisa no chat para conferir e reenviar.
- Os demais comandos (consultas e `/pesquisar`, cuja execução é chaveada pelo `update_id`) liberam a reserva quando falham e respondem 500. Uma reserva interrompida há mais de 60 s é retomada no reenvio.
- Se a reserva não puder ser gravada, nada é executado e o webhook responde 503. Sem banco configurado, o comportamento anterior é mantido.
- Os logs do webhook trazem só a classe e o código do erro, nunca o texto do comando.

## Exportação, backup e restauração

- CSV é UTF-8 com BOM, escapa aspas/quebras e neutraliza células iniciadas por `=`, `+`, `-` ou `@`.
- JSON inclui versão, data, filtros, empresas, evidências, personas e histórico.
- Backups reais usam caminho `backups/YYYY/MM/prospect-radar-YYYY-MM-DD-HHmmss.json`, SHA-256 e Blob privado. Downloads devem passar por handler autenticado; não exponha URL permanente.
- A restauração deve ser iniciada em modo de simulação, comparar domínio/CNPJ/nome/aliases, exibir conflitos e só gravar após confirmação. Toda tentativa gera auditoria.

## Segurança

Sessões são JWT assinadas em cookie HTTP-only, `sameSite=lax` e `secure` em produção. Login possui rate limit em memória (troque por store compartilhado em escala horizontal), verificação de origem e bcrypt custo 12. CSP e headers de segurança são configurados em `next.config.ts`. Adaptadores externos têm timeout, validação Zod e bloqueio básico de SSRF/protocolos/IPs privados. Não são registrados segredos, sessões ou cabeçalhos sensíveis.

Não faça scraping/login/navegação automática no LinkedIn, não solicite credenciais corporativas e não use a aplicação para port scanning, pentest ou alegações de vulnerabilidade. A pesquisa de pessoas aceita apenas URLs públicas já indexadas pelo Exa; a validação em Sales Navigator e o uso de Lusha continuam manuais, sem sincronização.

## Qualidade

```bash
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
npm run build
```

`npm run build` não executa migrations. Rode `npm run db:migrate` e `npm run db:seed` explicitamente apenas no banco de desenvolvimento/staging apropriado. Os testes unitários cobrem domínio/nome, score, duplicidade, schema da IA, cron, CSV/injection, backup, metas e Lusha. Playwright cobre login, painel, pesquisa/filtros, status, persona e exportação.

## Deploy na Vercel

1. Envie o repositório a um provedor Git e importe-o na Vercel.
2. Instale Neon e Blob pelo Marketplace e configure Preview para usar um banco Neon isolado de staging.
3. Execute `npm run db:migrate` e `npm run db:seed` explicitamente contra esse banco de staging.
4. Configure `AUTH_SECRET` também em Preview, faça o deploy e valide login, exportação, pesquisa e backup.
5. Após aprovação, aplique as migrations no banco de produção em janela controlada e promova o artefato validado. O build da Vercel não executa migrations automaticamente.

CLI opcional:

```bash
npx vercel link
npx vercel env pull .env.local
npx vercel build --prod
npx vercel deploy --prebuilt --prod
```

## Solução de problemas

- Build sem banco: confirme que nenhum módulo chama `neon()` no topo; use apenas `getDb()`.
- Tela em modo demo: consulte Configurações; faltam uma ou mais variáveis.
- Cron 401: `CRON_SECRET` do projeto e header não coincidem.
- Falha Exa/IA: verifique chave, quota e logs da execução; o app mantém estado vazio e permite retry.
- Excel exibe acentos incorretos: baixe pelo endpoint CSV, que inclui BOM UTF-8.
- Horário deslocado: o schedule é UTC, enquanto a chave diária usa `America/Sao_Paulo`.

## Estrutura principal

```text
src/app/                 páginas, layouts e Route Handlers
src/components/          design system, shell e estado demo
src/db/                  schema Drizzle e conexão Neon lazy
src/lib/providers/       interfaces e adaptadores Exa/IA/Telegram/Blob
src/lib/                 domínio, autenticação, CSV, backup e segurança
drizzle/                 migrations SQL versionadas
scripts/                 migration, seed e hash bcrypt
e2e/                     testes Playwright
```

O modo demo persiste alterações no `localStorage` do navegador para facilitar a avaliação. Em produção, use Neon como fonte de verdade e um rate limiter compartilhado (por exemplo, Redis gerenciado) quando houver mais de uma instância.
