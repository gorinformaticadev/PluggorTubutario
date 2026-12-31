# PlugorAi / TributAi — relatório de continuidade

Atualizado em 31/12/2026. **Documento de transferência entre dispositivos e conversas.** Leia este arquivo e confira o estado atual da PR antes de fazer novas alterações.

## Identificação

- Repositório: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario
- PR de entrega: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario/pull/3
- Branch: `feat/plugorai-multiagent-foundation`; base `main`.
- Plataforma genérica: **PlugorAi**. Primeiro agente especializado: **TributAi**.
- Último commit de código antes deste documento: `e9dd43e5d8c4113531c3f00f07bfcc7c75145087`. Consulte HEAD da PR para identificar commits posteriores.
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
- `backend/prisma/migrations/20261231000000_plugorai_normalized_core/`: SQL SQLite; verificar migração PostgreSQL e schemas.
- `backend/scripts/sync-plugorai-prisma.mjs` e `backfill-plugorai.mjs`: scripts de preparação/simulação, ainda não aplicados ou validados.
- Testes em `backend/tests/plugorai-*.test.mjs` adicionados, **não executados nesta sequência de entregas**.

## Pendente (não afirmar concluído)

1. Sincronizar os modelos Prisma de SQLite e PostgreSQL com as migrações e gerar clientes; verificar tipos, índices, FKs e diferenças de boolean/datetime SQL.
2. Aplicar migrações em bases descartáveis, simular backfill, verificar dados e revogações, só então ativar modo `normalized`.
3. Revisar integração integral dos controladores, isolamento e grants, inclusive fluxo externo e usuário.
4. Interface visual de administração de agentes, usuários, ferramentas, bases e aplicações.
5. Integração do chat principal, memória contextual segregada por agente/usuário/organização e ciclo de planejamento.
6. Ferramentas concretas, pesquisa web segura, seleção autônoma com autorização e limites.
7. Rate limiting distribuído, cotas de consumo e observabilidade robusta.
8. Verificação semântica das evidências e avaliação de respostas.
9. Build, testes unitários/integrados, testes PostgreSQL/SQLite, segurança, homologação e revisão final da PR.

## Procedimento de retomada em outro computador ou conversa

1. Na primeira resposta, **entregar ao usuário um relatório**: objetivo, estado confirmado da PR, último commit, o que já foi implementado, pendências e próximo passo. Não afirmar que a IA lembra automaticamente de outra conversa.
2. Ler este arquivo no HEAD da branch e consultar a PR #3, seus commits, diff e checks. Se houver divergência, o código e a PR mais recentes prevalecem; atualizar este relatório.
3. Trabalhar exclusivamente na branch `feat/plugorai-multiagent-foundation`; preservar `main`. Antes de editar, ler os arquivos relevantes. Não duplicar componentes existentes.
4. Próximo trabalho recomendado: conferir schemas Prisma, scripts e migrações; corrigir incompatibilidades e integrar a persistência definitiva, em vez de seguir criando apenas adaptadores.
5. Fazer commits rastreáveis na mesma branch/PR. Relatar SHA real, alterações, testes efetivamente realizados ou não e pendências. Não declarar funcionalidade pronta sem build/testes.
6. Após completar implementação, preparar roteiro para o agente local executar testes finais e devolver resultados; corrigir falhas antes de pedir merge.

## Texto sugerido para iniciar nova conversa

> Retome o projeto PlugorAi / TributAi na PR #3 do repositório gorinformaticadev/PluggorTubutario. Leia `docs/PLUGORAI-HANDOFF.md` na branch `feat/plugorai-multiagent-foundation` e consulte o HEAD atual da PR. Na sua primeira resposta, entregue o relatório completo de situação, pendências e próxima etapa. Depois continue as implementações na mesma PR, sem merge/deploy, e ao fim de cada etapa compare o que foi feito, o que falta e o próximo passo. Não presuma testes executados.

## Atenção

Este arquivo é um checkpoint, não certificação de prontidão. Não incluir tokens, `.env`, dados de clientes ou segredos no relatório. Atualizar a data, commit e pendências a cada marco relevante.
