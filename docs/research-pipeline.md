# Pipeline de pesquisa

`DiscoveryEngine` transforma resultados reais em candidatos sem inferência comercial. `NormalizationEngine` normaliza domínio, URL, nome, cidade/estado e deduplica. `EnrichmentEngine` executa detecção determinística. `EvidenceEngine` só aceita claims vinculadas a URLs retornadas pela busca. `CompanyResearchEngine` calcula scores e aplica o evidence gate.

As buscas são limitadas a 8 por execução e processadas em lotes de quatro. Resultados são intercalados, limitados por domínio, sanitizados, armazenados em cache por 24 horas e tratados como dados não confiáveis. Sem resultados reais ou análise estruturada válida, a execução conclui com zero empresas.

## Buscas que mudam a cada rodada

- Sem critério, as buscas alternam entre todas as verticais ativas da taxonomia (`verticalTaxonomy`), busca a busca. Cada rodada continua de onde a anterior parou e, a cada volta, muda o ângulo da busca, a subvertical e a região. A posição no ciclo é o número de rodadas anteriores de pesquisa de empresas sem critério.
- Com critério, o critério vem sempre primeiro e os modelos de busca giram da mesma forma, com a região mudando a cada volta completa. A posição no ciclo é o número de rodadas anteriores com o mesmo critério.
- O cache de 24 horas é ignorado quando a última rodada igual (mesmo critério, ou sem critério) terminou sem nenhuma empresa nova, ou quando `forceRefresh` é pedido.
- Empresas já cadastradas que aparecem nas fontes (pelo site, pelo LinkedIn ou por diretório) ou que a análise sugere entram em `duplicateCount` ("repetidos"), uma vez cada. Portais de notícias e de vagas não contam.

## Atualizar empresa

- A atualização refaz as buscas da empresa, recalcula nota e ICP e grava na ficha as citações novas, na mesma transação. Assim, empresas já cadastradas também recebem os dados do fit por produto (servidores, empregados, usuários).
- Só entra citação que existe literalmente na fonte e está no site da empresa ou contém o nome dela (`src/lib/refresh-evidence.ts`). Resumo escrito pela IA e hipótese não são gravados.
- Repetir a atualização não duplica evidência. As antigas continuam na ficha: números divergentes deixam o produto pendente.
- Nota e ICP saem de todas as evidências da ficha, não só das citadas na rodada. Critério de qualificação já auditado continua valendo enquanto estiver na janela temporal.
- Outro recorte do mesmo trecho não vira evidência nova, a não ser que traga número novo. Em domínio compartilhado (`gov.br`, `sp.gov.br`), o trecho precisa conter o nome do órgão.
- Se a IA não devolve citação comprovada da empresa, nota, ICP e qualificação anteriores são preservados e o motivo aparece nos erros da execução.

O workflow mantém retry limitado para falhas transitórias. Erros secundários ficam no `ResearchRun`, que também registra provider, modelo, duração, contagens, tokens e custo quando fornecidos pelo adaptador.
