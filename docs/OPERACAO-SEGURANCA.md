# TributAI — Operação, Segurança e Governança

Documento operacional consolidado. Ele separa o que está **implementado e testado em SQLite**, o que está **parcialmente validado** e o que está **bloqueado ou pendente**. Conformidade LGPD **não** é declarada neste documento.

## 1. Arquitetura

- **Backend:** NestJS 11 + Prisma 6.19.3 + SQLite (`backend/`).
- **Frontend:** Next.js 14 + TypeScript (`frontend/`).
- **IA local:** Ollama (`qwen2.5:*`, embeddings opcionais com `nomic-embed-text`); sem APIs pagas.
- **Módulos:** Auth, Organizations, Memory, Audit, Deletion, Llm, Rag, Privacy, Governance, Documents, Admin, Updates, Backup, Health.
- **Implantação:** `install.sh`, systemd, Nginx, Certbot (`deploy/`, `scripts/`, `docs/INSTALACAO.md`).

Fluxo RAG: documentos e links (com proteção SSRF) passam pelo Privacy Guard, são divididos em trechos e indexados; a busca é lexical BM25 em português com embeddings opcionais. Sem organização selecionada na conversa, somente documentos globais são usados. A conversa vinculada a uma organização usa os documentos dessa organização e os globais.

## 2. Variáveis de ambiente

| Variável | Padrão / regra | Uso |
|---|---|---|
| `DATABASE_URL` | obrigatória | conexão SQLite do Prisma |
| `NODE_ENV` | — | em `production` exige chaves de exclusão válidas |
| `HOST` / `PORT` | `127.0.0.1` / `3001` | bind do backend |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | endpoint do Ollama |
| `OLLAMA_MODEL` | `qwen2.5:3b` | modelo de chat |
| `OLLAMA_EMBED_MODEL` | `nomic-embed-text` (instalador) | modelo de embeddings; vazio desativa a busca semântica |
| `LLM_PROVIDER` | `ollama` | provedor de IA: `ollama` ou `openai` (compatível com OpenAI) |
| `LLM_API_BASE_URL` | `https://api.openai.com/v1` | endpoint do provedor compatível com OpenAI |
| `LLM_API_KEY` | vazio | chave do provedor compatível com OpenAI |
| `LLM_MODEL` | `OLLAMA_MODEL` | modelo de chat no provedor `openai` |
| `LLM_FAST_MODEL` | `OLLAMA_MODEL` | modelo rápido (opcional) |
| `LLM_EMBED_PROVIDER` | `ollama` | com `LLM_PROVIDER=openai`, use `openai` para embeddings no mesmo provedor |
| `WEB_SEARCH_ENABLED` | `true` | ativa pesquisa automática na internet quando a base não tem a resposta |
| `WEB_SEARCH_MAX_RESULTS` | `4` (1-8) | número máximo de fontes externas |
| `WEB_SEARCH_PAGE_CHARS` | `2500` | caracteres lidos por página externa |
| `SEARXNG_URL` | vazio | instância SearXNG própria (opcional) |
| `BRAVE_SEARCH_API_KEY` | vazio | chave Brave Search (opcional) |
| `TAVILY_API_KEY` | vazio | chave Tavily (opcional) |
| `AI_CREDENTIALS_KEY` | 64 hex (gerada pelo instalador) | chave AES-256-GCM para criptografar as API Keys da central de IA em repouso; obrigatória para cadastrar provedores |
| `RAG_TOP_K` | `6` (1-12) | quantidade máxima de trechos recuperados por pergunta (seleção variável por orçamento de contexto) |

## Central de provedores e APIs de IA

