# PlugorAi / TributAi — relatório de continuidade

Atualizado em 31/12/2026. **Documento de transferência entre dispositivos e conversas.** Leia este arquivo e confira o estado atual da PR antes de fazer novas alterações.

## Identificação

- Repositório: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario
- PR de entrega: https://<scrubbed-url-domain>/gorinformaticadev/PluggorTubutario/pull/3
- Branch: `feat/plugorai-multiagent-foundation`; base `main`.
- Plataforma genérica: **PlugorAi**. Primeiro agente especializado: **TributAi**.
- HEAD confirmado antes das alterações locais desta etapa: `2f93d7d42924e1b344b0c0d5e7e43a45d8545ac3`.
- Estado confirmado nesse HEAD: PR Draft e aberta, sem merge. As alterações desta etapa estão locais e ainda precisam ser publicadas na PR; não houve deploy.

## Objetivo e decisões do usuário

Construir um núcleo reutilizável de agentes inteligentes independente de tributação, com RAG e evidências, pesquisa web, memória, ferramentas, permissões por usuário/organização/aplicação, API externa segura e administração. Agentes especializados (TributAi, jurídico, vendas, atendimento) são configurações e habilidades do núcleo. O usuário autorizou implementação autônoma na PR, sem solicitar autorização a cada etapa, exceto para ações destrutivas ou fora do escopo. O usuário pediu testes/homologação pelo agente local ao final e que cada resposta informe o que foi feito, o que falta e a próxima etapa. Não fazer merge nem deploy sem a etapa de validação. Não considerar legado obrigatório, mas não apagar dados sem plano e confirmação do impacto.

## Implementado

- Núcleo de agente TributAi, autorização por usuário/aplicação + organização + agente + ação, ACL documental, credenciais hashadas e modo normalizado opt-in com repositórios compatíveis com `Setting`.
- Tela `/agentes` para chat e administração de agentes, grants, membros, documentos, aplicações e credenciais.
- RAG com abstenção, evidências, validação estrutural e verificação semântica fail-closed; pesquisa web e ferramenta read-only `knowledge_search` só com opt-in e permissões explícitas.
- Histórico de conversa e memórias específicos por agente e escopo; memórias gerais elegíveis também podem servir de contexto. Todo contexto é mascarado e não é usado como evidência.
- Cotas persistentes por aplicação em janelas de minuto/dia, com políticas próprias por aplicação configuráveis e removíveis pela UI; aplicações sem política usam os limites globais do ambiente. Migrações SQLite/PostgreSQL para nove tabelas PlugorAi.
- Validação desta etapa: build backend/frontend passaram; `npm test` reportou 248 aprovados, 0 falhas e 45 testes ignorados por dependerem de PostgreSQL/HTTP configurados. O schema PostgreSQL validou.
- As 20 migrações SQLite foram aplicadas com `prisma migrate deploy` em banco descartável; a tabela de cotas e suas seis colunas foram verificadas. O teste em memória também verifica unicidade e FK da cota, além das FKs de conversa/memória.
- Backfill exercitado em outra base descartável com fixtures sintéticas: dry-run, apply e repetição passaram com zero rejeições. Grant revogado, ACL desabilitada, credencial, `Setting` preservado e idempotência foram verificados. Nenhum banco de aplicação foi alterado.
- No HEAD anterior às alterações locais, PR #3 estava aberta e Draft, sem merge; os checks de frontend, backend/SQLite e PostgreSQL 17 passaram nesse commit. Os checks precisam ser repetidos depois de publicar as alterações desta etapa.

## Pendente (não afirmar concluído)

1. Fazer revisão humana de segurança e homologação end-to-end com provedores/modelos configurados.
2. Avaliar relevância de memória com usuários; memórias gerais elegíveis continuam compartilháveis entre agentes, ainda que mascaradas e excluídas como evidência.
3. Avaliar o verificador semântico contra casos tributários rotulados; o gate falha fechado mas não certifica correção jurídica.
4. Nenhum deploy ou ativação de `normalized` está autorizado sem revisão e aprovação explícitas.

## Procedimento de retomada em outro computador ou conversa

1. Na primeira resposta, **entregar ao usuário um relatório**: objetivo, estado confirmado da PR, último commit, o que já foi implementado, pendências e próximo passo. Não afirmar que a IA lembra automaticamente de outra conversa.
2. Ler este arquivo no HEAD da branch e consultar a PR #3, seus commits, diff e checks. Se houver divergência, o código e a PR mais recentes prevalecem; atualizar este relatório.
3. Trabalhar exclusivamente na branch `feat/plugorai-multiagent-foundation`; preservar `main`. Antes de editar, ler os arquivos relevantes. Não duplicar componentes existentes.
4. Próximo trabalho recomendado: publicar esta etapa na PR e executar os checks remotos; depois, revisão humana de segurança/homologação, sem merge/deploy até aprovação explícita.
5. Fazer commits rastreáveis na mesma branch/PR. Relatar SHA real, alterações, testes efetivamente realizados ou não e pendências. Não declarar funcionalidade pronta sem build/testes.
6. Após completar implementação, preparar roteiro para o agente local executar testes finais e devolver resultados; corrigir falhas antes de pedir merge.

## Texto sugerido para iniciar nova conversa

> Retome o projeto PlugorAi / TributAi na PR #3 do repositório gorinformaticadev/PluggorTubutario. Leia `docs/PLUGORAI-HANDOFF.md` na branch `feat/plugorai-multiagent-foundation` e consulte o HEAD atual da PR. Na sua primeira resposta, entregue o relatório completo de situação, pendências e próxima etapa. Depois continue as implementações na mesma PR, sem merge/deploy, e ao fim de cada etapa compare o que foi feito, o que falta e o próximo passo. Não presuma testes executados.

## Atenção

Este arquivo é um checkpoint, não certificação de prontidão. Não incluir tokens, `.env`, dados de clientes ou segredos no relatório. Atualizar a data, commit e pendências a cada marco relevante.
