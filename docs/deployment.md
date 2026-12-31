# Deploy

1. Configure Neon e Vercel Blob no projeto Vercel.
2. Configure autenticação (`AUTH_SECRET` também em Preview: com banco e sem ela, o login é recusado) e `GEMINI_API_KEY`. `GROQ_API_KEY` é opcional e serve de reserva quando o Gemini falha; use uma conta Groq sem cartão para que o limite gratuito nunca vire cobrança. A busca é gratuita por padrão; `EXA_API_KEY` é opcional.
3. Execute `npm run db:migrate` antes de promover a versão 2.0; a migration `0003` é incremental e não remove dados.
4. Execute `npm run db:seed` para garantir a taxonomia existente e settings.
5. Valide login, pesquisa, fila, exportações e backup em Preview.
6. Confirme `CRON_SECRET` e os crons de `vercel.json` (agenda em `docs/atlas-operations.md`).

Ative `RESEARCH_DEBUG=true` somente durante diagnóstico. Logs não incluem chaves, cookies ou cabeçalhos sensíveis. Em rollout, monitore `NEEDS_RESEARCH`, custo, duração e falhas por estágio antes de ajustar pesos.
7. Limites dos planos gratuitos e elegibilidade para uso profissional: `docs/cloud-hosting-evaluation.md`.
