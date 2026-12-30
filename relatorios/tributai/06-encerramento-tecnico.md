# TributAI — Relatório de Encerramento Técnico (Etapas 06, 07 e 08)

- **Data:** 2026-12-26
- **Branch:** `audit/tributai`
- **`main` de referência:** `51937986bb03b799473b274d57a99ce3a0878182` (inalterada)
- **HEAD base desta entrega:** `4318f0d72debd0f84b847056d59de215e7360044` (Etapa 05.5.2)
- **Escopo:** endurecimento de segurança/isolamento, interfaces funcionais faltantes, CI e documentação operacional, com validação final e classificação de prontidão.

## 1. Estado inicial encontrado (Fase 0)

- Branch `audit/tributai` limpa; HEAD local e remoto em `4318f0d`; `main` em `5193798` (inalterada).
- Etapas 05.3 a 05.5.2 commitadas; suíte 71/71 passando em SQLite.
- Lacunas reais encontradas na inspeção do código atual:
  1. Chat não aplicava o Privacy Guard: mensagens com CPF/e-mail eram enviadas ao modelo e persistidas em claro (pendência P-05 da auditoria inicial).
  2. `PrivacyService.hasSensitive` usava regex com `/g` sem reset de `lastIndex` (resultado stateful).
  3. Memória pessoal aceitava `originOrgId` sem validar vínculo do dono e não validava tipos/limites de entrada.
  4. `GovernanceService.list` permitia a usuário comum ver rascunhos globais e de organizações alheias ao passar `status=draft`.
  5. `OrganizationsService.addMembership` aceitava papel arbitrário; `createOrganization` não validava nome/slug.
  6. `DeletionService.requestDeletion` não validava tipo/identificador/motivo/orgId.
  7. `AuditController` convertia `limit` com `Number` e podia propagar `NaN`; ramos duplicados.
  8. Frontend sem telas de governança, memória organizacional, auditoria/exclusões e sem seleção de organização no chat.
  9. Sem workflow de CI; documentação operacional consolidada de segurança/criptografia/governança ausente.
  10. Sem PostgreSQL local (`psql`/`pg_isready` ausentes; Docker CLI presente, daemon indisponível).

## 2. Correções e funcionalidades implementadas

### Etapa 06 — Segurança, privacidade e isolamento (backend)

- **Privacy Guard no chat** (`chat.controller.ts`): mensagem do usuário mascarada antes de busca RAG, envio ao modelo e persistência; resposta do modelo mascarada antes de persistir/devolver. Título da conversa usa a mensagem mascarada.
- **PrivacyService**: reset de `lastIndex` em `detect`/`mask`/`hasSensitive`; entradas não textuais tratadas com segurança.
- **Memória** (`memory.service.ts`): validação de `content` (obrigatório, ≤50.000), título/categoria/canonicalKey/sourceConversationId, `kind`, `sensitivity`, scores 0–1; `originOrgId` exige membership ativa do dono (`ForbiddenException` caso contrário); validação também em atualização de memória pessoal e criação/atualização organizacional.
- **Governança** (`governance.service.ts`): listagem restrita por escopo — não-admin só vê `approved`/`published`, exceto ADMIN da organização explícita; pedir status não permitido retorna lista vazia; limites de título/conteúdo no rascunho.
- **Organizações**: papel de membership restrito a `USER`/`ADMIN` (400 para outros); validação de nome/slug.
- **Exclusão**: validação de `subjectType` permitido, `subjectId`, `orgId` e `reason` (400 quando inválidos), preservando as garantias transacionais das etapas anteriores.
- **Auditoria**: `limit` sanitizado; ramo duplicado removido.

### Etapa 07 — Frontend funcional

- `/governanca` + `GovernanceManager`: criar rascunho (escopo global/organização), listar/filtrar por escopo e status, submeter, aprovar, rejeitar com motivo, publicar e arquivar; confirmação em ações destrutivas, estados de carregamento/vazio/erro/sucesso, botões condicionados a papel e autoria, chamadas reais à API.
- `/memoria` + `MemoryManager`: abas de memória pessoal e organizacional; criação/listagem/exclusão; solicitação de exclusão definitiva (individual ou organizacional) com confirmação e feedback; exclusão organizacional indicada apenas para ADMIN.
- `/auditoria` + `AuditManager`: listagem e reprocessamento de solicitações de exclusão, consulta de eventos de auditoria por escopo/organização; estados de carregamento/vazio/erro/sucesso.
- Cabeçalho: links para Governança e Auditoria.
- `ChatSidebar`: seletor de organização; trocar a organização limpa conversa/contexto (nova conversa) e envia `orgId` somente na criação de nova conversa; o backend continua validando membership e escopo.

