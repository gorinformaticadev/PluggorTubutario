# TributAI — Relatório de Implementação Final (Etapa 05.4)

- **Data:** 2026-12-24
- **Branch:** `audit/tributai`
- **HEAD:** `2877d0b` (base) + correções Etapa 05.4 (verificar com `git rev-parse HEAD`)
- **`main` de referência:** `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)
- **Escopo:** fechamento de segurança, isolamento RAG, exclusão com retry, criptografia/HMAC independentes, semáforo LLM, governança atômica, testes HTTP reais.

## 1. Arquitetura

- Backend NestJS + Prisma + SQLite; frontend Next.js.
- Módulos: Auth, Organizations, Memory, Audit, Deletion, LLM, RAG, Governance, Documents.

## 2. Segurança e autorização

- Identidade exclusivamente de `req.user.id`; controllers não aceitam `userId` do body.
- Autorização efetiva por operação; `assertMembership` não ignorado.
- Exclusão: `authorizeSubject` valida proprietário para `user_memory`; ADMIN de organização não autoriza memória pessoal de terceiros; `orgId` do cliente não altera regra; coerência de `originOrgId` validada.
- Governança: transições atômicas com `updateMany` condicionado a status/versão; revisão independente; membership revalidada.

## 3. RAG — isolamento

- `chat.controller.ts`: `orgIds` calculado apenas a partir da organização selecionada/vinculada; sem org selecionada, somente documentos globais (sem memberships).
- `RagService.search`: filtro por `orgId` único ou `orgIds` antes da pontuação; sem escopo, `orgId = null`.

## 4. Exclusão — criptografia e HMAC

Variáveis independentes:
- `DELETION_HMAC_KEY`, `DELETION_ACTIVE_KEY_VERSION`
- `DELETION_ENCRYPTION_KEY`, `DELETION_ACTIVE_ENCRYPTION_KEY_VERSION`

- AES-256-GCM com IV aleatório e autenticação; chave não derivada do HMAC.
- Versionamento de chave de criptografia em `DeletionRequest.subjectRefKeyVersion`; HMAC em `subjectHashKeyVersion`.
- Rotação suportada via `DELETION_ENCRYPTION_KEY_<VERSION>` / `DELETION_HMAC_KEY_<VERSION>`.
- Produção falha no bootstrap se alguma chave ausente/inválida.
- Sem fallback para chave fixa em produção.

## 5. Exclusão — purge, retry, concorrência

- `purge()` sem catch vazios; `deleteMany`; verificação explícita de contagens; erro interrompe transação.
- Tombstone criado somente após expurgo confirmado; idempotente.
- Claim atômico via `updateMany` com condição de status; recuperação de `processing` abandonado após 5 minutos.
- Revalidação de autorização antes do processamento; não confia apenas em `orgId` armazenado.
- Tentativas e timestamps persistidos.

## 6. Semáforo LLM

- `release()` transfere vaga diretamente ao próximo da fila (sem janela).
- `maxConcurrency` nunca ultrapassado; fila limitada; erro controlado; timeout/HTTP liberam; valores inválidos validados.

## 7. Schema e migrações

Migrações aplicadas (incluindo novas):
- `20261226000000_deletion_subject_ref`
- `20261227000000_deletion_key_versions`

Campos novos em `DeletionRequest`: `subjectRefKeyVersion`, `subjectHashKeyVersion`.

## 8. Testes executados

- `prisma generate`: OK.
- `prisma migrate deploy`: OK em banco novo.
- Build backend: OK (`NODE_OPTIONS=--max-old-space-size=4096`).
- Build frontend: não executado nesta etapa (sem alterações frontend).
- TypeScript: OK.
- `npm test`: 17/17 pass (HTTP + triggers + smoke).
- Cenários HTTP cobertos: falsificação userId, membership, conhecimento global, criação global negada, exclusão de terceiro, bootstrap produção (HMAC e encryption), isolamento RAG (conversa orgB/orgA DTO, conversa global, nova conversa sem org).

## 9. Variáveis de ambiente

`DATABASE_URL`, `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_EMBED_MODEL`, `LLM_MAX_CONCURRENCY`, `LLM_MAX_QUEUE`, `LLM_TIMEOUT_MS`, `LLM_EMBED_TIMEOUT_MS`, `HOST`, `PORT`, `DELETION_HMAC_KEY`, `DELETION_ACTIVE_KEY_VERSION`, `DELETION_ENCRYPTION_KEY`, `DELETION_ACTIVE_ENCRYPTION_KEY_VERSION`, `NODE_ENV`.

## 10. Limitações

- Conformidade LGPD não declarada; decisões jurídicas J-01 a J-11 pendentes.
- Benchmarks Ollama/RAG não executados.
- Privacy Guard não revalidado.
- Frontend de governança não criado.
- Testes de concorrência LLM e exclusão (falha/retry/idempotência) automatizados parcialmente via HTTP; testes unitários dedicados não adicionados.
- Reprocessamento de exclusão depende de `subjectRef` criptografado.

## 11. Git

- Branch: `audit/tributai`.
- Push normal; `main` inalterada; sem force push/merge/deploy.
