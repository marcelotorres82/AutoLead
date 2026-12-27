# Avaliação de hospedagem gratuita em nuvem (issue #4, P1)

Consulta feita em 21/12/2026, só em páginas oficiais dos fornecedores. Limites de plano gratuito mudam: confira os links antes de qualquer decisão. Este documento **não** cria contas, recursos nem altera produção.

## 1. Estado atual

| Peça                              | Onde roda hoje                                      | Fonte no repositório                    |
| --------------------------------- | --------------------------------------------------- | --------------------------------------- |
| App Next.js, API e crons diários  | Vercel (Hobby, conforme `docs/atlas-operations.md`) | `vercel.json`                           |
| Rodadas extras de SENTINEL/HUNTER | GitHub Actions, repositório público                 | `.github/workflows/agents-schedule.yml` |
| Banco                             | Neon Postgres (neon-http)                           | `src/db`                                |
| Engenharia autônoma (este ciclo)  | Tarefa agendada do Claude Code                      | issue #4                                |

Observação: as rodadas extras de `agents-schedule.yml` estão ativas desde 22/12/2026. Antes disso terminavam como `skipped`, por falta da variável `AUTOLEAD_URL`.

## 2. Limites oficiais

### Vercel Hobby

- **Uso permitido:** "You shall only use the Services under a Hobby plan for your personal or non-commercial use." ([Termos, seção 4](https://vercel.com/legal/terms))
- **Cron:** até 100 por projeto. Cada um roda no máximo uma vez por dia, em algum momento dentro da hora UTC agendada. Expressões mais frequentes fazem o deploy falhar. ([Cron Jobs usage and pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing))
- **Funções:** duração máxima de 300 s. Por mês: 4 h de Active CPU, 360 GB-h de memória e 1.000.000 de invocações. ([Hobby](https://vercel.com/docs/plans/hobby))
- **Workflow:** 50.000 eventos por mês e 1 GB gravado. ([Hobby](https://vercel.com/docs/plans/hobby))
- **Logs de runtime:** 1 hora. ([Limits](https://vercel.com/docs/limits))
- **Estouro de franquia:** a Vercel pode pausar o time. Em geral é preciso esperar 30 dias, e a retomada não é automática. ([Fair use](https://vercel.com/docs/limits/fair-use-guidelines))

### GitHub Actions

- Runners padrão hospedados pelo GitHub são gratuitos em repositório público e não consomem a franquia. ([Billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions))
- Em repositório privado no GitHub Free, a franquia é de US$ 12/mês em computação, mais 500 MB de artefatos e 10 GB de cache por repositório. (mesma fonte)
- **Atenção:** o repositório `marcelotorres82/AutoLead` é público, portanto os logs também são. Os workflows já imprimem só o código HTTP.

### Cloudflare Workers Free

Os limites são: ([Limits](https://developers.cloudflare.com/workers/platform/limits/))

- 100.000 requisições por dia;
- 10 ms de CPU por invocação, inclusive em Cron Trigger;
- 5 Cron Triggers por conta;
- 50 subrequisições por requisição.

### Oracle Cloud Always Free

Fonte: [Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

- **Computação:** Ampere A1 com 2 OCPUs e 12 GB no total (equivalente a 1.500 OCPU-h e 9.000 GB-h por mês), ou até 2 VMs AMD micro com 1 GB cada.
- **Disco:** 200 GB de block storage.
- **Região:** só a região inicial da conta (home region).
- **Recuperação de instância ociosa:** a Oracle pode recuperar a instância se, por 7 dias seguidos, o p95 de CPU, a rede e a memória (esta só no A1) ficarem abaixo de 20%.
- **Disponibilidade:** pode faltar capacidade (erro _out of host capacity_).

### Neon Free

Fonte: [Plans](https://neon.com/docs/introduction/plans)

- **Armazenamento:** 1 GB por projeto (20 GB somando todos os projetos).
- **Computação:** 100 CU-h por projeto por mês.
- **Suspensão:** o banco suspende após 5 minutos sem uso, e no plano Free isso não pode ser desligado.
- **Restore:** janela de até 6 h.
- **Transferência:** 5 GB de rede pública por mês.

### Tarefas agendadas do Claude Code (antigas "routines")

Fonte: [Scheduled tasks](https://code.claude.com/docs/en/routines)

- **Planos:** Pro, Max, Ultra, Team e Enterprise. Recurso em _research preview_.
- **Consumo:** usam a cota da assinatura, como as sessões interativas. Sem créditos de uso, novas execuções são recusadas até a janela renovar.
- **Frequência:** o intervalo mínimo é de 1 hora, e expressões mais frequentes são rejeitadas. Há um limite de 100 execuções agendadas por hora por conta.
- **Autenticação:** pela conta GitHub conectada no claude.ai, com push em branches `claude/`. Não é preciso copiar token local para CI.

## 3. Conclusões

1. **Bloqueio de conformidade (achado principal):** o AutoLead faz prospecção comercial (vendas Akamai), e os termos da Vercel restringem o Hobby a uso pessoal ou não comercial. Para uso profissional, a hospedagem atual não é elegível sem upgrade (custo, que exige autorização) ou migração. **Decisão do responsável.** Este ciclo não mudou nada em produção.
2. **Engenharia autônoma:** a tarefa agendada do Claude Code já atende ao requisito de "consumir o backlog com autenticação oficial, sem token local em CI e sem API paga". O custo fica dentro da assinatura, e o limite real é a cota de uso. Não há indicação oficial de que a assinatura cubra runners do GitHub Actions executando o Claude, então não se deve montar isso.
3. **Scheduler intradiário:** no Hobby, o cron é diário. O GitHub Actions num repositório público é gratuito e já tem um workflow pronto, com concorrência e timeout. Ele está ligado desde 22/12/2026. A idempotência já existe no dispatcher (`idempotencyKey = cron:<agente>:<data>:h<hora>`).
4. **Cloudflare Workers Free:** não serve para rodar o app. Os 10 ms de CPU por invocação são insuficientes para Next.js com pesquisa e IA. Só seria útil como disparador de cron (5 por conta), papel que o GitHub Actions já cumpre sem custo.
5. **Oracle Always Free:** é a única opção gratuita com processo contínuo e recursos de sobra (Next.js com `next start`, cron do sistema, worker). Custos ocultos são de operação, não financeiros: patching, TLS, backup, risco de recuperação por ociosidade e falta de capacidade. Os termos de uso comercial do Free Tier **não foram verificados** neste ciclo. Seria uma prova de conceito separada, nunca uma migração direta.
6. **Neon Free:** atende ao volume atual, mas a suspensão automática adiciona latência de _cold start_, e o restore cobre só 6 h. Em 23/12/2026, uma leitura automatizada dos [termos de serviço](https://neon.com/terms-of-service) não encontrou cláusula que restrinja o uso a fins não comerciais; ela não substitui análise jurídica.

## 4. Proposta (nada aplicado)

| Opção                                              | Custo                   | Esforço                 | Risco                                          |
| -------------------------------------------------- | ----------------------- | ----------------------- | ---------------------------------------------- |
| A. Vercel Pro (manter a arquitetura)               | Pago, exige autorização | Baixo                   | Baixo                                          |
| B. Oracle A1 com app, cron e Neon                  | US$ 0                   | Alto (operação própria) | Médio: recuperação por ociosidade e capacidade |
| C. Manter Hobby só para demonstração e operar fora | US$ 0                   | Médio                   | Depende do destino                             |

Pré-requisitos para qualquer migração:

- teste de migração e rollback do banco;
- deploy de staging;
- E2E contra staging;
- aprovação explícita.

O guarda `src/lib/schedule-config.test.ts` impede regressões de configuração. Ele falha se:

- algum cron de `vercel.json` rodar mais de uma vez por dia (o deploy no Hobby quebraria);
- algum cron apontar para um agente inexistente ou estiver duplicado;
- algum workflow do GitHub Actions ficar sem `concurrency` ou sem `timeout-minutes` (até 30 min) em cada job.