### Etapa 08 — CI, documentação e qualidade

- `.github/workflows/ci.yml`: job backend (`npm ci`, `prisma generate`, build com `NODE_OPTIONS`, `npm test`) e job frontend (`npm ci`, build Next.js) em Node 22.
- `backend/package-lock.json` gerado para permitir `npm ci`.
- `docs/OPERACAO-SEGURANCA.md`: arquitetura, variáveis de ambiente, banco/migrações, criptografia e procedimento de backup/recuperação/rotação de chaves (sem segredos), segurança, governança, operação/logs, CI e classificação de estado.
- Relatório consolidado `05-implementacao-final.md` atualizado com a seção 10.

## 3. Arquivos principais alterados

- `backend/src/chat/chat.controller.ts`
- `backend/src/privacy/privacy.service.ts`
- `backend/src/memory/memory.service.ts`
- `backend/src/governance/governance.service.ts`
- `backend/src/organizations/organizations.service.ts`
- `backend/src/deletion/deletion.service.ts`
- `backend/src/audit/audit.controller.ts`
- `backend/tests/http.integration.test.mjs` (4 testes novos de segurança/isolamento)
- `backend/tests/stage06.security.test.mjs` (novo: 6 testes)
- `backend/package-lock.json` (novo)
- `frontend/app/(app)/governanca/page.tsx`, `frontend/app/(app)/auditoria/page.tsx` (novos)
- `frontend/components/GovernanceManager.tsx`, `frontend/components/AuditManager.tsx` (novos)
- `frontend/components/MemoryManager.tsx`, `frontend/components/AppHeader.tsx`, `frontend/components/ChatSidebar.tsx`
- `.github/workflows/ci.yml`, `docs/OPERACAO-SEGURANCA.md`
- `relatorios/tributai/05-implementacao-final.md`, `relatorios/tributai/06-encerramento-tecnico.md`

## 4. Migrações

- Nenhuma migração nova ou alterada nesta entrega.
- Validação final em banco SQLite novo: `prisma migrate deploy` aplicou as **12 migrações** existentes com sucesso.
- PostgreSQL: não aplicável ao schema atual (`provider = "sqlite"`) e não validado (ver bloqueios).

## 5. Testes executados e resultados reais

| Comando | Resultado | Evidência |
|---|---|---|
| `npx prisma generate` (backend) | OK | Prisma Client 6.19.3 |
| `tsc -p tsconfig.json` (backend, `NODE_OPTIONS=--max-old-space-size=4096`) | OK | build `dist/` sem erros |
| `npm test` (backend) | **88/88 passando** (atualizado na seção 13) | 38 HTTP + 10 stage0551 + 13 stage055 + 8 stage0552 + 6 stage06.security + 7 stage06.chat.privacy + 4 triggers + 2 smoke |
| `npm run build` (frontend, Next.js 14.2.35) | OK | 15 páginas geradas, incluindo `/governanca` e `/auditoria` |
| `prisma migrate deploy` em SQLite novo | OK | 12/12 migrações aplicadas |
| Workflow GitHub Actions | **Execução verde** (run `51971619601`, atualizado na seção 13) | jobs Backend e Frontend com `conclusion: success` |

### Cobertura relevante adicionada (Etapa 06)

- Chat mascara CPF/e-mail antes de persistir (HTTP real com banco SQLite).
- `originOrgId` sem membership ativa é rejeitado (403).
- Usuário comum não vê rascunhos globais nem de outra organização por `/governance/list` (com e sem `status=draft`).
- Papel de membership inválido e entradas inválidas de exclusão retornam 400.
- Privacy Guard unitário (6 padrões, determinismo, regex não stateful).
- RagService: ausência de contexto não chama o modelo; indisponibilidade do Ollama não propaga exceção; escopo sem organização filtra apenas globais; escopo com organização inclui org + globais; estrutura do prompt mantém instrução maliciosa apenas como dado dos trechos, fora das regras do sistema.