- A central administrativa (`/ia`, endpoints `/api/admin/ai/*`) é restrita a `SUPER_ADMIN`.
- As API Keys são gravadas apenas criptografadas (`apiKeyCiphertext`, AES-256-GCM com `AI_CREDENTIALS_KEY`). As respostas exibem apenas o sufixo (`apiKeyLast4`) e nunca devolvem a chave completa.
- Logs de consumo, erros e auditoria não guardam chaves; mensagens de erro passam por sanitização antes de serem salvas.
- Sem configuração na central, o sistema continua usando os provedores das variáveis de ambiente (`LLM_PROVIDER`, `OLLAMA_*`, `WEB_SEARCH_*`). Ao configurar uma ferramenta na central, ela passa a valer imediatamente no chat, inclusive em fallback e limite de consumo.
- Provedores desativados não recebem chamadas; o orquestrador usa o provedor alternativo/fallback configurado.
- Endpoints de provedores externos exigem HTTPS; HTTP e loopback são aceitos somente para Ollama local. URLs com credenciais, query ou fragmento são rejeitadas. Antes de conectar, todos os endereços DNS são verificados e a conexão usa um endereço público fixado; redirecionamentos são bloqueados. Configure apenas endpoints confiáveis.
- Fechar/cancelar o streaming propaga o cancelamento até a requisição ativa do modelo; o fallback não reinicia a chamada cancelada.

## Decisão do chat e lacunas de conhecimento

- O roteador classifica conversa social, pergunta geral, assunto tributário, operação/produto e pesquisa atual. Mensagens sociais respondem diretamente sem RAG ou busca web; perguntas que pedem código fiscal sem descrever produto/operação e mensagens vazias pedem esclarecimento.
- Assuntos tributários tentam comparar evidência da base interna e da web quando ambas estão disponíveis. Pesquisas de legislação vigente/atual priorizam fontes externas e comparam com a base quando o assunto é tributário; nenhuma fonte disponível continua permitindo resposta geral prudente.
- A resposta híbrida diferencia citações internas (`[1]`) e externas (`[W1]`) e registra separadamente as fontes e o modo no chat. Scores são rótulos de relevância da recuperação, não probabilidades de correção.
- Lacunas só geram proposta após três ocorrências da mesma pergunta normalizada no mesmo escopo e cooldown de 30 dias. A pergunta é armazenada como HMAC, não em texto claro na tabela de sinais; sinais antigos são removidos após 90 dias. A proposta resultante continua sujeita a revisão humana e não é publicada automaticamente. Se `AI_CREDENTIALS_KEY` não estiver disponível, essa detecção fica desativada e é registrada no log.
| `LLM_MAX_CONCURRENCY` | `2` (mín. 1) | semáforo LLM |
| `LLM_MAX_QUEUE` | `10` (mín. 0) | fila do semáforo LLM |
| `LLM_TIMEOUT_MS` | `60000` generate / `240000` chat | timeout do modelo |
| `LLM_EMBED_TIMEOUT_MS` | `30000` | timeout de embeddings |
| `DELETION_HMAC_KEY` | mín. 32 caracteres; obrigatória em produção | pseudonimização do sujeito |
| `DELETION_ACTIVE_KEY_VERSION` | `hmac-sha256-v1` | versão ativa da chave HMAC |
| `DELETION_HMAC_KEY_<VERSION>` | opcional | keyring para rotação HMAC |
| `DELETION_ENCRYPTION_KEY` | mín. 32 caracteres; obrigatória em produção | criptografia de `subjectRef` (AES-256-GCM) |
| `DELETION_ACTIVE_ENCRYPTION_KEY_VERSION` | `aes-256-gcm-v1` | versão ativa da chave de criptografia |
| `DELETION_ENCRYPTION_KEY_<VERSION>` | opcional | keyring para rotação de criptografia |
| `SESSION_TTL_HOURS` / `SESSION_IDLE_MINUTES` | `8` / `60` | sessão |
| `LINK_MAX_PAGES` / `LINK_MAX_CHARS` / `LINK_PAGE_CHARS` | `18` / `150000` / `12000` | leitura de links |
| `TRIBUTAI_DB_CLIENT` | `sqlite` (padrão e produção) | `postgresql` apenas com `NODE_ENV=test` e `TRIBUTAI_PG_TEST=1`; recusado em `development`, `staging` e `production`; usa o cliente gerado em `generated/postgresql` |
| `TRIBUTAI_PG_TEST` | `1` apenas em testes PostgreSQL | habilita a suíte PostgreSQL |
| `PG_TEST_ALLOWED_HOSTS` | obrigatória em testes PostgreSQL | lista explícita, separada por vírgula, de hosts/IPs autorizados a operações destrutivas de teste (ex.: `127.0.0.1,localhost`); sem curinga |
| `PG_TEST_ADMIN_URL` | obrigatória para criar/dropar banco de teste | conexão de manutenção ao banco `postgres` (mesmo servidor de `DATABASE_URL`) |
| `DATABASE_URL` | obrigatória | conexão Prisma; em testes PostgreSQL aponta para banco com marcador explícito de teste |

