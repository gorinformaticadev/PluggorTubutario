# Etapa 09 — Homologação local com PostgreSQL

## 1. Objetivo

Validar localmente a compatibilidade real do TributAI com PostgreSQL 17, incluindo schema, migrations, transações, constraints, triggers, isolamento entre usuários e organizações, concorrência, idempotência, multi-instância e recuperação. Identificar e corrigir problemas antes da instalação limpa e da homologação no VPS, sem alterar `main` e sem realizar deploy.

## 2. Estado inicial do repositório

- Branch: `audit/tributai`.
- HEAD inicial: `5c308256fabce523e68fe1fea4bc8ce2e39a4f16`.
- `main` local/remota: `51937986bb03b799473b274d57a99ce3a0878182` (inalterada).
- Working tree inicial: limpo.
- Schema Prisma inicial: `provider = "sqlite"`; migrations escritas para SQLite (tipos `DATETIME`/`REAL`, triggers com `RAISE(ABORT)`, dedup com `rowid`).
- PostgreSQL não estava disponível no ciclo anterior (sem `psql`/`pg_isready`, Docker daemon inativo).

## 3. Commit inicial e final

- Commit inicial desta etapa: `5c308256fabce523e68fe1fea4bc8ce2e39a4f16`.
- Commit principal da etapa: `b325b7ba798d4fe7f7d55558cfcb0c8efa9494cf`. SHA remoto final confirmado após o push (ver resposta final).

## 4. Ambiente utilizado

- Sistema operacional: Windows (Git Bash), sem Docker daemon disponível.
- PostgreSQL instalado localmente em `C:/Program Files/PostgreSQL/17` (versão 17.5).
- Cluster descartável criado com `initdb` em diretório temporário do sistema e iniciado com `pg_ctl` na porta `55432`, apenas em `127.0.0.1`, sem exposição pública.
- Credenciais exclusivas de teste: usuário `tributai_test` / senha `tributai_test`, banco `tributai_pg_test` (e `tributai_pg_empty` para validação de migração).
- Superusuário `postgres` usado apenas para criar/dropar bancos de teste.
- Node.js 24.16.0 local; Prisma 6.19.3.

## 5. Versão do PostgreSQL

- PostgreSQL 17.5 (x86_64, compilado com MSVC).

## 6. Configuração utilizada

- `DATABASE_URL=postgresql://tributai_test:tributai_test@127.0.0.1:55432/tributai_pg_test`
- Schema independente: `backend/prisma/postgresql/schema.prisma` (cópia do schema principal com `provider = "postgresql"` e `output = "../../generated/postgresql"`).
- Cliente gerado em `backend/generated/postgresql` (ignorado pelo Git; regenerável com `prisma generate --schema prisma/postgresql/schema.prisma`).
- Migrações independentes em `backend/prisma/postgresql/migrations/`.
- Ambiente SQLite existente não foi alterado: `backend/prisma/schema.prisma` permanece `provider = "sqlite"`.

## 7. Migrations executadas

Migrações PostgreSQL aplicadas (2):

1. `20261226164034_init` — criação completa do schema (23 tabelas, índices, foreign keys, defaults, unicidades).
2. `20261226164100_integrity_triggers` — triggers de integridade equivalentes aos do SQLite, em PL/pgSQL:
   - `MemoryVersion`: exatamente um de `userMemoryId`/`organizationMemoryId` e `memoryId = COALESCE(...)`.
   - `MemorySource`: mesmas regras.
   - `AuditEvent`: append-only (bloqueia `UPDATE` e `DELETE`).

Validações executadas:

- `prisma migrate deploy` em banco vazio: **sucesso** (2 migrações aplicadas).
- `prisma migrate status`: **"Database schema is up to date!"**.
- `prisma migrate deploy` em banco já migrado: **"No pending migrations to apply."**.
- Contagem de tabelas no schema `public`: **23**.
- Contagem de triggers de integridade: **6**.
- `prisma generate` para o schema PostgreSQL: **sucesso**.

## 8. Testes executados

### Backend (SQLite, regressão)

- Comando: `cd backend && npm test`.
- Resultado: **88/88 passando**, 0 falhas (10 testes PostgreSQL ignorados por padrão).
- Grupos: 38 HTTP + 10 stage0551 + 13 stage055 + 8 stage0552 + 6 stage06.security + 7 stage06.chat.privacy + 4 triggers + 2 smoke.

### Backend (PostgreSQL)