### Concorrência e exclusão

- Testes existentes de concorrência de exclusão (claim atômico, tombstone único, lease abandonado), falhas pré-claim/pós-claim com Proxy sobre Prisma real, rollback e retry continuam passando (etapas 05.5.1 e 05.5.2).
- Concorrência de governança (aprovações/publicações/rejeição) continua passando.

### Segurança

- Testes HTTP de falsificação de `userId`, isolamento RAG, bootstrap de produção sem chaves, autorização de exclusão, segredos não expostos e fail-closed de chaves continuam passando.
- Novos testes de Privacy Guard, prompt injection (estrutura do prompt) e isolamento de busca.

## 6. Matriz final de requisitos

| Requisito | Implementação | Teste | Resultado | Evidência |
|---|---|---|---|---|
| Autorização e falhas no processamento de exclusão | `deletion.service.ts` (fases pré-claim/claim/transação, `recordPreClaimFailure`, `releaseClaim`, tombstone único) | HTTP + stage0551 + stage0552 | PASSOU (SQLite) | 88/88 testes (seção 13); seções 8 e 9 do relatório 05 |
| Isolamento multitenant (memória, docs, conversas, RAG) | Checagens por owner/org/membership no backend; validação de `originOrgId` | HTTP + stage055 | PASSOU (SQLite) | testes de 403, isolamento RAG e vazamento de rascunhos |
| Memória pessoal x organizacional x versionamento | `memory.service.ts`, triggers de integridade | HTTP + triggers | PASSOU (SQLite) | testes de versão/trigger e isolamento |
| Governança do conhecimento (fluxo completo) | `governance.service.ts` transacional | HTTP concorrência e transições | PASSOU (SQLite) | aprovação/publicação única, revisão independente |
| Governança — interface administrativa | `/governanca` + `GovernanceManager` | build frontend | PASSOU (build) | rota gerada no build; **não validada visualmente em navegador** |
| Auditoria/exclusões — interface | `/auditoria` + `AuditManager` | build frontend | PASSOU (build) | rota gerada no build; **não validada visualmente** |
| Privacy Guard em documentos e chat (inclusive histórico antigo) | `privacy.service.ts` + `documents` + `chat` | unitário + HTTP + stage06.chat.privacy | PASSOU | CPF/CNPJ/telefone/e-mail mascarados antes do RAG/modelo, inclusive no histórico antigo; leitura mascara sem apagar do banco |
| Prompt injection / proteção LLM | Prompt restritivo, trechos como dados, sem mistura de escopo | stage06.security | PASSOU (estrutura); resistência do modelo não medida | teste de estrutura do prompt |
| Criptografia e rotação de chaves | HMAC + AES-GCM independentes, keyring por versão, fail-closed | stage055 | PASSOU | ausência de chave antiga bloqueia |
| Falha do modelo não derruba o backend | `RagService.generate` captura erro; `LlmService` com semáforo/timeout | stage055 + stage06 | PASSOU | retorno de mensagem de erro controlada |
| Memória pessoal no chat com organização | Seletor de org + reset de conversa; backend valida membership | build frontend + HTTP RAG | PASSOU (backend); frontend não validado em navegador | testes de isolamento RAG |
| Migrações em banco novo | 12 migrações SQLite | `migrate deploy` | PASSOU | saída do comando com 12/12 |
| Atualização de banco existente | Validação anterior em cópia `.dev/tributai.db` | `migrate deploy` | PASSOU (etapa 05.5) | relatório 05 seção 5 |
| CI | `.github/workflows/ci.yml` + lockfile | GitHub Actions | PASSOU | run `51971619601`, SHA `e9217844a781d6ac9973e2d89839cad90b7a2767`, dois jobs verdes |
| PostgreSQL 17 | schema `sqlite` | — | BLOQUEADO | sem PostgreSQL local; schema não suporta |
| Múltiplas instâncias / carga real | — | — | NÃO VALIDADO | guarantee documentada como dependente do banco |
| Ollama `qwen2.5:3b` / benchmarks | — | — | BLOQUEADO | modelo indisponível; latência/RAM não medidas |
| LGPD / J-01 a J-11 | — | — | PENDENTE (jurídico/empresarial) | conformidade não declarada |

