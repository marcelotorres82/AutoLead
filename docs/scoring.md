# Scoring evidence-first

Os seis scores variam de 0 a 100: exposição digital, WAAP, API Security, Guardicore, confiança e oportunidade. WAAP/API/Guardicore medem fit comercial, nunca vulnerabilidade.

O cálculo `evidence-v1` pondera correspondências apenas em claims/excerpts, reduz inferências, usa confiança/frescor e soma sinais técnicos determinísticos. Confidence considera qualidade média, frescor, proporção de fatos e fontes independentes, com penalidade por inferências.

Labels: 90–100 Excellent, 75–89 High, 60–74 Moderate, 40–59 Low e 0–39 Insufficient.

Evidence gate:

```text
Opportunity >= 65
Confidence >= 70
Evidence Count >= 3
ao menos um FACT verificado relevante para a solução
```

Quem não passa recebe `NEEDS_RESEARCH`; metas de volume não alteram scores.

## Fit por produto Akamai (`product-fit-v1`)

`src/lib/product-fit.ts` classifica cada produto como `CONFIRMED`, `PENDING_QUALIFICATION` ou `INSUFFICIENT`. Não substitui nem reduz o evidence gate e o ICP acima; é uma camada adicional exibida no resultado da pesquisa curada (`npm run research:score`).

| Produto             | Confirmado quando                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| WAAP                | ao menos um FACT verificado de aplicação web relevante (e-commerce, portal, login, checkout, internet banking)       |
| API Security        | ao menos um FACT verificado de APIs relevantes (APIs públicas, Open Finance, portal de desenvolvedores, API gateway) |
| Guardicore          | >= 50 servidores comprovados (servidores físicos/virtuais, VMs, servers)                                             |
| Workforce Protector | > 1500 empregados **e** >= 1000 usuários corporativos comprovados                                                    |

Regras:

- Só `FACT` verificado com URL decide; inferências e fontes não verificadas ficam pendentes.
- Métricas e superfícies são lidas só da alegação verificada (`claim`); o restante do excerpt serve apenas para rejeitar (CVE, clientes, grupo, negação).
- Tags amplas (`relevantSolutions`, tipo da evidência) indicam potencial, nunca confirmam WAAP/API sozinhas. Fontes verificadas que afirmam e negam a mesma superfície ficam pendentes.
- Métricas negadas ("não tem 2.000 funcionários") não contam. Limites abertos são exportados com `max: null`.
- Dado ausente nunca é zero: vira `PENDING_QUALIFICATION`.
- Servidores não são inferidos de endpoints nem de empregados; "servidores públicos" contam como empregados. "Servidores" sem qualificador é ambíguo e não conta.
- Usuários não são inferidos de empregados; usuários de aplicativo/clientes, "seats" e "contas de usuários" genéricos não contam.
- "mais de N" vale N+1; "pelo menos N" vale N; "até/no máximo/menos de N" só serve para reprovar; "cerca de/aproximadamente" nunca decide.
- Fontes verificadas conflitantes (uma passa, outra reprova) ficam pendentes.
- Trechos com CVE, vulnerabilidade ou contexto global ("no mundo", "expostos na internet") não são métrica da empresa.
- Número ou superfície atribuído a um nome próprio que não bate com a empresa pesquisada (nome, nome fantasia, sigla ou domínio; `src/lib/evidence-subject.ts`) não confirma nem reprova. Um número baixo com outro nome ainda impede confirmar, porque pode ser marca própria. Não vale para trechos do site oficial da empresa nem quando ela só tem palavras genéricas no nome.
- ICP abaixo de 50 (ou não calculado) impede `CONFIRMED`.
- Cada métrica guarda URL, data (publicação ou coleta), trecho e alegação.
