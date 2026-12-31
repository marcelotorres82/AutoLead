# Modelo de evidência

Cada evidência possui tipo semântico, `FACT | INFERENCE | UNKNOWN`, claim, URL, publisher, datas, excerpt, confiança, qualidade da fonte, frescor, flag de verificação e soluções relevantes.

Fontes oficiais, governamentais, documentação e app stores recebem maior qualidade. Imprensa reconhecida fica abaixo de fontes primárias; diretórios e agregadores não justificam sozinhos uma oportunidade. Sem data, o frescor é conservador; acima de dois anos recebe peso baixo.

Ausência de detecção é `UNKNOWN`, não evidência negativa. Por exemplo, não detectar WAF jamais produz “a empresa não possui WAF”. Claims importantes na interface e no insight SDR mantêm link para a fonte.

## Citação literal e critério

A IA devolve, em cada evidência, `quote` (frase copiada da fonte), `criterion` (`headcount`, `technology`, `growth` ou `roadmap`) e `headcount`. A citação só é aceita quando existe literalmente numa fonte coletada e está no site da empresa ou contém o nome dela. Isso não garante que o número seja dela ("A Beta, rival da Acme, tem 900 servidores"): essa checagem é do fit por produto. Citação recusada e sem resumo é descartada, assim como resumo copiado de fonte que não cita a empresa. A regra fica em `src/lib/evidence-quote.ts`.

O prompt pede uma evidência separada para cada dado do fit por produto (aplicação web, API em produção, servidores, empregados, usuários internos), mesmo quando o número é baixo. Os limites continuam só em `src/lib/product-fit.ts`.