## 7. Pendências restantes

- Validação visual/navegação das novas telas em navegador (build passou, sem teste de UI).
- Validação em PostgreSQL (requer suporte no schema e ambiente) e testes multi-instância/carga na infraestrutura de referência (4 vCPU/8 GB).
- Benchmark e qualidade do RAG com `qwen2.5:3b` e `nomic-embed-text`.
- Decisões jurídicas J-01 a J-11 e eventual conformidade LGPD.
  (resolvido na seção 13: `npm ci` do frontend validado localmente e no CI)

## 8. Bloqueios externos

- PostgreSQL 17 indisponível (sem `psql`/`pg_isready`; Docker CLI sem daemon) e schema Prisma limitado a SQLite.
- Modelo `qwen2.5:3b` não disponível no ambiente para benchmarks reais.
  (resolvido na seção 13: CI remoto executado com sucesso)
- Decisões jurídicas/empresariais pendentes.

## 9. Riscos conhecidos

- Garantias de concorrência/transação validadas em SQLite (escrita serializada); em banco remoto/múltiplas instâncias dependem do isolamento do banco.
- Se o banco estiver indisponível e impedir persistir a própria falha de exclusão, não há registro no banco; recuperação depende de retry/lease de 5 min.
- Defesa contra prompt injection é instrucional e estrutural; o modelo local pode, em teoria, ser influenciado por conteúdo malicioso — manter revisão de documentos e monitoramento.
- Privacy Guard cobre padrões cadastrados (CPF, CNPJ, e-mail, telefone, cartão, RG); outros dados sensíveis (saúde, nomes, endereços) não são mascarados.
- Interações das novas telas frontend não foram observadas em navegador.

## 10. Git

- Commits desta entrega (verificáveis com `git log`):
  - Etapa 06 (backend segurança/isolamento): `2a26ebc533158362b30376490c48cdd6ca814efc`
  - Etapa 07 (frontend): `154556a444d303361e09fdb44d2ae9348e9fa9ab`
  - Etapa 08 (CI, lockfile, docs e relatórios): `742375dabad5af3ffb347c95bbc52f6215494c69`
- Commit seguinte apenas atualiza este relatório com os SHAs reais; HEAD final confirmado com `git rev-parse HEAD` e `git ls-remote`.
- Push normal para `audit/tributai`, sem force push, sem merge, sem deploy.
- `main` inalterada em `51937986bb03b799473b274d57a99ce3a0878182`.

## 11. Parecer final de prontidão

- **Operação pré-produção em SQLite (backend + frontend buildado): APROVADO COM RESSALVAS** — todos os testes locais passam (88/88 após a correção da seção 13), build do frontend passa, migrações aplicam em banco novo e CI remoto verde; ressalvas: telas novas não observadas em navegador, garantias validadas apenas em SQLite.
- **Pronto para produção: NÃO** — bloqueadores conhecidos: PostgreSQL/multi-instância não validados, Ollama/benchmarks não validados, decisões LGPD/jurídicas pendentes.
- Conformidade LGPD **não é declarada**.

## 12. Commits e HEAD

- SHAs desta entrega: `2a26ebc533158362b30376490c48cdd6ca814efc` (Etapa 06), `154556a444d303361e09fdb44d2ae9348e9fa9ab` (Etapa 07), `742375dabad5af3ffb347c95bbc52f6215494c69` (Etapa 08).
- O commit de atualização deste relatório é o HEAD final da `audit/tributai` (confirmado por `git ls-remote origin refs/heads/audit/tributai`).
- Push remoto confirmado em `audit/tributai`; `main` permanece em `51937986bb03b799473b274d57a99ce3a0878182`.

## 13. Correção final pós-auditoria — CI, isolamento SQLite e Privacy Guard no histórico (2026-12-26)

### 13.1 Causa raiz dos quatro erros de CI

- `backend/tests/integration.test.mjs` usava o caminho fixo `/tmp/scratchpad/fresh.db`. O diretório não existe no runner Ubuntu do GitHub Actions; os quatro testes de trigger falhavam ao abrir o banco (`Error code 14: Unable to open the database file`). O arquivo também não aplicava migrações antes de instanciar o Prisma.