- Comando: `cd backend && TRIBUTAI_PG_TEST=1 node --test tests/stage09.postgresql.test.mjs`.
- Resultado: **20/20 passando**, 0 falhas.
- Grupos:
  - Triggers e integridade (3).
  - Constraints de unicidade e FK (2).
  - Transação com rollback (1).
  - Concorrência de claim (1).
  - Multi-instância por dois clientes (1).
  - Isolamento por usuário (1).
  - Recuperação de lease abandonado (1).
  - Migrações (status/deploy) (2).
  - Privacidade no histórico e leitura (2).
  - Governança concorrente (1).
  - Isolamento por organização no RAG (1).
  - Idempotência (1).
  - Multi-instância por processos independentes (1).
  - Falha de persistência (1).

### Build

- `npx prisma generate` (SQLite): OK.
- `npm run build` (TypeScript): OK.
- Frontend `npm run build` (Next.js): OK (15 páginas).

## 9. Resultado de cada grupo

| Grupo | Resultado |
|---|---|
| Schema/migrations PostgreSQL | Aprovado |
| Triggers de integridade PostgreSQL | Aprovado |
| Constraints (unicidade/FK) | Aprovado |
| Transações e rollback | Aprovado |
| Concorrência de claim | Aprovado |
| Idempotência | Aprovado |
| Multi-instância (simulada) | Aprovado (com limitações documentadas) |
| Isolamento por usuário/organização | Aprovado (nível de serviço/banco) |
| Privacy Guard no histórico/leitura | Aprovado |
| Falha de persistência | Aprovado |
| Governança concorrente | Aprovado |
| Regressão SQLite | Aprovado (88/88) |
| Build backend | Aprovado |
| Build frontend | Aprovado |

## 10. Problemas encontrados

1. Triggers do SQLite não são portáveis para PostgreSQL:
   - Sintaxe `CREATE TRIGGER ... BEGIN SELECT RAISE(ABORT, ...); END;`.
   - Uso de `rowid` na deduplicação de tombstones.
   - Tipos `DATETIME`/`REAL` específicos do SQLite.
2. O schema Prisma usa `provider = "sqlite"`, incompatível com PostgreSQL sem configuração separada.
3. O cliente Prisma gerado para SQLite não pode ser usado diretamente para validar PostgreSQL; era necessário cliente gerado a partir de schema PostgreSQL.
4. A suíte existente usa SQL de trigger específico do SQLite para injeção de falhas; não é reutilizável em PostgreSQL sem adaptação.

## 11. Correções realizadas

1. Criado schema PostgreSQL independente em `backend/prisma/postgresql/schema.prisma` (`provider = "postgresql"`, saída do cliente em `backend/generated/postgresql`).
2. Criada migration inicial PostgreSQL (`20261226164034_init`) com schema completo compatível com PostgreSQL.
3. Criada migration incremental de triggers (`20261226164100_integrity_triggers`) com funções PL/pgSQL equivalentes aos triggers do SQLite.
4. Adicionado `backend/generated/` ao `.gitignore`.
5. Criada suíte PostgreSQL `backend/tests/stage09.postgresql.test.mjs` (20 testes, autocontida: gera cliente e aplica migrações em banco vazio).
6. Criado worker independente `backend/tests/workers/stage09.pg-worker.mjs` para simular instâncias separadas.
7. Schema e migrations SQLite permanecem inalterados.

## 12. Arquivos modificados

- `.gitignore` (ignorar `backend/generated/`).
- `backend/prisma/postgresql/schema.prisma` (novo).
- `backend/prisma/postgresql/migrations/20261226164034_init/migration.sql` (novo).
- `backend/prisma/postgresql/migrations/20261226164100_integrity_triggers/migration.sql` (novo).
- `backend/prisma/postgresql/migrations/migration_lock.toml` (novo).
- `backend/tests/stage09.postgresql.test.mjs` (novo).
- `backend/tests/workers/stage09.pg-worker.mjs` (novo).
- `relatorios/tributai/09-homologacao-postgresql-local.md` (novo).
- `docs/OPERACAO-SEGURANCA.md` (atualizado).

## 13. Testes de concorrência

- Claim atômico com dois clientes independentes (`Promise.all` de `updateMany` condicionado): exatamente um vence, o outro não altera o registro.
- Governança: duas aprovações concorrentes resultam em uma única transição (uma sucesso, uma rejeição por concorrência).
- Idempotência: repetição de `processRequest` não duplica tombstone (contagem permanece 1).
- Todos executados contra PostgreSQL real, com conexões independentes.

## 14. Testes de multi-instância