Valores inteiros malformados de LLM caem no padrão com aviso de log e nunca são aceitos parcialmente. Chave de versão declarada e ausente no keyring causa falha explícita (fail-closed), sem fallback silencioso para a chave ativa.

## 3. Banco de dados e migrações

- SQLite via Prisma; migrações em `backend/prisma/migrations/` (12 migrações; a mais recente adiciona lease/token e unicidade de tombstone).
- Aplicar: `cd backend && npx prisma migrate deploy`.
- Triggers SQLite tornam `AuditEvent` append-only e garantem consistência de `MemoryVersion`/`MemorySource`.
- O schema de produção permanece SQLite (`provider = "sqlite"`). A homologação PostgreSQL local foi executada com configuração independente (`backend/prisma/postgresql/`): 2 migrações aplicadas em banco vazio, triggers equivalentes em PL/pgSQL, 20 testes PostgreSQL aprovados (schema, constraints, transações, concorrência, idempotência, multi-instância simulada, isolamento, privacidade, recuperação).
- A suíte PostgreSQL não usa caminhos, portas, credenciais ou nomes de banco fixos: usa `TRIBUTAI_PG_TEST`, `DATABASE_URL`, `PG_TEST_ADMIN_URL` e `PG_TEST_ALLOWED_HOSTS`. Antes de qualquer `DROP DATABASE`, a configuração é revalidada: o banco de destino precisa de marcador explícito de teste (ex.: `tributai_pg_test`), nomes de produção são recusados, `NODE_ENV=production` é recusado, o banco de manutenção precisa estar no mesmo host/porta e **os hosts de `DATABASE_URL` e `PG_TEST_ADMIN_URL` precisam constar explicitamente de `PG_TEST_ALLOWED_HOSTS`**. O sufixo `_test` não autoriza nenhum servidor por si só. Hostnames com rótulo de produção (`prod`, `production`, `producao`, `prd`, `live`) são recusados mesmo que estejam na lista; curingas e portas na lista são inválidos. Sem `PG_TEST_ALLOWED_HOSTS` ou sem `PG_TEST_ADMIN_URL`, nenhuma operação destrutiva é executada.
- Comandos PostgreSQL (funcionam em Windows, Linux e Docker local):
  1. `cd backend && npx prisma generate --schema prisma/postgresql/schema.prisma`
  2. `TRIBUTAI_PG_TEST=1 PG_TEST_ALLOWED_HOSTS=127.0.0.1,localhost DATABASE_URL=... PG_TEST_ADMIN_URL=... node scripts/pg-create-test-db.mjs` (cria o banco de teste)
  3. `DATABASE_URL=... npx prisma migrate deploy --schema prisma/postgresql/schema.prisma`
  4. `TRIBUTAI_PG_TEST=1 PG_TEST_ALLOWED_HOSTS=127.0.0.1,localhost DATABASE_URL=... PG_TEST_ADMIN_URL=... node scripts/run-pg-tests.mjs` (falha se algum teste PostgreSQL for ignorado)
  5. `TRIBUTAI_PG_TEST=1 NODE_ENV=test PG_TEST_ALLOWED_HOSTS=127.0.0.1,localhost DATABASE_URL=... PG_TEST_ADMIN_URL=... node scripts/run-pg-http-tests.mjs` (homologação HTTP com duas instâncias reais do backend; exige `PG_TEST_ADMIN_URL`, recria o banco isolado e falha se algum teste for ignorado)
