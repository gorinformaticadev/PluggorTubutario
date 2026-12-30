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

## 8. Etapa 05.5.1 — correção final de autorização na exclusão (2026-12-26)

- **HEAD base:** `31972b8d62dbbc96304005b59309271c5ca605a8`
- **HEAD da Etapa 05.5.1:** commit desta etapa na branch `audit/tributai` (verificar com `git rev-parse HEAD`)
- **`main` de referência:** `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)

### 8.1 Correções

1. **Autorização preliminar antes de validar referência criptográfica** (`deletion.service.ts`)
   - `authorizeByRequest` executa primeiro `authorizeRequestMetadata` por tipo real de recurso e só depois valida `subjectRef`, descriptografia e HMAC.
   - `user_memory`: requester ou `SUPER_ADMIN` (ADMIN de organização negado).
   - `org_memory`/`document`: ADMIN da organização correspondente ou `SUPER_ADMIN`.
   - `conversation`: proprietário/requester ou ADMIN da organização correspondente ou `SUPER_ADMIN`.
   - Ator não autorizado recebe 403 sem alterar status, attempts, processingToken, lastError e sem gerar auditoria `deletion.validation_failed`.
   - O proprietário legítimo recebe erro controlado e sanitizado (`Não foi possível validar a solicitação de exclusão.`); falha criptográfica registra `lastError` sanitizado e auditoria.
   - Respostas de `requestDeletion`, `processRequest`, `getRequest`, `completeRequest` e `listRequests` não expõem `subjectRef`, `subjectHash` nem versões de chave.

2. **Revalidação dentro da transação de expurgo**
   - `authorizeResource`, `authorizeMissingResource`, `authorizeSubject` e `authorizeByRequest` aceitam cliente Prisma transacional (padrão `PrismaService`).
   - No processamento: claim → transação → confirmação do `processingToken` → releitura da solicitação → revalidação de autorização e membership com `tx` → confirmação de escopo/ownership do recurso real → purge → verifyPurged → tombstone → completed → auditoria, tudo na mesma transação.
   - `org_memory`/`document` exigem escopo declarado coincidente com o `orgId` real e membership ADMIN atual via `tx`; `conversation` preserva proprietário, ADMIN da org e `SUPER_ADMIN`; `user_memory` permanece baseada em `ownerUserId` (ADMIN de org não exclui memória pessoal de terceiro).
   - Em `requestDeletion`, o `orgId` efetivo é inferido do recurso antes da autorização inicial, mantendo a validação contra o recurso real.

3. **Falhas e transições coerentes em `requestDeletion`/`processAttempt`**
   - Falha antes do claim (autorização/referência) não altera estado de outra execução; erros `ForbiddenException` não são convertidos em falha de processamento.
   - Erro de autorização detectado dentro da transação restaura o estado anterior (status/attempts/token/lastError) via `releaseClaim` condicionado ao token.
   - Conflito de lease (409) não altera estado de outra execução.
   - Falha em purge, tombstone, conclusão ou auditoria faz rollback da transação, marca `failed` com `lastError` sanitizado somente se o token ainda pertence à execução, registra auditoria `deletion.failed` quando possível e permite retry.
   - Falha da própria auditoria de falha é registrada em log sem esconder o erro original; estado `failed` permanece coerente.
   - `recordValidationFailure` não sobrescreve solicitações `completed` ou em `processing` de outra execução.
   - Removido catch vazio em `requestDeletion`.

4. **Garantias reais em SQLite/Prisma documentadas**
   - Validação executada em SQLite (arquivo único): escritas serializadas e transação interativa Prisma com rollback atômico; commits de revogação de membership anteriores à transação são observados; falhas de autorização no meio do processamento foram exercitadas com trigger/barreira controlada.
   - Em banco remoto/múltiplas instâncias, a garantia de leitura consistente de membership e concorrência depende do isolamento/locking do banco; não foi testada multi-instância.

### 8.2 Arquivos alterados

- `backend/src/deletion/deletion.service.ts`
- `backend/tests/http.integration.test.mjs` (3 novos testes HTTP + retry de rede para reset transitório de keep-alive)
- `backend/tests/stage055.unit.test.mjs` (ajuste das asserções para campos não expostos)
- `backend/tests/stage0551.unit.test.mjs` (novo: 10 testes de autorização, concorrência e falhas)
- `relatorios/tributai/05-implementacao-final.md`

Sem alteração de schema ou novas migrações nesta etapa.

### 8.3 Testes executados e resultados reais

- `npx prisma generate`: OK (Prisma Client 6.19.3).
- `prisma migrate deploy` em banco novo SQLite: OK, 12 migrações aplicadas.
- `prisma migrate deploy` em cópia do banco existente `.dev/tributai.db`: OK, migrações `20261227000000` e `20261228000000` aplicadas.
- TypeScript + build backend (`tsc -p tsconfig.json`): OK.
- `npm test` em `backend/`: **63/63 passando**.
  - `tests/http.integration.test.mjs`: **34/34** (inclui 3 novos: ator não autorizado com `subjectRef` inválido sem alteração de estado/auditoria; ator não autorizado com versão de chave ausente; respostas sem `subjectRef`/`subjectHash`/versões; proprietário com erro controlado; SUPER_ADMIN fail-closed).
  - `tests/stage0551.unit.test.mjs`: **10/10** — A/A2 ator não autorizado; B membership revogada por trigger entre autorização inicial e claim detectada na transação (recurso intacto, sem tombstone, claim revertido); C/D retry do proprietário e bloqueio a ADMIN; E ADMIN ativo/revogação/orgId divergente/documento global; F concorrência com uma execução efetiva e um tombstone; G1 falha antes do claim e retry; G2 falha no purge com rollback e retry; G3 falha de auditoria de conclusão; G4 falha de auditoria de falha com estado coerente.
  - `tests/stage055.unit.test.mjs`: **13/13**.
  - `tests/integration.test.mjs`: **4/4**.
  - `tests/smoke.test.mjs`: **2/2**.

### 8.4 Limitações

- Conformidade LGPD não é declarada; decisões jurídicas J-01 a J-11 pendentes.
- Nenhum workflow de CI foi executado ou comprovado.
- Sem benchmark Ollama/RAG; frontend não alterado/buildado.
- Garantia transacional validada em SQLite; comportamento em banco remoto/multi-instância depende do isolamento do banco e não foi testado.
- Falhas `RAISE(ABORT)` de triggers SQLite aparecem no Prisma como erro de constraint; os testes verificam o efeito real (rollback, status, tombstone e retry).
- Retry de rede nos testes HTTP mitiga reset transitório de conexão keep-alive; não altera a semântica dos endpoints.

### 8.5 Git

- Branch `audit/tributai`; commit e push normal somente nessa branch (sem force push).
- `main` inalterada; sem merge; sem deploy.

## 9. Etapa 05.5.2 — fechamento do tratamento de falhas antes do claim (2026-12-26)

- **HEAD base:** `e1a4017a04035d24c36a803f5dad79cdb2c57a7d`
- **SHA real do commit de implementação:** `22c5f27af22747b33229b484effe9696ec014508`
- **HEAD final:** commit do relatório seguinte na branch `audit/tributai` (este relatório referencia o commit de implementação `22c5f27`).
- **`main` de referência:** `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)

