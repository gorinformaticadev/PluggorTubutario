# PlugorAi / TributAi — relatório de continuidade

Atualizado em 31/12/2026. **Documento de transferência entre dispositivos e conversas.** Leia este arquivo e confira o estado atual da PR antes de fazer novas alterações.

## Identificação

- Repositório: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario
- PR de entrega: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario/pull/3
- Branch: `feat/plugorai-multiagent-foundation`; base `main`.
- Plataforma genérica: **PlugorAi**. Primeiro agente especializado: **TributAi**.
- HEAD observado no início desta retomada: `a7053f69faf156afcfd32d80c49ddf7fc3fc5c32` (`docs(plugorai): add portable handoff report and continuation instructions`).
- Estado: desenvolvimento incompleto, PR Draft, sem merge ou deploy confirmado.

## Objetivo e decisões do usuário

Construir um núcleo reutilizável de agentes inteligentes independente de tributação, com RAG e evidências, pesquisa web, memória, ferramentas, permissões por usuário/organização/aplicação, API externa segura e administração. Agentes especializados (TributAi, jurídico, vendas, atendimento) são configurações e habilidades do núcleo. O usuário autorizou implementação autônoma na PR, sem solicitar autorização a cada etapa, exceto para ações destrutivas ou fora do escopo. O usuário pediu testes/homologação pelo agente local ao final e que cada resposta informe o que foi feito, o que falta e a próxima etapa. Não fazer merge nem deploy sem a etapa de validação. Não considerar legado obrigatório, mas não apagar dados sem plano e confirmação do impacto.

## Código implementado ou iniciado

- `backend/src/agents/agent-catalog.ts`: catálogo inicial e TributAi.
- `agent-access-policy.ts`, `agent-authorization-gate.ts`: autorização por principal, organização, agente e ação.
- `prisma-agent-repository.ts`: delegação para `normalized-agent-repository.ts` quando `PLUGORAI_STORAGE_MODE=normalized`; modo `setting` como padrão. Modo desconhecido agora gera erro.
- `agent-knowledge-access.ts`, `normalized-agent-knowledge-access.ts`, `agent-knowledge-storage.ts`: grants explícitos de documentos e filtragem de chunks por agente e organização; integrados ao chat interno, API externa e administração.
- `application-credentials.ts`, `prisma-application-credentials.ts`, `normalized-application-credentials.ts`, `application-credential-storage.ts`: credenciais hash, expiração e revogação; emissão, revogação e autenticação HTTP conectadas ao seletor.
- `plugorai.controller.ts`, `plugorai-app-admin.controller.ts`, `plugorai-external.controller.ts`, `agent-knowledge-admin.controller.ts`: endpoints iniciais de agentes, grants, documentos, credenciais e chat.
- `plugorai-engine.ts`: RAG com filtro de ACL, mascaramento e verificação estrutural de citações; **não equivale a verificação semântica de cada afirmação**.
- `agent-tool-gateway.ts`, `knowledge-search-tool.ts`, `agent-tool.controller.ts`: executor e pesquisa de conhecimento inicial; seleção autônoma ainda ausente.
- `agent-usage-audit.ts`: auditoria inicial; limite HTTP em memória, não distribuído.
- `backend/prisma/migrations/20261231000000_plugorai_normalized_core/` e variante PostgreSQL: migrações aditivas para as quatro tabelas normalizadas.
- Nesta retomada, os dois schemas Prisma foram sincronizados e validados, ambos os clientes foram gerados, o build passou e os 61 testes PlugorAi passaram.
- A migração SQLite foi executada apenas em banco em memória, confirmando quatro tabelas e três FKs. Não houve aplicação em banco persistente, teste PostgreSQL ou backfill.
- `backend/scripts/backfill-plugorai.mjs` continua dry-run por padrão e **não foi executado**; modo `normalized` permanece opt-in e não foi ativado.

## Pendente (não afirmar concluído)

1. Aplicar as migrações SQLite e PostgreSQL em bases descartáveis e validar estrutura, índices, FKs e tipos; SQLite foi verificado apenas em memória.
2. Executar dry-run do backfill e, em base descartável, validar contagens, dados, hashes e revogações antes de considerar ativar `normalized`.
3. Revisar integração integral dos controladores, isolamento e grants, inclusive fluxo externo e usuário.
4. Interface visual de administração de agentes, usuários, ferramentas, bases e aplicações.
5. Integração do chat principal, memória contextual segregada por agente/usuário/organização e ciclo de planejamento.
6. Ferramentas concretas, pesquisa web segura, seleção autônoma com autorização e limites.
7. Rate limiting distribuído, cotas de consumo e observabilidade robusta.
8. Verificação semântica das evidências e avaliação de respostas.
9. Testes PostgreSQL/SQLite persistentes, segurança, homologação e revisão final da PR. Build e testes PlugorAi locais passaram nesta retomada; isso não certifica prontidão para merge.

## Procedimento de retomada em outro computador ou conversa

1. Na primeira resposta, **entregar ao usuário um relatório**: objetivo, estado confirmado da PR, último commit, o que já foi implementado, pendências e próximo passo. Não afirmar que a IA lembra automaticamente de outra conversa.
2. Ler este arquivo no HEAD da branch e consultar a PR #3, seus commits, diff e checks. Se houver divergência, o código e a PR mais recentes prevalecem; atualizar este relatório.
3. Trabalhar exclusivamente na branch `feat/plugorai-multiagent-foundation`; preservar `main`. Antes de editar, ler os arquivos relevantes. Não duplicar componentes existentes.
4. Próximo trabalho recomendado: validar ambas as migrações em bancos descartáveis, executar e conferir o dry-run do backfill e então corrigir eventuais incompatibilidades da persistência normalizada.
5. Fazer commits rastreáveis na mesma branch/PR. Relatar SHA real, alterações, testes efetivamente realizados ou não e pendências. Não declarar funcionalidade pronta sem build/testes.
6. Após completar implementação, preparar roteiro para o agente local executar testes finais e devolver resultados; corrigir falhas antes de pedir merge.

## Texto sugerido para iniciar nova conversa

> Retome o projeto PlugorAi / TributAi na PR #3 do repositório gorinformaticadev/PluggorTubutario. Leia `docs/PLUGORAI-HANDOFF.md` na branch `feat/plugorai-multiagent-foundation` e consulte o HEAD atual da PR. Na sua primeira resposta, entregue o relatório completo de situação, pendências e próxima etapa. Depois continue as implementações na mesma PR, sem merge/deploy, e ao fim de cada etapa compare o que foi feito, o que falta e o próximo passo. Não presuma testes executados.

## Atenção

Este arquivo é um checkpoint, não certificação de prontidão. Não incluir tokens, `.env`, dados de clientes ou segredos no relatório. Atualizar a data, commit e pendências a cada marco relevante.