- Simulação 1: dois `PrismaClient` independentes no mesmo banco, executando `DeletionService` em paralelo (`Promise.allSettled`): um conclui, o outro recebe conflito; estado final consistente (completed, 1 tombstone, recurso removido).
- Simulação 2: dois processos Node independentes (`backend/tests/workers/stage09.pg-worker.mjs`) conectados ao mesmo PostgreSQL, processando a mesma solicitação de exclusão: pelo menos um conclui; estado final consistente.
- Limitação: não foram executados dois servidores HTTP NestJS completos contra PostgreSQL, porque o backend de produção usa o cliente Prisma gerado para SQLite. A simulação foi feita no nível de serviço/banco, sem alterar a arquitetura de produção.

## 15. Testes de isolamento

- Memória pessoal: usuário B não vê memória do usuário A (`listUserMemories`).
- RAG: documentos da organização B não aparecem em busca com escopo da organização A.
- Chat: histórico de conversa vinculada à organização 1 não vaza para organização 2; `orgId` da conversa prevalece sobre o DTO.
- Privacy Guard: CPF, CNPJ, e-mail, telefone, cartão e RG mascarados em nova mensagem, em histórico antigo e em leitura (`listConversations`/`getConversation`); papel e ordem preservados; registro antigo permanece no banco (máscara apenas em memória/leitura).

## 16. Testes de recuperação

- Lease abandonado: solicitação marcada como `processing` com `processingStartedAt` antigo é recuperada por retry e concluída.
- Transação: falha intermediária em `$transaction` não persiste estado parcial.
- Falha de persistência: erro em `message.createMany` é sinalizado com `persisted: false`, a resposta ainda é devolvida e nenhum histórico parcial é gravado.
- Injeção de falha via trigger PostgreSQL: falha de expurgo é registrada como `failed` com `lastError` sanitizado; retry após remoção do trigger conclui.

## 17. Limitações encontradas

- O backend de produção permanece em SQLite (`provider = "sqlite"`); a validação PostgreSQL foi feita com configuração independente, sem substituir o ambiente SQLite.
- Testes HTTP de ponta a ponta (servidor NestJS completo) não foram executados contra PostgreSQL; a validação ocorreu no nível de serviço/banco com o cliente PostgreSQL gerado.
- Multi-instância foi simulada por processos/serviços independentes, não por duas instâncias completas do backend HTTP.
- Ollama e benchmarks de modelo não foram validados (modelo indisponível no ambiente).
- Decisões jurídicas J-01 a J-11 e conformidade LGPD permanecem pendentes; conformidade LGPD não é declarada.
- PostgreSQL em produção/VPS não foi testado; esta etapa é apenas local.

## 18. Evidências técnicas

- PostgreSQL: `127.0.0.1:55432 - aceitando conexões` (`pg_isready`).
- `SELECT version()`: PostgreSQL 17.5.
- `prisma migrate deploy` (banco vazio): 2 migrações aplicadas com sucesso.
- `prisma migrate status`: "Database schema is up to date!".
- `prisma migrate deploy` (banco já migrado): "No pending migrations to apply."
- Tabelas no schema `public`: 23.
- Triggers de integridade: 6.
- Testes SQLite: 88/88 passando.
- Testes PostgreSQL: 20/20 passando.
- Build backend: OK.
- Build frontend: OK (15 páginas).

## 19. Resultado final

Status: **Aprovado com ressalvas**.

Compatibilidade PostgreSQL comprovada (schema, migrations, triggers, constraints, transações, Prisma generate). Concorrência e idempotência comprovadas no nível de serviço/banco. Multi-instância comprovada por simulação (processos independentes), não por instâncias HTTP completas. Funcionalidades não testadas contra PostgreSQL: HTTP de ponta a ponta e carga. Riscos remanescentes: migração futura do backend para PostgreSQL exigirá troca do provider e validação completa de HTTP/multi-instância; decisão de adotar PostgreSQL em produção ainda depende de homologação no VPS.

## 20. Pendências para homologação no VPS

- Validar PostgreSQL 17 na infraestrutura de referência (4 vCPU/8 GB).
- Executar testes HTTP de ponta a ponta contra PostgreSQL.
- Validar duas instâncias completas do backend HTTP contra o mesmo PostgreSQL.
- Medir carga/concorrência e tempos de resposta.
- Decidir a adoção de PostgreSQL em produção (atualmente SQLite).
- Resolver decisões jurídicas J-01 a J-11 e LGPD (conformidade não declarada).
- Validar telas novas em navegador e benchmarks do Ollama.

## Atualização do documento de operação

`docs/OPERACAO-SEGURANCA.md` deve ser atualizado para registrar que a homologação PostgreSQL local foi executada (20 testes passando, 2 migrações, triggers equivalentes) e que a produção permanece em SQLite.
JS