### 9.1 Problema identificado

Em `processAttempt`, a busca inicial, a autorização preliminar e o `claim()` ficavam fora do `try/catch`. Falha técnica nessas etapas podia deixar a solicitação em `pending` sem `lastError` coerente, ou ser engolida por `requestDeletion()` sem classificação entre erro de controle (403/404/409) e falha de infraestrutura. O teste G1 anterior cobria referência criptográfica inválida, mas não falha técnica no `claim`.

### 9.2 Causa técnica

- `processAttempt` só tratava exceções da transação de expurgo; `findUnique`, `authorizeByRequest` e `claim` propagavam sem persistência de falha.
- `requestDeletion` capturava qualquer exceção não-Forbidden apenas com log e retornava o estado persistido, sem distinguir falha técnica de controle.
- `processRequest` também buscava e autorizava fora de tratamento técnico.
- Não havia atualização condicional específica para falha pré-claim respeitando o lease de outra execução.

### 9.3 Solução

- `processAttempt` separado em três fases:
  1. **Antes do claim** (`findUnique`, integridade, `authorizeByRequest`): `ForbiddenException`/`NotFoundException` propagam sem alterar estado; erro técnico chama `recordPreClaimFailure` e é relançado.
  2. **Claim** (`updateMany` atômico): `ConflictException` não altera estado; erro técnico chama `recordPreClaimFailure` e é relançado.
  3. **Expurgo transacional**: mantém rollback, confirmação de token, releaseClaim em erro de autorização e gravação condicional de `failed` pós-claim, com proteção contra falha de persistência.