### 13.2 Correção do isolamento SQLite

- `integration.test.mjs` agora cria diretório temporário único com `mkdtempSync(path.join(tmpdir(), 'tributai-triggers-'))`, aplica `prisma migrate deploy` nesse banco antes de instanciar o `PrismaClient`, desconecta no hook `after` e remove o diretório com `rmSync`. `process.on('exit', ...)` garante limpeza em falha.
- Revisão dos demais arquivos `backend/tests/*.mjs`: `http.integration.test.mjs`, `stage055.unit.test.mjs`, `stage0551.unit.test.mjs` e `stage0552.unit.test.mjs` já usavam `mkdtempSync(tmpdir())`, migrações próprias e cleanup. O novo `stage06.chat.privacy.test.mjs` segue o mesmo padrão. Cada arquivo usa banco SQLite próprio, porta livre própria ou mock isolado; não há dependência de ordem nem de caminho global. A execução paralela do `node --test` permanece habilitada.

### 13.3 Correção do Privacy Guard no histórico do chat

- `backend/src/chat/chat.controller.ts` aplica `PrivacyService.mask` em cada mensagem histórica antes de montar o array `history` enviado ao `RagService.search` e `RagService.generate`, preservando `role` e ordem. O registro no banco não é alterado.
- Endpoints `GET /chat/conversations` e `GET /chat/conversations/:id` mascaram o conteúdo na leitura para apresentação. Os registros antigos permanecem no banco até exclusão efetiva; não foram apagados do banco.
- Falha ao persistir mensagens: o erro é registrado em log com tipo e código, sem conteúdo sensível; a resposta ainda é devolvida com `persisted: false` (falha sinalizada, sem sucesso silencioso); nenhum histórico parcial é gravado por falha do `createMany`.

### 13.4 Novos testes

- `backend/tests/stage06.chat.privacy.test.mjs` (7 testes, banco SQLite real, RAG real e LLM mockado determinístico): (A) CPF novo mascarado antes do modelo; (B) e-mail novo mascarado; (C) CPF histórico mascarado; (D) CNPJ histórico; (E) telefone histórico; (F) ordem do histórico; (G) papel das mensagens; (H) dados históricos em claro ausentes do payload do LLM; (I) isolamento por organização; (J) mensagem sem dados sensíveis inalterada; leitura mascara sem apagar do banco; falha de persistência sinalizada.

### 13.5 Resultados locais (ambiente limpo)

- Backend: `npm ci` (implícito no runner; local executado no ambiente atual), `npx prisma generate` OK, `npx tsc -p tsconfig.json` OK, `npm test` **88/88 passando** (38 HTTP + 10 stage0551 + 13 stage055 + 8 stage0552 + 6 stage06.security + 7 stage06.chat.privacy + 4 triggers + 2 smoke).
- Frontend: `npm ci` OK e `npm run build` OK (15 páginas geradas, `STATUS=0`).

### 13.6 Resultado real do GitHub Actions

- Run `51971619601` no SHA `e9217844a781d6ac9973e2d89839cad90b7a2767` (`audit/tributai`): `status: completed`, `conclusion: success`.
- Jobs: `Backend (Prisma, TypeScript, testes)` — `conclusion: success`; `Frontend (build Next.js)` — `conclusion: success`.
- Run anterior `51967752357` no SHA `bd137a53fd8c319a4b21b037176a1a48181ff157`: `conclusion: failure` (quatro testes de trigger por causa do caminho fixo).

### 13.7 Git

- Commit de implementação da correção: `e9217844a781d6ac9973e2d89839cad90b7a2767`.
- Commit de atualização dos relatórios/documentação é o HEAD final da `audit/tributai`; push normal (sem force push), sem merge, sem deploy.
- `main` inalterada em `51937986bb03b799473b274d57a99ce3a0878182`.

### 13.8 Pendências restantes

- PostgreSQL/múltiplas instâncias, benchmarks Ollama, telas novas em navegador e decisões jurídicas/LGPD continuam pendentes como registrado nas seções 7 a 9. A conformidade LGPD não é declarada.
