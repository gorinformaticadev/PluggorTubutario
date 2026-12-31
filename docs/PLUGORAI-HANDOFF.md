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

## Implementado

- Núcleo de agente TributAi, autorização por usuário/aplicação + organização + agente + ação, ACL documental, credenciais hashadas e modo normalizado opt-in com repositórios compatíveis com `Setting`.
- Tela `/agentes` para chat e administração de agentes, grants, membros, documentos, aplicações e credenciais.
- RAG com abstenção, evidências, validação estrutural e verificação semântica fail-closed; pesquisa web e ferramenta read-only `knowledge_search` só com opt-in e permissões explícitas.
- Histórico de conversa e memórias específicos por agente e escopo; memórias gerais elegíveis também podem servir de contexto. Todo contexto é mascarado e não é usado como evidência.
- Cotas persistentes por aplicação em janelas de minuto/dia, backfill aditivo e migrações SQLite/PostgreSQL para oito tabelas PlugorAi.
- Validação local atual: build backend/frontend passaram; `npm test` reportou 246 aprovados, 0 falhas e 45 testes de PostgreSQL/HTTP ignorados por dependerem do ambiente configurado. Ambos os schemas Prisma validaram e os clientes foram gerados.
- Todas as 19 migrações SQLite foram aplicadas em banco descartável; foram confirmadas oito tabelas PlugorAi, índices e FKs de conversa/memória. O arquivo foi removido.
- Backfill exercitado em outra base descartável com fixtures sintéticas: dry-run, apply e repetição passaram com zero rejeições. Grant revogado, ACL desabilitada, credencial, `Setting` preservado e idempotência foram verificados. Nenhum banco de aplicação foi alterado.
- CI no HEAD anterior passou para frontend, backend/SQLite e PostgreSQL 17; os novos modelos/migrações de memória precisam de CI no próximo HEAD.

## Pendente (não afirmar concluído)

1. Verificar os checks da PR no HEAD atual, incluindo a migração PostgreSQL mais recente.
2. Fazer revisão humana de segurança e homologação end-to-end com provedores/modelos configurados.
3. Os limites de requisição são configurados por ambiente e se aplicam por aplicação; não há ajuste individual de cota na UI. O executor segue somente leitura.
4. Avaliar relevância de memória com usuários; memórias gerais elegíveis continuam compartilháveis entre agentes, ainda que mascaradas e excluídas como evidência.
5. Avaliar o verificador semântico contra casos tributários rotulados; o gate falha fechado mas não certifica correção jurídica.
6. Nenhum deploy ou ativação de `normalized` está autorizado sem revisão e aprovação explícitas.

## Procedimento de retomada em outro computador ou conversa

1. Na primeira resposta, **entregar ao usuário um relatório**: objetivo, estado confirmado da PR, último commit, o que já foi implementado, pendências e próximo passo. Não afirmar que a IA lembra automaticamente de outra conversa.
2. Ler este arquivo no HEAD da branch e consultar a PR #3, seus commits, diff e checks. Se houver divergência, o código e a PR mais recentes prevalecem; atualizar este relatório.
3. Trabalhar exclusivamente na branch `feat/plugorai-multiagent-foundation`; preservar `main`. Antes de editar, ler os arquivos relevantes. Não duplicar componentes existentes.
4. Próximo trabalho recomendado: acompanhar os checks no HEAD enviado, revisar a implementação e permanecer sem merge/deploy.
5. Fazer commits rastreáveis na mesma branch/PR. Relatar SHA real, alterações, testes efetivamente realizados ou não e pendências. Não declarar funcionalidade pronta sem build/testes.
6. Após completar implementação, preparar roteiro para o agente local executar testes finais e devolver resultados; corrigir falhas antes de pedir merge.

## Texto sugerido para iniciar nova conversa

> Retome o projeto PlugorAi / TributAi na PR #3 do repositório gorinformaticadev/PluggorTubutario. Leia `docs/PLUGORAI-HANDOFF.md` na branch `feat/plugorai-multiagent-foundation` e consulte o HEAD atual da PR. Na sua primeira resposta, entregue o relatório completo de situação, pendências e próxima etapa. Depois continue as implementações na mesma PR, sem merge/deploy, e ao fim de cada etapa compare o que foi feito, o que falta e o próximo passo. Não presuma testes executados.

## Atenção

Este arquivo é um checkpoint, não certificação de prontidão. Não incluir tokens, `.env`, dados de clientes ou segredos no relatório. Atualizar a data, commit e pendências a cada marco relevante.
