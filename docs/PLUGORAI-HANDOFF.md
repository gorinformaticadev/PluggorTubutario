# PlugorAi / TributAi — relatório de continuidade

Atualizado em 31/12/2026. **Documento de transferência entre dispositivos e conversas.** Leia este arquivo e confira o estado atual da PR antes de fazer novas alterações.

## Identificação

- Repositório: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario
- PR de entrega: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario/pull/3
- Branch: `feat/plugorai-multiagent-foundation`; base `main`.
- Plataforma genérica: **PlugorAi**. Primeiro agente especializado: **TributAi**.
- HEAD observado no início desta retomada: `a7053f69faf156afcfd32d80c49ddf7fc3fc5c32`; consulte o HEAD real da PR para commits posteriores.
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
- `backend/scripts/backfill-plugorai.mjs` continua dry-run por padrão; testes automatizados aplicaram-no apenas em SQLite descartável e verificaram repetição segura e preservação dos `Setting`. O script não foi executado em banco de aplicação; modo `normalized` permanece opt-in e não foi ativado.
- Nesta continuação, foi adicionada a tela `/agentes` com chat, concessões de usuários/aplicações, ACL de documentos e emissão/revogação de credenciais.
- O chat PlugorAi agora armazena histórico por usuário/aplicação + organização + agente, admite pesquisa web/ferramentas somente com opt-in por pergunta, e passa respostas citadas por verificação semântica fail-closed. Memórias pessoais/organizacionais gerais e memórias específicas do agente são mascaradas e injetadas apenas como contexto não factual, nunca como evidência. Memórias de agente têm CRUD por escopo, limite e exclusão do proprietário.
- Há cotas distribuídas por aplicação em janelas de minuto/dia, persistidas em `PlugorUsageCounter`; os limites configuráveis são `PLUGORAI_RATE_LIMIT_PER_MINUTE` e `PLUGORAI_DAILY_REQUEST_LIMIT`.
- Foram adicionadas migrações SQLite/PostgreSQL para contadores, conversas e memórias isoladas por agente. Verificação local do deploy de todas as migrações SQLite em banco descartável e testes automatizados do backfill ocorreram nesta retomada. PostgreSQL para as novas migrações depende dos checks da PR.
- Validação local incluindo memórias por agente: build backend e frontend passaram; `npm test` reportou 246 aprovados, 0 falhas e 45 testes de PostgreSQL/HTTP ignorados por dependerem do ambiente PostgreSQL configurado. Os dois schemas Prisma validaram e os clientes foram gerados.
- A CI do commit anterior encontrou contenção intermitente no teste de gravações simultâneas do SQLite. A coordenação por escopo/banco foi adicionada sem remover a transação/contadores no banco; o teste focado passou cinco execuções consecutivas e a suíte local voltou a passar.
- `prisma migrate deploy` aplicou todas as 19 migrações em SQLite descartável; a verificação confirmou oito tabelas PlugorAi, dois índices de quota, três FKs de conversa e quatro FKs de memória. O arquivo descartável foi removido.
- Estado remoto antes de acrescentar memória por agente: PR #3 aberta e Draft, sem merge; HEAD `48941ab86c659ad8b33a240cbe107c20cd19dbf6`, com checks de frontend, backend/SQLite e PostgreSQL 17 aprovados. Consulte o HEAD e os checks novamente após enviar as mudanças atuais.

## Pendente (não afirmar concluído)

1. Verificar todos os checks da PR no HEAD atual, em especial PostgreSQL 17 e o teste SQLite de concorrência corrigido.
2. Executar backfill em uma base descartável migrada e verificar mapeamentos de documentos/escopos, contagens, hashes, grants desativados e dados rejeitados; os testes automatizados usam SQLite isolado.
3. Revisar segurança e integração end-to-end em ambas as bases, incluindo o novo painel e fluxos de chat externo/interno.
4. Expandir a UI administrativa para membros por nome, políticas/cotas ajustáveis e administração completa de ferramentas; os limites atuais são variáveis de ambiente e o executor continua somente leitura.
5. Avaliar a relevância de recuperação e experiência de gestão das memórias: CRUD isolado por usuário/organização/agente está implementado; memórias gerais elegíveis ainda são contexto compartilhado entre agentes, sempre mascaradas e nunca consideradas evidência.
6. Avaliar semanticamente o verificador contra conjunto de casos tributários rotulados; a validação atual exige uma segunda chamada LLM e falha fechada, mas não certifica correção jurídica.
7. Homologação local real com provedores/modelos configurados, revisão final e decisão de rollout. Nenhum deploy ou ativação de `normalized` está autorizado.

## Procedimento de retomada em outro computador ou conversa

1. Na primeira resposta, **entregar ao usuário um relatório**: objetivo, estado confirmado da PR, último commit, o que já foi implementado, pendências e próximo passo. Não afirmar que a IA lembra automaticamente de outra conversa.
2. Ler este arquivo no HEAD da branch e consultar a PR #3, seus commits, diff e checks. Se houver divergência, o código e a PR mais recentes prevalecem; atualizar este relatório.
3. Trabalhar exclusivamente na branch `feat/plugorai-multiagent-foundation`; preservar `main`. Antes de editar, ler os arquivos relevantes. Não duplicar componentes existentes.
4. Próximo trabalho recomendado: acompanhar os checks no HEAD enviado e conferir o backfill numa base descartável migrada, sem ativar `normalized`.
5. Fazer commits rastreáveis na mesma branch/PR. Relatar SHA real, alterações, testes efetivamente realizados ou não e pendências. Não declarar funcionalidade pronta sem build/testes.
6. Após completar implementação, preparar roteiro para o agente local executar testes finais e devolver resultados; corrigir falhas antes de pedir merge.

## Texto sugerido para iniciar nova conversa

> Retome o projeto PlugorAi / TributAi na PR #3 do repositório gorinformaticadev/PluggorTubutario. Leia `docs/PLUGORAI-HANDOFF.md` na branch `feat/plugorai-multiagent-foundation` e consulte o HEAD atual da PR. Na sua primeira resposta, entregue o relatório completo de situação, pendências e próxima etapa. Depois continue as implementações na mesma PR, sem merge/deploy, e ao fim de cada etapa compare o que foi feito, o que falta e o próximo passo. Não presuma testes executados.

## Atenção

Este arquivo é um checkpoint, não certificação de prontidão. Não incluir tokens, `.env`, dados de clientes ou segredos no relatório. Atualizar a data, commit e pendências a cada marco relevante.
