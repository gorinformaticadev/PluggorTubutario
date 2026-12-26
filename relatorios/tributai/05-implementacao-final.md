# TributAI — Relatório de Implementação Final (Etapa 05.5)

- **Data:** 2026-12-26
- **Etapa:** 05.5 — fechamento de autorização de exclusão, governança e testes de concorrência
- **Branch:** `audit/tributai`
- **HEAD base (Etapa 05.4):** `20c7d5569d4de8b99b4f901b90d38513b4e88bcb`
- **HEAD da Etapa 05.5:** commit desta etapa na branch `audit/tributai` (verificar com `git rev-parse HEAD`)
- **`main` de referência:** `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)
- **Escopo:** autorização de exclusão por tipo de recurso, tratamento fail-closed de exceções, revalidação de membership no escopo transacional de governança, lease/claim e unicidade de tombstone, rotação de chaves, semáforo LLM sob concorrência e limpeza dos testes HTTP.

## 1. Arquitetura (preservada)

- Backend NestJS 11 + Prisma 6.19.3 + SQLite; frontend Next.js (sem alterações nesta etapa).
- Módulos: Auth, Organizations, Memory, Audit, Deletion, LLM, RAG, Governance, Documents.

## 2. Correções realizadas

### 2.1 Autorização de exclusão por tipo de recurso (`deletion.service.ts`)

- `user_memory`: somente o proprietário (`ownerUserId`) ou `SUPER_ADMIN` (política explícita global). ADMIN de organização não recebe autorização para memória pessoal de terceiro. `orgId` armazenado/requerido não transforma memória pessoal em recurso organizacional; divergência com `originOrgId` é negada.
- `org_memory`: exige ADMIN da organização real do recurso ou `SUPER_ADMIN`; `orgId` informado deve coincidir com o `orgId` real.
- `conversation`: proprietário ou ADMIN da organização real do recurso ou `SUPER_ADMIN`; `orgId` informado deve coincidir com o real.
- `document`: exige ADMIN da organização real do recurso ou `SUPER_ADMIN`; documento global somente `SUPER_ADMIN`; `orgId` informado deve coincidir.
- `authorizeByRequest` sempre revalida o recurso real quando há `subjectRef`; não confia apenas em `requesterUserId`, `orgId` ou `subjectHash` armazenados.
- `inferOrgId` cobre `user_memory`, `org_memory`, `conversation` e `document` para preencher o escopo real quando o cliente omite `orgId`.
- Listagem por `orgId` para não-SUPER_ADMIN não expõe solicitações de `user_memory` de terceiros.
- Endpoint adicionado: `GET /api/deletion/requests/:id` com a mesma autorização por recurso.

### 2.2 Exceções em `authorizeByRequest` / validação da referência

- `ForbiddenException` nunca é capturada/engolida pela validação de propriedade.
- Casos separados: referência ausente/inválida, falha de descriptografia, versão de chave indisponível, recurso inexistente (tratado por política específica de fallback) e falha de autorização.
- `subjectRef` inválido, chave de versão ausente no keyring ou `subjectHash` divergente bloqueiam o processamento (HTTP 403 com mensagem genérica), registram `lastError` sanitizado e auditoria (`deletion.validation_failed`), não mudam status para `completed` e não criam tombstone.
- Mensagem ao cliente não revela conteúdo de `subjectRef`, chaves ou detalhes técnicos.

### 2.3 Governança — autorização efetiva nas transições (`governance.service.ts`)

- `OrganizationsService.assertMembership`/`getMembership` aceitam cliente transacional; a membership é revalidada com o cliente `tx` dentro da mesma transação interativa Prisma que executa a transição.
- `submitForReview`, `approve`, `publish`, `reject`, `remove` e `createDraft` revalidam membership/escopo administrativo dentro da transação.
- Preservados: `updateMany` condicional por status/versão; revisão independente (autor não aprova o próprio conteúdo, inclusive condição `createdByUserId != userId` no `updateMany`); publicação somente de `approved` com `approvedByUserId` preenchido; escopo global somente `SUPER_ADMIN`; escopo organizacional somente membro autorizado; auditoria e versão de conhecimento gravadas na mesma transação.
- Concorrência: aprovação/aprovação, publicação/publicação e aprovação/rejeição concorrentes resultam em uma única transição; a segunda recebe erro 403 (sem 5xx).
- Limitação de garantia declarada: a validação de membership usa o mesmo cliente transacional e o SQLite serializa escritas; em outro banco/múltiplas instâncias, a garantia depende do isolamento/locking do banco.

### 2.4 Processamento de exclusão — claim, lease e tombstone

- Claim atômico via `updateMany` condicional com token único (`processingToken`) e `processingStartedAt` (lease de 5 minutos; `processing` com `processingStartedAt` nulo também é recuperável).
- Dentro da transação de expurgo o lease é confirmado e renovado; conclusão/falha só são gravadas se o token ainda pertence à execução atual.
- Execução concorrente da mesma solicitação resulta em um único expurgo/tombstone; segunda execução recebe 409 ou retorna solicitação já concluída.
- `DeletionTombstone.deletionRequestId` agora é `@unique` (múltiplos NULL permitidos no SQLite); tombstone é criado via `upsert` dentro da transação após `verifyPurged`, garantindo idempotência.
- Falha de dependência no expurgo aborta a transação (rollback), registra `failed` + `lastError`/auditoria, não cria tombstone e permite retry.

### 2.5 Rotação de chaves

- `hmacKeyFor`/`encryptionKeyFor` não usam a chave ativa como fallback para versão declarada desconhecida; versão ausente gera erro explícito e fail-closed.
- Nomenclatura normalizada: `DELETION_HMAC_KEY_<VERSION>` → `hmac-sha256-<version>`; `DELETION_ENCRYPTION_KEY_<VERSION>` → `aes-256-gcm-<version>`; `DELETION_ACTIVE_KEY_VERSION` e `DELETION_ACTIVE_ENCRYPTION_KEY_VERSION` aceitam forma curta (`v2`) ou completa (`hmac-sha256-v2` / `aes-256-gcm-v2`).
- `DELETION_HMAC_KEY` e `DELETION_ENCRYPTION_KEY` permanecem independentes, com mínimo de 32 caracteres e falha de bootstrap em produção quando ausentes/inválidas.
- Registros legados sem versão declarada mantêm tentativa de compatibilidade com chave ativa e derivação legada da chave HMAC; registros com versão declarada nunca caem nesse fallback.

### 2.6 Semáforo LLM (`llm.service.ts`)

- `LLM_MAX_CONCURRENCY`, `LLM_MAX_QUEUE`, `LLM_TIMEOUT_MS` e `LLM_EMBED_TIMEOUT_MS` são validados com inteiro estrito (sem `parseInt` parcial); valores malformados geram aviso e usam o padrão documentado.
- Liberação de vaga garantida em `finally` para generate, chat e embed (erro HTTP, timeout, falha de rede), com transferência direta de vaga ao próximo da fila.

### 2.7 Testes HTTP e limpeza (`http.integration.test.mjs`)

- Alocação de porta com tentativa múltipla de spawn caso o bind acuse corrida (mitigação; não elimina 100% da janela entre liberar a porta e o bind).
- Cleanup em `after` e em `process.on('exit')`: encerra servidor filho (SIGTERM e SIGKILL após 3s), desconecta Prisma e remove diretório temporário mesmo em falha.
- Testes de bootstrap em produção usam porta dinâmica e `spawnSync` com `timeout` e `SIGKILL`.
- Login com cache de cookie por usuário para respeitar o limite de tentativas por IP.

## 3. Schema e migrações

- `backend/prisma/schema.prisma`: `DeletionRequest.processingToken`; `DeletionTombstone.deletionRequestId @unique`.
- Nova migração: `backend/prisma/migrations/20261228000000_deletion_lease_tombstone_unique/migration.sql` (adiciona coluna, deduplica tombstones existentes por `deletionRequestId` e cria índice único).
- Migrações aplicadas/testadas: 12 no total, incluindo `20261226000000_deletion_subject_ref`, `20261227000000_deletion_key_versions` e a nova `20261228000000_deletion_lease_tombstone_unique`.
- Compatibilidade: SQLite + Prisma 6.19.3.

## 4. Variáveis de ambiente

- `DATABASE_URL`, `NODE_ENV`, `HOST`, `PORT`
- `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_EMBED_MODEL`
- `LLM_MAX_CONCURRENCY` (padrão 2, mínimo 1), `LLM_MAX_QUEUE` (padrão 10, mínimo 0), `LLM_TIMEOUT_MS` (padrão 60000 generate / 240000 chat), `LLM_EMBED_TIMEOUT_MS` (padrão 30000)
- `DELETION_HMAC_KEY` (mín. 32), `DELETION_ACTIVE_KEY_VERSION` (padrão `hmac-sha256-v1`), `DELETION_HMAC_KEY_<VERSION>`
- `DELETION_ENCRYPTION_KEY` (mín. 32), `DELETION_ACTIVE_ENCRYPTION_KEY_VERSION` (padrão `aes-256-gcm-v1`), `DELETION_ENCRYPTION_KEY_<VERSION>`

## 5. Testes executados e resultados reais

### Automatizados (`npm test` em `backend/`)

Resultado: **50/50 passando**.

- `tests/http.integration.test.mjs`: **31/31** — falsificação de userId; membership; fluxo real de governança global (draft→submit→approve→publish e visibilidade); criação global negada; exclusão de memória de terceiro negada; isolamento RAG (3 cenários); bootstrap produção sem HMAC e sem encryption; exclusão com falha/retry do proprietário USER em memória pessoal vinculada à org; ADMIN da org e terceiro negados; SUPER_ADMIN atuando; memória organizacional com membership revogada/orgId divergente; conversation/document; processamento concorrente; lease abandonado; recurso inexistente; falha de dependência com rollback; subjectRef adulterado; versão de chave ausente; subjectHash adulterado; autorização não engolida; governança (fluxo org, revisão independente, publicação sem aprovação, membership revogada antes de aprovar/publicar, aprovações concorrentes, publicações concorrentes, rejeição concorrente com aprovação, outra organização, remoção de draft/publicado).
- `tests/stage055.unit.test.mjs`: **13/13** — concorrência real do semáforo LLM com `fetch` mockado (maxConcurrency, fila, fila cheia, liberação após erro HTTP/timeout/falha de rede, concorrência combinada generate/chat/embed, recuperação após falha, configurações malformadas); rotação de chaves HMAC/criptografia, versão antiga, nova solicitação com chave ativa, nomenclatura; fail-closed para chave de criptografia antiga ausente, chave HMAC antiga ausente, subjectRef e subjectHash adulterados; lease ativo impede claim e lease abandonado é recuperado.
- `tests/integration.test.mjs`: **4/4** (triggers de integridade).
- `tests/smoke.test.mjs`: **2/2**.

### Validações manuais executadas

- `npx prisma generate`: OK.
- TypeScript (`tsc -p tsconfig.json`): OK.
- Build backend (`tsc -p tsconfig.json` gerando `dist/` com `NODE_OPTIONS=--max-old-space-size=4096`): OK.
- `prisma migrate deploy` em banco novo (SQLite temporário, Windows): OK, 12 migrações aplicadas.
- `prisma migrate deploy` em cópia do banco `.dev/tributai.db` (existente, com migrações pendentes): OK, migrações `20261227000000` e `20261228000000` aplicadas.
- `prisma migrate deploy` em banco existente simulado com dados de teste (usuário, memória, solicitação de exclusão e 2 tombstones duplicados para o mesmo `deletionRequestId`): OK — coluna `processingToken` criada, duplicatas deduplicadas para 1, índice único bloqueou nova duplicata, dados existentes preservados.
- Frontend: não alterado e não buildado nesta etapa.

### Não executado / não comprovado

- Nenhum workflow de CI foi executado ou comprovado nesta etapa.
- Benchmarks Ollama/RAG não executados.
- Privacy Guard e prompt injection não revalidados nesta etapa.
- Testes de carga multi-instância não executados.

## 6. Limitações remanescentes

- Conformidade LGPD **não é declarada**; decisões jurídicas J-01 a J-11 permanecem pendentes.
- Ollama responde localmente, porém o modelo `qwen2.5:3b` não estava disponível no ambiente (health `modelAvailable:false`); benchmarks e respostas reais do modelo não foram validados.
- Frontend de governança (revisão/aprovação/publicação) não criado.
- Testes HTTP retornam o cookie de sessão via login único por usuário; a mitigação de corrida de porta usa retry de spawn, não uma porta herdada do processo filho.
- Registros legados de exclusão sem versão de chave usam fallback de compatibilidade (chave ativa/derivação legada); recomenda-se reprocessar/rotacionar registros antigos antes de produção.
- A garantia transacional de membership em governança foi validada em SQLite (escrita serializada); em banco multiusuário/remoto a garantia depende do isolamento do banco.

## 7. Git

- Branch: `audit/tributai`.
- Commit da Etapa 05.5 com push normal (sem force push).
- `main` inalterada; sem merge; sem deploy.
