# TributAI — Relatório de Implementação Final (Etapa 05)

- **Data:** 2026-12-24
- **Branch:** `audit/tributai`
- **HEAD:** (atualizado após correções de segurança — verificar com `git rev-parse HEAD`)
- **`main` de referência:** `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)
- **Escopo implementado nesta etapa:** núcleo de memória, isolamento, auditoria, exclusão, LLM, governança, frontend de memória, testes de fumaça.

## 1. Arquitetura implementada

- Backend NestJS (módulos: Prisma, Auth, Organizations, Memory, Audit, Deletion, LLM, Governance) com PrismaService global.
- Banco SQLite via Prisma 6.19.3, com migrações `20261224181333_memory_core` e `20261224181349_memory_integrity_triggers`.
- Frontend Next.js 14 com página `/memoria`.

## 2. Módulos implementados

- `organizations`: Organization, Membership, validação de escopo e papéis.
- `memory`: UserMemory (USER_PRIVATE), OrganizationMemory (ORGANIZATION), MemoryVersion, MemorySource, MemoryEmbedding.
- `audit`: AuditEvent + AuditActorLink (append-only via triggers).
- `deletion`: DeletionRequest + DeletionTombstone.
- `llm`: abstração Ollama (timeout, retry, semáforo, embed).
- `governance`: SharedKnowledge, KnowledgeVersion, KnowledgeSource, fluxo draft→review→approve→publish→reject.

## 3. Schema (Prisma)

Novos modelos: Organization, Membership, UserMemory, OrganizationMemory, MemoryVersion, MemorySource, MemoryEmbedding, SharedKnowledge, KnowledgeVersion, KnowledgeSource, AuditEvent, AuditActorLink, DeletionRequest, DeletionTombstone. Document/Conversation ganharam `orgId` opcional. User ganhou memberships/userMemories/deletionRequests.

Nomenclatura vigente aplicada: `orgId`, `organizationMemoryId`, `memoryId`, `ownerUserId`, `originOrgId`, `createdByUserId` (em OrganizationMemory). AuditEvent não carrega `actorUserId`.

## 4. Integridade (triggers SQLite)

- `memory_version_exactly_one_insert/update`: exatamente um de `userMemoryId`/`organizationMemoryId`.
- `memory_version_memoryid_insert/update`: `memoryId = COALESCE(userMemoryId, organizationMemoryId)`.
- `memory_source_exactly_one_insert/update`: idem para MemorySource.
- `audit_event_no_update` / `audit_event_no_delete`: AuditEvent append-only.

Validado via SQL bruto (trigger levanta erro "AuditEvent is append-only").

## 5. Funcionalidades disponíveis

- Memória pessoal: CRUD + versionamento + auditoria.
- Memória organizacional: CRUD com validação de membership + versionamento.
- Auditoria: listagem de eventos com ator.
- Exclusão: solicitação + tombstone.
- LLM: geração com timeout/retry/semáforo, disponibilidade, embeddings opcionais.
- Governança: draft, submit, approve, publish, reject, list, delete.
- Frontend: `/memoria` (listar/criar/excluir memórias pessoais), nav atualizada.

## 6. Funcionalidades desativadas por pendência jurídica

- Aprendizado entre organizações: desativado por padrão.
- Publicação automática de conhecimento: requer aprovação humana (fluxo implementado, mas ativação em produção depende de decisão jurídica).
- Bases legais J-01 a J-11: não escolhidas; nenhuma conformidade LGPD declarada.

## 7. Testes executados

- `npm run build` (backend): OK (com `NODE_OPTIONS=--max-old-space-size=4096`).
- `npm run build` (frontend): OK (13 rotas).
- `npm test` (backend): 12/12 pass (smoke + integridade de triggers + HTTP de integração).
- `prisma migrate deploy`: OK em banco novo e banco com dados anteriores (9 migrações).
- `prisma generate`: OK.

## 7.1 Correções de segurança aplicadas

- Identidade exclusivamente de `req.user.id`; controllers não aceitam `userId` do body.
- Autorização efetiva em organizações, memória, governança, auditoria, exclusão.
- Governança: aprovação/publicação/rejeição por ator autorizado, revisão independente (autor não aprova), versionamento incremental por transição, transações.
- Auditoria: criação atômica de AuditEvent + AuditActorLink; consultas isoladas por org/permissão.
- Exclusão: processamento imediato (memórias, versões, embeddings, fontes, conversas, documentos); tombstones; HMAC com chave externa (`DELETION_HMAC_KEY`) e versionamento de chave; não marca concluída sem processamento.
- Integridade: trigger adicional `MemorySource.memoryId = COALESCE(...)`; transações em criação/atualização.
- RAG: isolamento por org (global + orgs do usuário); busca filtra antes de pontuar; `orgId` propagado a partir da sessão.
- Ollama/LLM: timeout e limpeza de timers em generate/embed; limites em embeddings; fila/concorrência; logs sem conteúdo sensível.

## 8. Riscos remanescentes

- Reprocessamento de exclusão falha não é automatizado (identificador não armazenado por desenho de privacidade); nova solicitação necessária.
- Isolamento de documentos por usuário depende de membership; documentos globais visíveis a todos os autenticados.
- Backups e prevenção de reintrodução de dados excluídos: tombstones registrados; restauração de backup pode reintroduzir dados (mitigação operacional/documental).
- Testes de integração de autorização via HTTP não automatizados.
- Benchmarks de Ollama/RAG não executados.
- Privacy Guard não revalidado nesta etapa.
- Operação/monitoramento avançado pendente.

## 8. Riscos remanescentes

- Isolamento multi-tenant em RAG ainda não filtra por orgId (Document.orgId existe mas controladores não propagam). Pendente.
- Testes de integração automatizados limitados (apenas smoke). Cobertura ampla pendente.
- Benchmarks de Ollama/RAG não executados nesta etapa.
- Privacy Guard existente (módulo `privacy`) não revalidado nesta etapa.
- Operação/monitoramento avançado pendente.

## 9. Instruções de execução

- Dev: `bash scripts/dev.sh` (cria `.dev/tributai.db`, aplica migrações, seed admin `5500000000000` / `DevLocal123!`).
- Backend: `cd backend && npm run build && npm start` (com `DATABASE_URL`).
- Frontend: `cd frontend && npm run build && npm start`.
- Testes: `cd backend && npm test`.

## 10. Variáveis de ambiente

- `DATABASE_URL`, `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_EMBED_MODEL`, `LLM_MAX_CONCURRENCY`, `LLM_TIMEOUT_MS`, `HOST`, `PORT`, `LINK_MAX_PAGES`, `LINK_MAX_CHARS`, `LINK_PAGE_CHARS`.

## 11. Commits realizados (Etapa 05)

- `feat(tributai): nucleo de memoria, isolamento, auditoria e LLM (etapa 05)`
- `test(tributai): smoke test do backend compilado`

## 12. HEAD remoto e comparação com main

- Branch: `audit/tributai`
- HEAD remoto: `ce0c048...` (verificar com `git rev-parse origin/audit/tributai`)
- `main`: `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)

## 13. Confirmação

- `main` não foi alterada.
- Nenhuma operação destrutiva de Git.
- Push normal realizado.