- `recordPreClaimFailure`: atualização condicional com as mesmas condições de elegibilidade do claim (`pending`, `failed`, `processing` abandonado ou com `processingStartedAt` nulo), grava `status=failed`, `lastError` sanitizado e limpa `processingToken`/`processingStartedAt`; nunca toca `processing` ativo concorrente nem `completed`; `attempts` não é incrementado sem claim. Registra auditoria `deletion.failed` com `metadata.stage='pre_claim'` e `resourceId=requestId`. Se o próprio banco impedir a persistência, registra log de erro sem afirmar que a falha foi persistida.
- `processRequest`: falha técnica na busca inicial ou na autorização preliminar também chama `recordPreClaimFailure`; `ForbiddenException`/`ConflictException`/`NotFoundException` não são registradas como falha técnica.
- `requestDeletion`: usa `isControlFlowError` para propagar erros de controle; falhas técnicas já tratadas em `processAttempt` são registradas em log e retornam o estado persistido; não há catch vazio.
- `releaseClaim` mantém atualização condicional por `processingToken`; falha ao restaurar o claim é logada e a recuperação ocorre por retry/lease. Falha ao persistir pós-claim também é logada sem esconder o erro original.
- Verificação de segurança/concorrência: decremento de `attempts` só ocorre em `releaseClaim` após claim próprio; `recordPreClaimFailure` não incrementa `attempts`; nenhuma atualização limpa `processingToken` de execução ativa; tombstone continua único por `deletionRequestId`; purge e auditoria permanecem na mesma transação.

### 9.4 Arquivos alterados

- `backend/src/deletion/deletion.service.ts`
- `backend/tests/stage0552.unit.test.mjs` (novo)
- `relatorios/tributai/05-implementacao-final.md`

Sem alteração de schema, migrações ou frontend.

### 9.5 Testes executados e resultados reais

- `npx prisma generate`: OK (Prisma Client 6.19.3).
- TypeScript + build backend (`tsc -p tsconfig.json`): OK.
- `npm test` em `backend/`: **71/71 passando**.
  - `tests/stage0552.unit.test.mjs`: **8/8** — A/F falha no `updateMany` do claim com persistência condicional e retry; B/F falha no `findUnique` inicial em `processRequest`; B2/F falha no `findUnique` do `processAttempt` em `requestDeletion`; C/F falha na consulta de membership na autorização preliminar e confirmação de que 403 não vira falha técnica; D duas execuções concorrentes com falha técnica em uma delas e um único tombstone; E conflito de claim sem alteração de estado/auditoria e recuperação de lease abandonado; G falha técnica no claim não sobrescreve `processingToken` ativo; G2 banco indisponível impede persistir a falha, estado anterior permanece e retry conclui.
  - `tests/http.integration.test.mjs`: **34/34**.
  - `tests/stage0551.unit.test.mjs`: **10/10**.
  - `tests/stage055.unit.test.mjs`: **13/13**.
  - `tests/integration.test.mjs`: **4/4**.
  - `tests/smoke.test.mjs`: **2/2**.
- Em cada cenário 05.5.2 foram verificados: `status`, `attempts`, `lastError`, `processingToken`, `processingStartedAt`, tombstone, existência do recurso e auditoria. Os testes usam SQLite temporário real; falhas de infraestrutura são injetadas com proxy sobre o Prisma real apenas nos métodos específicos, mantendo persistência real.

### 9.6 Limitações

- Se o banco estiver indisponível e impedir também a persistência da falha, o estado anterior não é alterado e a falha não pode ser registrada. A recuperação depende de retry ou do lease de 5 minutos; o sistema registra apenas log e não afirma que a falha foi persistida.
- Garantias validadas em SQLite; comportamento em banco remoto/múltiplas instâncias depende do isolamento do banco e não foi testado.
- Nenhum workflow de CI foi executado ou comprovado.
- Conformidade LGPD não é declarada; decisões jurídicas J-01 a J-11 pendentes.
- Sem benchmark Ollama/RAG; frontend não alterado/buildado.