- Homologação HTTP PostgreSQL: o backend usa `TRIBUTAI_DB_CLIENT=postgresql` somente fora de produção, com o cliente gerado em `generated/postgresql`; o padrão e a produção continuam em SQLite. A suíte `stage09.http.postgresql.test.mjs` sobe duas instâncias reais de `dist/main.js` em portas independentes sobre o mesmo banco e valida autenticação, isolamento, governança, auditoria, exclusão, tombstones, concorrência, recuperação, reinicialização, migrations, triggers e logs sem dados sensíveis. O banco isolado é recriado via `PG_TEST_ADMIN_URL` após revalidação de segurança e removido ao final.
- PostgreSQL em produção/VPS ainda não foi validado.

## 4. Criptografia e gestão de chaves

- Chaves HMAC e de criptografia são independentes; mínimo de 32 caracteres; em produção o backend falha ao iniciar sem elas.
- `subjectRef` usa AES-256-GCM com IV e tag de autenticação; `subjectHash` usa HMAC-SHA256 com versão declarada.
- **Backup e recuperação (procedimento operacional, sem segredos no Git):**
  1. Guarde `DELETION_HMAC_KEY*` e `DELETION_ENCRYPTION_KEY*` em cofre de segredos separado do banco e dos backups.
  2. O backup de operação (`scripts/backup.sh`) inclui configuração; trate o arquivo como material sensível (permissão 600, acesso restrito).
  3. Para restaurar, reponha o banco e o keyring correspondente à mesma versão/data. Sem a chave de uma versão declarada, solicitações antigas com aquela versão não podem ser processadas nem validadas (fail-closed) — esse é o comportamento esperado.
  4. Rotação: adicione a nova chave como `DELETION_*_KEY_<VERSAO>`, troque a versão ativa, mantenha a chave antiga no keyring até o esgotamento das solicitações antigas e então remova-a.
- Nunca registre chaves em logs, relatórios ou commits.

## 5. Segurança e governança

- Sessão por cookie `HttpOnly`/`SameSite=Lax`/`Secure` em HTTPS; bcrypt custo 12; bloqueio após 5 falhas, limite de 20 logins/IP/5 min; troca obrigatória de senha; aceite obrigatório dos termos.
- Verificação de origem em métodos de alteração; cabeçalhos de segurança; `Cache-Control: no-store` em `/api/auth` e `/api/admin`.
- Autorização no backend em todos os endpoints; isolamento por `userId`/`organizationId`; ADMIN de organização não acessa memória pessoal de terceiros.
- Listagens só incluem organizações ativas. ADMIN de organização pode listar e remover memberships do próprio escopo; o backend impede remover o último ADMIN ativo e registra a remoção na auditoria.
- Privacy Guard mascara CPF, CNPJ, e-mail, telefone, cartão e RG em documentos e nas mensagens/respostas do chat antes de enviar ao modelo e persistir. O histórico carregado do banco também é mascarado em memória antes do RAG/modelo, preservando papel e ordem.
- **Histórico antigo e retenção:** mensagens gravadas antes do Privacy Guard podem conter dados pessoais em claro no banco. Elas são mascaradas na leitura (contexto do modelo e endpoints `GET /chat/conversations` e `GET /chat/conversations/:id`) e **não são apagadas automaticamente do banco**; a eliminação depende de solicitação de exclusão. Falha ao persistir mensagens é registrada em log sem conteúdo sensível e a resposta retorna `persisted: false`.
- Prompt do RAG restringe a resposta aos trechos, cita fontes e instrui a tratar os trechos como dados (defesa em profundidade contra prompt injection). Testes verificam a estrutura do prompt; a resistência do modelo não é garantida por si só.
- Exclusão: solicitação → autorização → claim atômico com token/lease de 5 min → expurgo + verificação + tombstone único + conclusão na mesma transação; retry seguro; falhas técnicas pré-claim e pós-claim persistidas condicionalmente; erros de controle (403/404/409) não são convertidos em falha técnica.
- Governança: rascunho → submissão → revisão independente → aprovação → publicação; transições condicionais contra concorrência; membership revalidada na transação; rascunhos não visíveis a usuários comuns.
- Interfaces frontend: `/governanca` (drafts, submissão, aprovação, rejeição, publicação, arquivamento), `/auditoria` (solicitações de exclusão, reprocessamento e eventos), `/memoria` (memória pessoal e organizacional), chat com seleção de organização (trocar a organização inicia nova conversa).

## 6. Operação, logs e diagnóstico

- Logs do backend via `journalctl -u tributai-backend`; instalação em `/opt/tributai/logs/install.log`.
- `scripts/diagnose.sh` verifica serviços, API, banco, Ollama, backup e HTTPS.
- Falhas de banco que impeçam persistir a própria falha de exclusão ficam apenas em log; o estado anterior permanece e a recuperação ocorre por retry ou pelo lease de 5 minutos.
- Se o Ollama estiver indisponível, o chat retorna mensagem de erro de comunicação e o backend continua ativo; sem trechos relevantes, o chat não chama o modelo e informa ausência de informação.

## 7. CI e testes

- Workflow: `.github/workflows/ci.yml` com três jobs: backend SQLite (`npm ci`, `prisma generate`, build, `npm test`), backend PostgreSQL 17 (service container `postgres:17`, criação de banco exclusivo, `prisma migrate deploy` e `status`, 20 testes via `scripts/run-pg-tests.mjs` e homologação HTTP multi-instância via `scripts/run-pg-http-tests.mjs`) e frontend (`npm ci`, build).
- O job PostgreSQL falha se `TRIBUTAI_PG_TEST=1` não executar os testes (os runners verificam `skipped=0`, `fail=0` e mínimo de 20 aprovados no banco; no HTTP são 25 testes, incluindo cenários de SIGKILL e recuperação).
- Suíte backend: `cd backend && npm test` sobre `dist/` compilado e SQLite temporário real (migrações aplicadas), com injeção determinística de falhas por Proxy/trigger.
- Build frontend: `cd frontend && npm run build`.
- O workflow de CI foi executado no GitHub Actions (run `51971619601`, SHA `e9217844a781d6ac9973e2d89839cad90b7a2767`) com os jobs Backend e Frontend verdes.
- Os arquivos de teste usam banco SQLite temporário próprio (`mkdtempSync(tmpdir())`) com migrações aplicadas e cleanup; não dependem de caminho global nem de ordem de execução.

## 8. Classificação de estado

| Item | Estado |
|---|---|
| Backend autenticação/autorização/isolamento | Implementado e testado (SQLite) |
| Memória pessoal/organizacional e versionamento | Implementado e testado (SQLite) |
| Governança de conhecimento (backend + frontend) | Implementado e testado (SQLite); frontend buildado |
| Exclusão, tombstones, lease e falhas | Implementado e testado (SQLite) |
| Privacy Guard e prompt injection (estrutura do prompt) | Implementado e testado (unitário/HTTP) |
| Rotação/fail-closed de chaves | Implementado e testado (unitário/HTTP) |
| Banco novo e banco existente | Validação SQLite executada |
| PostgreSQL 17 (homologação local e CI) | Schema PostgreSQL independente; 20 testes de banco/serviço e 25 testes HTTP com duas instâncias reais aprovados (inclui SIGKILL) | APROVADO COM RESSALVAS (VPS, carga e Ollama não validados) |
| Ollama com `qwen2.5:3b` / benchmarks | **Bloqueado** (modelo não disponível; não medido) |
| CI em GitHub Actions | Executado com sucesso (Backend e Frontend verdes) |
| LGPD / decisões J-01 a J-11 | **Pendente de decisão jurídica/empresarial**; conformidade não declarada |