### 9.7 Git

- Branch `audit/tributai`; commit de implementação `22c5f27af22747b33229b484effe9696ec014508` e commit deste relatório em seguida, com push normal (sem force push).
- `main` inalterada; sem merge; sem deploy.

## 10. Etapas 06, 07 e 08 — segurança, frontend, CI e documentação (2026-12-26)

- **HEAD base:** `4318f0d72debd0f84b847056d59de215e7360044`
- **Etapa 06 (backend):** `2a26ebc533158362b30376490c48cdd6ca814efc`
- **Etapa 07 (frontend):** `154556a444d303361e09fdb44d2ae9348e9fa9ab`
- **Etapa 08 (CI, lockfile, docs e relatórios):** `742375dabad5af3ffb347c95bbc52f6215494c69` (commit seguinte atualiza os relatórios e é o HEAD final)
- **`main` de referência:** `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)

Resumo: Privacy Guard aplicado no chat; validação de memória e vínculo de `originOrgId`; correção de vazamento de rascunhos na listagem de governança; validação de membership, entradas de exclusão e auditoria; novas telas `/governanca`, `/auditoria`, memória organizacional e seletor de organização no chat; workflow de CI; documentação operacional em `docs/OPERACAO-SEGURANCA.md`.

Validação: `prisma generate` OK; backend build OK; **81/81 testes**; frontend `next build` OK; 12 migrações em SQLite novo OK. PostgreSQL e Ollama 3b não validados (bloqueados); CI não executado.

Detalhes, matriz de requisitos e classificação de prontidão em `relatorios/tributai/06-encerramento-tecnico.md`.

## 11. Correção final pós-auditoria — CI, isolamento SQLite e Privacy Guard no histórico (2026-12-26)

- **Causa dos quatro erros de CI:** `backend/tests/integration.test.mjs` usava caminho fixo `/tmp/scratchpad/fresh.db` (diretório inexistente no runner) e não aplicava migrações antes do Prisma; os testes de trigger falharam com `Error code 14: Unable to open the database file`.
- **Isolamento SQLite:** `integration.test.mjs` passou a usar `mkdtempSync(tmpdir())`, aplicou `migrate deploy` no banco temporário antes do `PrismaClient`, desconecta no `after` e remove o diretório; limpeza também no `exit`. Demais testes revisados e isolados (banco/próprio, portas livres, mocks sem rede, sem dependência de ordem; paralelismo mantido).
- **Privacy Guard no histórico:** `chat.controller.ts` mascara cada mensagem histórica antes de enviar ao RagService/modelo (preserva papel e ordem, não altera o banco). Endpoints de leitura mascaram na apresentação; registros antigos permanecem no banco até exclusão. Falha de persistência é registrada em log sem conteúdo sensível e retornada com `persisted: false`.
- **Novos testes:** `backend/tests/stage06.chat.privacy.test.mjs` com 7 testes (CPF/e-mail novos, CPF/CNPJ/telefone históricos, ordem, papel, payload do LLM, isolamento por organização, mensagem sem dado sensível, leitura mascarada sem apagar, falha de persistência sinalizada).
- **Resultados locais:** backend `npm test` **88/88 passando**; frontend `npm ci` OK e `npm run build` OK.
- **CI remoto:** run `51971619601` no SHA `e9217844a781d6ac9973e2d89839cad90b7a2767` — Backend e Frontend com `conclusion: success` (run anterior `51967752357` em `bd137a53fd8c319a4b21b037176a1a48181ff157` falhou pelos quatro triggers).
- **SHA do commit de implementação:** `e9217844a781d6ac9973e2d89839cad90b7a2767`; o commit seguinte (relatórios/documentação) é o HEAD final de `audit/tributai`, com push normal.
- **`main` inalterada:** `51937986bb03b799473b274d57a99ce3a0878182` (local e remota).
- Pendências restantes: PostgreSQL/multi-instância, benchmarks Ollama, validação visual das telas em navegador e decisões jurídicas/LGPD (conformidade LGPD não declarada).
