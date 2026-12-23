# Auditoria Comparativa de Frameworks e Agentes de IA — Projetos de Referência (Etapa 02)

- **Data da consulta e da auditoria:** 2026-12-23
- **Repositório do TributAI:** `https://github.com/gorinformaticadev/PluggorTubutario`
- **Branch de trabalho:** `audit/tributai-etapa-02` (criada a partir de `audit/tributai-etapa-01`, commit `294c239c34eb3efed910aab4d1db62c564a3c3e0`)
- **Relatório da Etapa 01 (referência):** `relatorios/tributai/01-auditoria-tecnica-atual.md`
- **Escopo:** investigação somente leitura de projetos open-source candidatos a núcleo de agente, memória, aprendizado, skills ou RAG, com análise de compatibilidade com o TributAI (NestJS + Next.js + SQLite + Ollama + VPS Linux 4 vCPU / 8 GB RAM).
- **Alteração produzida por esta etapa:** apenas este relatório. Nenhum código, dependência, banco ou configuração do TributAI foi alterado.

### Legenda de classificação da evidência

| Etiqueta | Significado |
|---|---|
| **FATO** | Observado diretamente em código-fonte, manifesto, arquivo de licença, API oficial do GitHub/npm ou no clone local na data da consulta. |
| **EVIDÊNCIA DOCUMENTAL** | Consta na documentação oficial do projeto; pode divergir da implementação. |
| **ALEGAÇÃO** | Afirmação do próprio projeto (README/site/benchmark divulgado) não reproduzida nesta auditoria. |
| **INFERÊNCIA** | Conclusão técnica derivada de fatos observados. |
| **NÃO ENCONTRADO** | Buscado no escopo examinado e ausente. |
| **NÃO COMPROVADO** | Não foi possível confirmar sem teste controlado ou consulta mais profunda. |

> **Convenção de referências:** para os projetos externos, os caminhos de arquivo citados (ex.: `pyproject.toml`, `packages/memory/package.json`) referem-se ao clone raso feito em 2026-12-23 nos commits indicados na Seção 2. Para o TributAI, referências como `rag.service.ts:240` seguem a Seção 5 do relatório da Etapa 01 (`backend/src/rag/rag.service.ts`).

---

## 1. Resumo executivo

Esta auditoria avaliou **3 projetos obrigatórios** e **6 alternativas** com vantagem técnica relevante, além de **2 projetos triados e não selecionados**. Todos os dados de manutenção foram coletados em 2026-12-23.

**Principais descobertas**

1. **Os três projetos obrigatórios não são equivalentes.**
   - `NousResearch/hermes-agent` é um **agente pessoal autônomo de propósito geral** (CLI, gateway de mensagens, API OpenAI-compatível), com 70+ ferramentas, execução de comandos no host, skills em `SKILL.md` e memória pessoal. Não é uma base de conhecimento tributário nem um framework multi-usuário. Licença MIT.
   - `amosblomqvist/learnharness` é um **harness de ensino/aprendizagem** (Next.js + Electron, monousuário) com grafo de conhecimento sobre o que o aluno entende, ledger de eventos e extração contínua em background. Licença **AGPL-3.0-only**, criada em 2026-10-16, altamente dependente de um único mantenedor (79,5% dos commits). Não deve ser incorporada ao produto sem avaliação jurídica.
   - `pcedison/openmausbot` é um **fork desatualizado** de `milind-soni/OpenMausBot`: o fork não recebe commits desde 2026-09-15, não tem releases e tem 0 estrelas; o projeto original está ativo (v0.1.215 em 2026-12-23, 33.177 estrelas). O OpenMausBot é um app desktop Electron + harness local que orquestra CLIs externos (`claude`, `codex`, `grok`) e VMs/desktops, com memória em arquivos Markdown, skills em `SKILL.md` com aprovação e modelo de aprovação de ferramentas. Licença Apache-2.0 com exceção `enterprise/` source-available.

2. **Nenhum dos três obrigatórios é o melhor candidato a núcleo do TributAI.** O Hermes traz acesso a shell e arquivos por padrão (risco alto no VPS do TributAI) e não possui base de conhecimento/RAG documental; o LearnHarness tem licença AGPL e domínio pedagógico; o OpenMausBot depende de CLIs/assinaturas de terceiros, Electron e VMs, e o fork indicado está parado.

3. **Melhor candidato a núcleo de agente: `mastra-ai/mastra` (Alternativa C — híbrida).** É um framework TypeScript (Apache-2.0, com `ee/` licenciado à parte), Node `>=22.13.0`, executável no próprio processo NestJS, com adaptador NestJS (`@mastra/nestjs`, ainda **alpha**), armazenamento **libSQL/SQLite em arquivo**, vetor local libSQL, suporte a **Ollama** via `ollama-ai-provider-v2`, memória estruturada, RAG (chunking, embeddings, rerank), workflows com suspensão/aprovação humana, MCP e evals. Não exige PostgreSQL, Redis nem Docker. A versão do TributAI em produção é Node 22.24.0, compatível.

4. **Referências por dimensão:**
   - **Memória:** `mem0ai/mem0` como referência de deduplicação, atualização, histórico e níveis usuário/sessão/agente; `@mastra/memory` para implementação (working memory, semantic recall, observational memory, threads multi-usuário).
   - **Aprendizado:** `learnharness` como referência de desenho (ledger de eventos, extração contínua em background com checkpoints, modelo de compreensão inferido); `hermes-agent` como referência de criação autônoma de skills e curadoria.
   - **Skills:** `hermes-agent` (SKILL.md, hub, disclosure progressivo, curadoria); o formato `SKILL.md` também é adotado por Letta Code e OpenMausBot.
   - **Manutenção:** `langchain-ai/langgraph` (1.x estável, releases a cada poucos dias, menor concentração no topo: 24,0% no maior contribuidor) e `mastra` (releases semanais, 486 issues abertas, empresa mantenedora).
   - **Segurança (controles implementados):** OpenMausBot (upstream), com broker de permissões, aprovação em níveis, pareamento de sessão e isolamento por VM/container. O Hermes tem o **modelo de ameaças mais bem documentado**, mas admite que apenas o isolamento do SO é fronteira de segurança.
   - **Melhor alternativa para a infraestrutura do TributAI:** Mastra em processo, atrás de interfaces próprias, com o conhecimento tributário permanecendo no SQLite do TributAI.

5. **Licenciamento é um filtro decisivo.** LearnHarness é AGPL-3.0-only (obrigações fortes em uso por rede). Mastra e OpenMausBot têm carve-out corporativo (`ee/` e `enterprise/`). MIT (Hermes, LightRAG, LangGraph) e Apache-2.0 (Letta, Mem0, Cognee) são mais simples, mas exigem revisão de dependências e marcas. Nenhuma conclusão jurídica definitiva é dada aqui.

6. **Riscos que impedem adoção direta dos obrigatórios como núcleo:** acesso a shell/arquivos no mesmo usuário do SO (Hermes, LearnHarness, OpenMausBot, Letta), memória pessoal editada pelo próprio agente sem aprovação humana, persistência obrigatória de conversas em vários deles, ausência de RAG documental em Hermes/LearnHarness/OpenMausBot e requisitos de modelos maiores (tool calling / extração JSON) que pressionam a VPS de 8 GB sem swap.

7. **Estratégia recomendada:** **Alternativa C (híbrida)** — adotar Mastra apenas para o mecanismo genérico de agente/ferramentas/workflow/memória, mantendo no TributAI: banco SQLite e modelo de conhecimento aprovado, pipeline de ingestão, governança (rascunho → revisão → aprovado/obsoleto), privacidade, autenticação/RBAC, política de conversas transitórias e interface anti-corrupção. Aplicar padrões seletivos dos outros projetos (Alternativa D) sem copiar código incompatível com licença. Validar em prova de conceito na Etapa 03 (Seção 18).

---

## 2. Metodologia

### 2.1 Estratégia de coleta

1. **Leitura integral do relatório da Etapa 01** (`relatorios/tributai/01-auditoria-tecnica-atual.md`, 845 linhas) para extrair os requisitos e limitações do TributAI.
2. **Clone raso (`git clone --depth 1`) dos três projetos obrigatórios** para pasta temporária fora do repositório, com inspeção direta de código, manifestos, licenças, testes, CI e documentação:
   - `NousResearch/hermes-agent` — commit `daade848aa69a257e4f646d5cb1ff6a27c408441` (2026-12-23), versão em `pyproject.toml` `1.0.6`.
   - `amosblomqvist/learnharness` — commit `0f4252e283bce5b37b1f91fe8e6f505287e307d5` (2026-12-21), versão `0.9.3`.
   - `pcedison/openmausbot` — commit `0101f1c29407ee77298d787536363c987ad429e2` (2026-09-16), versão `0.1.81`; confirmado como fork de `milind-soni/OpenMausBot` via API do GitHub.
3. **Coleta de metadados oficiais** via API REST do GitHub em 2026-12-23: estrelas, forks, issues, PRs, contribuidores, releases, participação semanal, saúde comunitária e avisos de segurança.
4. **Clones rasos/consultas diretas** às alternativas selecionadas e leitura de manifestos, licenças, árvores de arquivos e documentação oficial via `raw.githubusercontent.com` e registro npm:
   - `mastra-ai/mastra` (commit/árvore de `main` em 2026-12-23; npm `@mastra/*` 1.91.0/1.45.0/1.35.1/0.3.8).
   - `letta-ai/letta` e `letta-ai/letta-code` (npm `@letta-ai/letta-code` 0.34.117).
   - `mem0ai/mem0` (npm `mem0ai` 3.3.1; PyPI `mem0ai` 2.2.1).
   - `HKUDS/LightRAG` (v1.5.8/v1.5.9rc2).
   - `topoteretes/cognee` (v1.6.18).
   - `langchain-ai/langgraph` (1.3.6; npm `@langchain/langgraph` 1.8.2 e `@langchain/langgraph-checkpoint-sqlite` 1.1.1).
5. **Triagem de projetos adicionais**: `run-llama/llama_index` e `open-webui/open-webui` tiveram metadados coletados, mas não foram analisados em profundidade (motivos na Seção 3.3). `vectorize-io/hindsight` retornou redirecionamento no endpoint consultado e não foi investigado.

### 2.2 O que não foi feito (limitações)

- **Nenhum projeto foi instalado nem executado.** Não há medições de RAM, CPU, latência ou armazenamento dos candidatos fora do que os próprios projetos documentam ou do que foi observado em metadados.
- **Não foram executadas suítes de teste, builds ou PoCs** dos projetos externos.
- **Não foram consultados issues, PRs e discussions individualmente** para avaliar tempo de resposta; foram coletadas apenas contagens e datas agregadas. "Tempo de resposta a problemas" é tratado como **Não comprovado**.
- **Não foram feitas auditorias de segurança de código** dos candidatos; conclusões de segurança se limitam a políticas, documentação, arquitetura observada e metadados de avisos.
- **Não foi consultado o histórico completo de commits** dos clones rasos; frequência e concentração vieram da API do GitHub (janela de participação de 52 semanas e contribuidores limitados a 100 por página).
- **Contagens de issues/PRs** separam `type:issue` e `type:pr` pela API de busca; o campo `open_issues_count` do repositório inclui PRs e pode diferir.
- **Licenciamento das dependências transitivas** não foi verificado com ferramenta de SBOM; apenas manifestos, arquivos de licença principais, NOTICE e avisos foram lidos.
- **Avaliação jurídica não foi feita**; os pontos que exigem revisão legal estão indicados na Seção 12.

### 2.3 Comandos e fontes de reprodução

- Clones: `git clone --depth 1 https://github.com/<org>/<repo>.git`
- Metadados: `https://api.github.com/repos/<org>/<repo>`, `/releases`, `/contributors`, `/stats/participation`, `/community/profile`, `/security-advisories`, `/git/trees/main?recursive=1`, `https://api.github.com/search/issues?q=repo:<org>/<repo>+type:issue+state:open`.
- npm: `https://registry.npmjs.org/<pacote>/latest`
- Evidências brutas consolidadas no Anexo A.

---

## 3. Projetos analisados

### 3.1 Projetos obrigatórios — finalidade e diferença

| Projeto | Finalidade real | Público-alvo | Modelo de execução | Licença | Repositório indicado |
|---|---|---|---|---|---|
| `NousResearch/hermes-agent` | Agente pessoal autônomo de propósito geral ("self-improving AI agent"): executa tarefas com terminal, arquivos, navegador, web, memória e skills; pode ser usado via CLI, apps desktop/TUI, mensageria ou API OpenAI-compatível. | Pessoa única no próprio computador/servidor. | Processo Python no host + gateway/API server opcionais. | MIT (+ aviso sobre OAuth Google). | `https://github.com/NousResearch/hermes-agent` |
| `amosblomqvist/learnharness` | "Agent harness for learning": mede, planeja, ensina e faz praticar; mantém um grafo de conhecimento sobre o que o aprendiz entende. | Aprendiz individual em desktop/web local. | Next.js + host Electron; servidor Next executa turnos do agente Pi. | **AGPL-3.0-only**. | `https://github.com/amosblomqvist/learnharness` |
| `pcedison/openmausbot` | App de chat local-first com uma equipe de bots-agentes, cada um com memória, skills, computador e apps; orquestra CLIs de agentes de terceiros. | Pessoa/equipe em desktop ou servidor próprio; requer CLIs/contas `claude`, `codex`, `grok`. | Electron + servidor harness local (`127.0.0.1`) + CLIs externos + VMs/cloud. | Apache-2.0 (carve-out `enterprise/`). | Fork desatualizado; upstream `https://github.com/milind-soni/OpenMausBot` |

**Conclusão de finalidade (FATO + INFERÊNCIA):** os três projetos resolvem problemas diferentes — operação pessoal com ferramentas (Hermes), ensino com grafo de aprendizagem (LearnHarness) e orquestração de agentes externos como assistentes (OpenMausBot). Nenhum foi desenhado como plataforma de conhecimento tributário aprovado, multi-usuário, com conversas transitórias.

### 3.2 Alternativas adicionais selecionadas

| Projeto | Categoria | Por que foi incluído (vantagem técnica relevante) | Licença |
|---|---|---|---|
| `mastra-ai/mastra` | Framework de agentes/TS | TypeScript in-process (NestJS), LibSQL/SQLite local, Ollama, memória, RAG, workflows com aprovação, adaptador NestJS. | Apache-2.0 (core) + `ee/` source-available |
| `letta-ai/letta-code` | Agente com auto-memória | Memória em blocos versionada em git (MemFS), skill learning, "dreaming", App Server e SDK TS. | Apache-2.0 |
| `mem0ai/mem0` | Camada de memória | Extração/deduplicação/atualização de memórias com histórico em SQLite, suporte a Ollama, SDK TS e Python. | Apache-2.0 |
| `HKUDS/LightRAG` | RAG com grafo | RAG híbrido grafo+vetor leve com armazenamento em arquivo por padrão (JSON/NanoVectorDB/NetworkX) e binding Ollama. | MIT |
| `topoteretes/cognee` | Memória/conhecimento com grafo | Pipeline de grafo de conhecimento com bancos embutidos (SQLite + LanceDB + Kuzu/Ladybug) e suporte a Ollama. | Apache-2.0 |
| `langchain-ai/langgraph` | Orquestração durável | Execução durável de estado com checkpointer SQLite (Python e JS), interrupções para aprovação humana; baixo acoplamento. | MIT |

### 3.3 Triagem e descartes

| Projeto | Dados (2026-12-23) | Motivo de não inclusão na análise profunda |
|---|---|---|
| `run-llama/llama_index` | MIT; 53.375 estrelas; último push 2026-12-22; 1.874 issues abertas. | Framework amplo de processamento de documentos; pode ser referência futura para parsers, mas não é candidato a núcleo de agente/memória e ampliaria o escopo sem vantagem decisória agora. |
| `open-webui/open-webui` | Licença `NOASSERTION`; 161.829 estrelas; último push 2026-12-23. | É uma plataforma completa de chat/UI, não um componente; licença com restrições adicionais a verificar; não resolve o problema de conhecimento aprovado do TributAI. |
| `vectorize-io/hindsight` | Endpoint retornou redirecionamento. | Não investigado; citação no OpenMausBot registrada como pendência. |

---

## 4. Arquitetura de cada projeto

### 4.1 NousResearch/hermes-agent

**Linguagem e framework (FATO):** Python (`requires-python = ">=3.11,<3.15"` em `pyproject.toml`), dependências diretas fixadas com `==` (política própria de supply chain), `openai==2.54.0`, `httpx`, `rich`, `jinja2`, `firecrawl-anydoc==0.2.5` (extração de PDF/Office/EPUB), entre outras; versão do projeto `1.0.6` no clone, embora a última release pública seja `v1.0.8` (2026-12-20).

**Organização (FATO):** 14.575 arquivos Python, dos quais 10.361 sob `tests/`; diretórios principais: `agent/` (loop, prompt, contexto, memória, adapters de provedores), `tools/` (ferramentas, MCP, browser, code execution), `skills/` e `optional-skills/`, `plugins/`, `persistence/` (backend SQLite), `gateway/` (plataformas de mensagem e API server), `hermes_cli/`, `acp_adapter/`, `approval/`, `terminal_backends/`, `cron/`, `apps/` (desktop/web/docs) e `website/`.

**Componentes principais (FATO):**
- **AIAgent** (`run_agent.py`; loop em `agent/conversation_loop.py` e `agent/turn_*.py`): orquestra provedor, prompt, ferramentas, retries, compressão e persistência.
- **Prompt Builder** (`agent/prompt_builder.py`) e **ContextEngine** plugável (`context_engine.py`, compressor padrão `context_compressor.py`).
- **Tool Registry** (`tools/registry.py`): "70+ tools, 28 toolsets" conforme diagrama de arquitetura oficial (`apps/docs/content/en/developer-guide/architecture.md`).
- **Session Storage**: SQLite + FTS5 (`persistence/sqlite/`), conforme diagrama e código (`persistence/sqlite/_schema_ddl.py`, `conversation/search.py`).
- **Tool Backends**: 7 backends de terminal (local, Docker, SSH, Modal, Daytona, Vercel Sandbox, Singularity/Apptainer por plugin), 5 de browser, 4 de web, MCP dinâmico (`terminal_backends/`, `browser/`, `tools/mcp/`).
- **MemoryManager** (`agent/memory_manager.py`) e **MemoryProvider** (`agent/memory_provider.py`): memória nativa + um provedor externo por vez (ex.: plugin Honcho).
- **Skills**: `SKILL.md` com frontmatter, categorias em `skills/`, hub de instalação por comando/URL e disclosure progressivo (`skills_list()` → `skill_view()`).
- **Gateway/API Server**: `gateway/run.py`, `gateway/platforms/api_server.py` expõem endpoint OpenAI-compatível em `http://127.0.0.1:8642/v1` com `API_SERVER_KEY` (Bearer).
- **Approval**: `approval/` (gate, floors, threat_patterns, yolo, preapproved) e `tools/approval*.py`.

**Modelo de execução (FATO):** processo Python síncrono com threads para trabalhos auxiliares; o loop do agente pode chamar ferramentas em sequência, delegar a subagentes e agendar cron. O terminal padrão executa comandos **diretamente no host** (o próprio `SECURITY.md` afirma que o backend padrão roda no host e que apenas isolamento do SO é fronteira de segurança).

**Persistência (FATO):** SQLite em `HERMES_HOME` para sessões/estado, com FTS5 para busca em histórico; memória nativa em arquivos Markdown (`MEMORY.md`/`USER.md`, conforme `apps/docs/content/en/user-guide/features/honcho.md`, tabela comparativa); demais dados em arquivos de configuração/JSON conforme perfil.

**Gerenciamento de contexto (FATO/EVIDÊNCIA DOCUMENTAL):** `ContextEngine` plugável, compressão de contexto, prompt caching (Anthropic), estimativa de tokens (`agent/model_metadata.py`) e orçamento de contexto por modelo. Não há contagem de tokens dinâmica equivalente ao TributAI neste nível de análise.

**Ollama (FATO/EVIDÊNCIA DOCUMENTAL):** suporte por endpoint OpenAI-compatível do Ollama (`http://localhost:11434/v1`, guia `guides/local-ollama-setup.md`); existe módulo `agent/agent_init_ollama.py`. A tabela oficial de requisitos do guia recomenda 8 GB de RAM mínimos para modelos 3B, 4 núcleos de CPU e 32+ GB para 27B+, e alerta que modelos 3B testados na tabela não suportam tool calling (essencial ao caráter agentic).

**Ferramentas externas e extensibilidade (FATO):** MCP, plugins (`plugin-catalog/`), skills, provedores de memória, hooks, subagentes, ACP, integrações de mensageria e cron. Componentes reaproveitáveis isoladamente: formato de skills, sistema de aprovação, abstração de memory provider e guia de segurança; o loop e o conjunto de ferramentas são fortemente integrados ao processo Python.

```mermaid
flowchart LR
    U[Usuário] --> CLI[CLI / TUI / Desktop]
    U --> GW[Gateway: Telegram, Slack, etc.]
    U --> API[API Server OpenAI-compatível<br/>127.0.0.1:8642]
    CLI --> AG[AIAgent / conversation_loop]
    GW --> AG
    API --> AG
    AG --> PB[Prompt Builder + ContextEngine]
    AG --> PR[Provedores de modelo<br/>inclui Ollama via endpoint]
    AG --> TR[Tool Registry 70+ tools]
    TR --> TERM[Terminal backends<br/>host, Docker, SSH, sandbox...]
    TR --> WEB[Web/Browser/MCP]
    TR --> SK[Skills SKILL.md / hub]
    AG --> MM[MemoryManager]
    MM --> MEM[MEMORY.md / USER.md / provedor externo]
    AG --> DB[(SQLite + FTS5<br/>sessões e estado)]
    AG --> APP[Approval / YOLO / deny rules]
```

### 4.2 amosblomqvist/learnharness

**Linguagem e framework (FATO):** TypeScript (1.207 arquivos `.ts/.tsx`), Next.js `^16.4.6`, React 19, Electron 44, `@earendil-works/pi-agent-core` e `pi-ai` 1.10.0, MCP SDK 1.32.1, `pdfjs-dist`, `sherpa-onnx-node` (STT local), `puppeteer-core`, `zod` 4. `package.json`: `"license": "AGPL-3.0-only"`, `"private": true`.

**Organização (FATO):** `app/` (páginas e rotas HTTP, ex.: `api/chat/route.ts`), `components/` (UI), `src/server/` (composição, admissão de turnos, jobs, stores), `src/agent/` (construção do agente, ferramentas, subagentes, provedores), `src/core/` (contratos, projeções, algoritmos de domínio, grafo), `src/store/` (adaptadores de arquivo), `electron/`, `plugins/`, `skills/`, `tests/` (528 entradas).

**Arquitetura (FATO/EVIDÊNCIA DOCUMENTAL — `docs/architecture.md`):**
- Um **turno de aplicação** constrói um novo `Agent` Pi a partir do histórico salvo; pode fazer várias chamadas ao modelo e executar ferramentas.
- `chat-handler.ts` valida, salva a entrada antes da inferência, reivindica liveness por chat (turno concorrente recebe **409**) e transmite eventos por `GET /api/chats/:id/stream`.
- O registro salvo tem duas projeções: `toLlmMessages` (remove metadados, aplica corte de compactação) e `projectView` (UI).
- **Dados:** `config.ts` define `PATHS` sob `LH_DATA_DIR` ou `data/`: `data/chats/<id>.json` (um JSON por conversa), `data/graph/{nodes,chains,sessions,coverage}.jsonl` (ledgers append-only), `settings.json`, `auth.json`.
- **Plugins:** "trusted local code"; backends executam cooperativamente no servidor Node; frontends na página; "o API de plugins não é sandbox de arquivos/rede nem garantia de isolamento de recursos" (`docs/plugin-architecture.md`).

**Persistência (FATO):** arquivos JSON/JSONL no diretório de dados; não foi encontrado SQLite (busca por `sqlite` em `src/store/*.ts` sem ocorrências). Escritas atômicas (`atomic-write.ts`).

**Contexto e modelos (FATO/EVIDÊNCIA DOCUMENTAL):** modelos definidos por slots (`strong/cheap/vision`) em `settings.json`; sem modelos padrão de fábrica ("BYOK all the way down", `config.ts`). Suporta **um endpoint OpenAI-compatível customizado** com múltiplos modelos, incluindo servidor local; o exemplo de URL é `http://localhost:11434/v1`. Não instala backend, não baixa modelos e **não tem preset Ollama** nem inferência de capacidade por nome (`docs/custom-providers.md`).

**Ollama (FATO):** compatível apenas como endpoint OpenAI-compatible customizado; a menção a "Ollama" no código também aparece no contexto de **busca web hospedada** (`src/core/auth-keys.ts` `OLLAMA_API_KEY` para `ollama.com`), que não é modelo local.

**Ferramentas e extensibilidade (FATO):** arquivos/PDF, pesquisa web, TTS/STT, subagentes em background, plug-ins com API própria (host/APIs), skills `SKILL.md` para consultar o grafo (`skills/learnharness/scripts/graph.py`, `sessions.py`).

```mermaid
flowchart LR
    UI[Browser / Electron] -->|POST /api/chat| H[chat-handler.ts]
    H --> REC[(ChatRecord JSON<br/>data/chats)]
    H --> RUN[Turno do agente<br/>Pi Engine]
    RUN --> MODEL[Modelo: slots strong/cheap/vision<br/>provedor ou endpoint custom]
    RUN --> TOOLS[Ferramentas / subagentes / plugins]
    RUN --> BG[Jobs em background<br/>extração e compactação]
    BG --> G[(Grafo JSONL<br/>nodes, chains, sessions, coverage)]
    REC --> VIEW[projectView → UI]
    G --> VIEW
    TOOLS --> FILES[Arquivos locais / PDF / web]
```

### 4.3 pcedison/openmausbot (fork de milind-soni/OpenMausBot)

**Identidade do repositório (FATO):** API do GitHub indica `"fork": true`, `"parent": "milind-soni/OpenMausBot"`, criado em 2026-09-15, último push 2026-09-15, 0 estrelas, 0 forks, sem releases. O clone tem último commit em 2026-09-16 (`fix(opencode): honor full access in native tool permissions (#1316)`), versão `0.1.81`. O upstream tem último push em 2026-12-23, versão `0.1.215`.

**Linguagem e framework (FATO):** TypeScript estrito, React 19, Electron 43, Vite, `node:sqlite` nativo (Node ≥23.4; o pacote exige Node `>=24`), pnpm 10.33. O servidor é executado com `node --experimental-strip-types server/index.ts`. Dependências relevantes: `@trycua/cua-driver`, `croner`, `zod`, `tar`, `yaml`.

**Organização (FATO):** `server/` (419 entradas no topo; 292 arquivos `*.test.ts`), `server/drivers/` (agentes/CLIs), `server/harness/` (bus/registry), `src/` (UI), `electron/`, `companion/` (API companion default-deny), `cloudflare/` (broker/control-plane), `deploy/` (local, podman), `enterprise/`, `skills/`, `docs/`.

**Componentes e modelo de execução (FATO/EVIDÊNCIA DOCUMENTAL):**
- **Harness local** em `127.0.0.1` (porta padrão 8799) que possui os processos dos agentes; `SECURITY.md`: "The harness server binds 127.0.0.1 only".
- **Bots** rodam sobre CLIs externos: `claude`, `codex`, `grok` e engines ACP customizadas; ou driver `openai-compat` para endpoint local (vLLM/LM Studio/Ollama) com **somente texto/raciocínio, sem tool calls** (`docs/custom-engines.md`).
- **Persistência:** `~/.openmausbot`; transcrições em SQLite `messages.db` via `node:sqlite` com WAL e tabelas `messages`, `thread_state`, `chat_followups`, índices FTS5 (`ensureRecallIndex`, `ensureMemoryIndex`); `bots.json`; workspace por bot com `MEMORY.md`, `memory/<tema>.md`, `memory/log/YYYY-MM-DD.md` (`server/message-db.ts`, `server/store.ts`, `docs/memory.md`).
- **Memória:** `MEMORY.md` (primeiras 200 linhas ou 24 KB entram no system prompt), arquivos de tema sob demanda, logs diários, brief de trabalho recente (até 10 linhas/~350 tokens), `session_search` FTS5, journal de alterações com undo, redação de credenciais, escrita atômica com permissão `0600` (`docs/memory.md`).
- **Skills:** `SKILL.md` (frontmatter YAML), importação entra **desabilitada** com avisos de varredura; `skill_manage` cria proposta sujeita a revisão do usuário ("while review is pending, a create stays inactive and an update leaves the current version unchanged", `server/drivers/agents-proxy.ts:812`); pacotes carregam apenas `SKILL.md` (`docs/verification/team-backups.md:87`).
- **Aprovação e isolamento:** `docs/approval-levels.md`; broker de permissões; computadores em nuvem, VM local via Docker/Podman ou host (com opt-in); `docs/self-hosting.md` alerta que qualquer processo que alcance `127.0.0.1:7999/8799` tem controle total, incluindo o shell dos bots.
- **MCP:** servidor stdio local com ferramentas limitadas; mutações exigem sessão pareada (`docs/mcp-server.md`).
- **Self-hosting:** `npx openmausbot start` com Node 24+; deploy VPS documentado com Docker Compose + Caddy (`docs/deploy-vps.md`).

```mermaid
flowchart LR
    U[UI Electron/Web/Phone] -->|pareado| SRV[Harness local<br/>127.0.0.1:8799]
    SRV --> REG[Registro de bots e threads]
    SRV --> DRV[Drivers de engine]
    DRV --> CLI1[CLI claude / codex / grok<br/>contas do usuário]
    DRV --> ACP[Engines ACP customizadas]
    DRV --> OAI[openai-compat<br/>Ollama etc. sem tools]
    SRV --> DB[(SQLite messages.db<br/>FTS5 recall + memory index)]
    SRV --> MEM[MEMORY.md / memory/ topic / logs]
    SRV --> SK[Skills SKILL.md<br/>com revisão]
    SRV --> VM[VMs/cloud computers<br/>Docker/Podman]
    SRV --> AP[Broker de aprovação]
    SRV --> MCP[MCP server stdio]
```

### 4.4 mastra-ai/mastra

**Linguagem e framework (FATO):** TypeScript; monorepo pnpm/turbo (33.261 arquivos na árvore). Pacotes centrais: `@mastra/core` 1.91.0, `@mastra/memory` 1.45.0, `@mastra/libsql` 1.35.1, `@mastra/rag`, `@mastra/nestjs` 0.3.8 (no repo, versão alpha `.13`). Node `>=22.13.0`. Licença Apache-2.0 fora de `ee/`.

**Organização (FATO):** `packages/` (core, memory, rag, etc.), `stores/` (adaptadores de armazenamento/vetor: libsql, pg, chroma, qdrant, mongodb, etc.), `server-adapters/` (express, fastify, hono, koa, **nestjs**, elysia, next), `workflows/`, `integrations/`, `ee/`, `docs/`, `observability/`.

**Componentes (FATO/EVIDÊNCIA DOCUMENTAL):**
- **Agents** (`@mastra/core/agent`): raciocínio com ferramentas, instruções, memória e knowledge opcional.
- **Workflows**: engine em grafo com `.then()/.branch()/.parallel()`, **suspend & resume** e human-in-the-loop apoiado no storage.
- **Memory** (`@mastra/memory`): histórico de mensagens, **working memory** (informação estruturada persistente), **observational memory** (agentes em background mantêm um log denso de observações no lugar do histórico bruto), **semantic recall** (RAG sobre mensagens passadas com embeddings), **multi-user threads**, memory processors para cortar/priorizar contexto. Requer um provedor de storage (`docs/memory/overview.mdx`).
- **Storage/Vector:** `LibSQLStore` com `url: file:./storage.db` (SQLite-compatível local) para mensagens, snapshots de workflow, traces e evals; `LibSQLVector` para embeddings em arquivo local ou Turso (`docs/integrations/databases/libsql.mdx`, `vectors/libsql.mdx`).
- **RAG:** chunking configurável (`recursive`, `size`, `overlap`), `embedMany`, rerank (`reference/rag/rerank.mdx`), vetores em stores plugáveis.
- **Knowledge (alpha):** "grafo de páginas e notas, dividido em escopos" com papéis viewer/contributor/editor/owner e ferramentas de busca/leitura/escrita; documentação afirma que **não há importadores embutidos, não expira páginas antigas e o API pode mudar** (`docs/knowledge/overview.mdx`).
- **MCP, evals, observability, Studio** (UI de desenvolvimento).

**Ollama (FATO/EVIDÊNCIA DOCUMENTAL):** disponível como provedor do AI SDK via pacote `ollama-ai-provider-v2` (Apache-2.0, Node ≥22, versão 4.1.0); o modelo é passado como instância do provider, não pela string roteada `ollama/<modelo>` (`docs/models/providers/ollama.mdx`).

**Extensibilidade e componentes independentes (FATO):** cada pacote pode ser usado isoladamente; adaptador NestJS existe, mas está em linha alpha; storage e vetor são substituíveis; workflows podem rodar sem agentes; memória pode ser desligada (agente sem `Memory` não persiste mensagens).

```mermaid
flowchart LR
    APP[Aplicação NestJS / Next.js] --> NEST[@mastra/nestjs adapter<br/>alpha]
    APP --> CORE[@mastra/core<br/>Agents + Workflows]
    CORE --> MEM[@mastra/memory<br/>working, observational, semantic]
    CORE --> RAG[@mastra/rag / vetores]
    CORE --> KNOW[Knowledge alpha<br/>páginas, notas, escopos]
    CORE --> TOOLS[Tools + MCP]
    CORE --> LLM[Modelo<br/>ollama-ai-provider-v2 opcional]
    MEM --> ST[@mastra/libsql<br/>LibSQLStore file:storage.db]
    RAG --> VEC[LibSQLVector / outros stores]
    KNOW --> ST
    CORE --> WF[Workflows<br/>suspend/resume + aprovação]
```

### 4.5 letta-ai/letta-code (Letta atual)

**Situação do repositório (FATO):** o repositório `letta-ai/letta` contém apenas 15 arquivos na raiz (documentação, licença, políticas) e o README informa que "the current source code lives in `letta-ai/letta-code`"; o branch `archive` guarda o antigo "Letta V1 API server". `letta-ai/letta` teve último push em 2026-10-18; `letta-ai/letta-code` tem push em 2026-12-23, versão npm `@letta-ai/letta-code` 0.34.117, Apache-2.0, 4.060 estrelas, 32 issues abertas/750 fechadas, engines Node `^22.23.4 || ^24.22.1 || ^26.15.1` e Bun `>=1.3.2`.

**Linguagem e arquitetura (FATO/EVIDÊNCIA DOCUMENTAL):** TypeScript, CLI interativa (Ink/React) + **App Server** (`letta server`) + SDK TypeScript (`@letta-ai/letta-agent-sdk`, `@letta-ai/letta-client`) e "skills", "subagents", "hooks", "crons", "permissions". O armazenamento local usa **arquivos JSON** (`src/backend/local/local-store.ts` importa `appendFileSync`, `writeFileSync`, `readFileSync`; não foi encontrado SQLite na árvore). Recursos como "remote computers" e "secrets" exigem login/Letta Cloud.

**Memória e aprendizado (EVIDÊNCIA DOCUMENTAL/FATO):** *memory blocks* (o agente reescreve o próprio contexto), **MemFS** com todo o contexto rastreado por git (sincronizável a repositório GitHub), "skill learning", "dreaming" (`/sleeptime`), busca de mensagens (`/search`), `/palace`. É um agente que se auto-configura por design.

**Ollama (FATO):** a árvore contém apenas `src/backend/dev/pi-ollama-provider.ts` (provider de desenvolvimento baseado em endpoint OpenAI-compatible do Ollama); não foi encontrada documentação de primeira classe para Ollama neste escopo → **Não comprovado**.

```mermaid
flowchart LR
    U[Usuário] --> CLI[CLI/TUI letta]
    U --> CH[Chat web / canais]
    U --> SDK[SDK TS / App Server]
    CLI --> BACK[Backend local: JSON files]
    CLI --> CLOUD[Letta Cloud API]
    SDK --> BACK
    SDK --> CLOUD
    BACK --> MEMFS[MemFS git: memory blocks + skills]
    BACK --> SUB[Subagents / hooks / crons]
    CLI --> PI[Pi models / endpoint local]
```

### 4.6 mem0ai/mem0

**Linguagem e arquitetura (FATO):** Python (`requires-python >=3.10,<4.0`; core: `qdrant-client`, `pydantic`, `openai`, `sqlalchemy`, `posthog`) e TypeScript (`mem0ai` 3.3.1, Node ≥18). É uma **camada de memória**, não um agente nem base de documentos: expõe `add`, `search`, `get_all`, `update`, `delete`, histórico.

**Configuração padrão do SDK TS (FATO — `mem0-ts/src/oss/src/config/defaults.ts`):** embedder OpenAI `text-embedding-3-small`; `vectorStore.provider = "memory"` (em memória, dimensão 1536); LLM OpenAI; `historyStore.provider = "sqlite"` com `historyDbPath: "memory.db"` (implementado com `better-sqlite3`, tabelas `memory_history` e `messages`). O guia local com Ollama (`docs/cookbooks/companions/local-companion-ollama.mdx`) usa **Ollama para LLM e embeddings** e **Qdrant em localhost** como vector store. Não há vector store SQLite na lista TS (há `memory`, `pgvector`, `qdrant`, `chroma`, `redis`, `valkey`, etc.).

**Extensibilidade (FATO):** provedores de LLM, embedder, vector store e history store substituíveis; graph memory é opcional (Neo4j/outros nos docs); multi-nível usuário/sessão/agente e "temporal reasoning" (README v3).

```mermaid
flowchart LR
    APP[Aplicação] --> MEM[Memory add / search / update]
    MEM --> LLM[LLM de extração<br/>Ollama ou outro]
    MEM --> EMB[Embedder<br/>Ollama nomic ou outro]
    MEM --> VS[(Vector store<br/>memory/Qdrant/pgvector...)]
    MEM --> HIST[(Histórico SQLite<br/>memory_history, messages)]
    MEM -. opcional .-> GR[(Neo4j graph memory)]
```

### 4.7 HKUDS/LightRAG

**Linguagem e arquitetura (FATO):** Python ≥3.11 (MIT), biblioteca + servidor API/WebUI. Dependências principais: `aiohttp`, `nano-vectordb`, `networkx`, `numpy`, `pandas`, `tiktoken`, `google-genai`, `lightrag-cli==1.5.9`.

**Armazenamento padrão (FATO — `lightrag/lightrag.py:890-899`):** `kv_storage="JsonKVStorage"`, `vector_storage="NanoVectorDBStorage"`, `graph_storage="NetworkXStorage"`, `doc_status_storage="JsonDocStatusStorage"` — ou seja, arquivos locais por padrão, sem PostgreSQL, Redis ou banco vetorial externo. Opções adicionais no código: Neo4j, Memgraph, PostgreSQL/pgtable, Milvus, Qdrant, Redis, MongoDB, OpenSearch, Faiss etc. (`lightrag/kg/`).

**Ollama (FATO):** binding `LLM_BINDING=ollama` reconhecido (comentário em `env.example:1181`), implementação em `lightrag/llm/ollama.py` e rotas Ollama-compatíveis em `lightrag/api/routers/ollama_api.py`; há suporte a papéis distintos de LLM (EXTRACT, QUERY, KEYWORDS, VLM). Extração de grafo exige LLM no momento da ingestão. Novidades listadas no README: parsing multimodal via MinerU/Docling e estratégias de chunking.

**API e autenticação (FATO — `env.example:176-230`):** se nem `AUTH_ACCOUNTS` nem `LIGHTRAG_API_KEY` forem definidos, o servidor roda **sem autenticação** (o próprio arquivo alerta que é seguro somente em loopback); rotas `/api/*` estilo Ollama seguem `LIGHTRAG_API_KEY`.

```mermaid
flowchart LR
    DOC[Documentos] --> PIPE[Pipeline de ingestão<br/>chunking + extração de entidades]
    PIPE --> LLM[LLM Ollama/outro]
    PIPE --> KV[(JsonKVStorage)]
    PIPE --> GR[(NetworkXStorage)]
    PIPE --> VEC[(NanoVectorDBStorage)]
    PIPE --> DS[(JsonDocStatusStorage)]
    Q[Consulta híbrida grafo+vetor] --> KV
    Q --> GR
    Q --> VEC
    API[API Server / WebUI<br/>auth opcional] --> Q
```

### 4.8 topoteretes/cognee

**Linguagem e arquitetura (FATO/EVIDÊNCIA DOCUMENTAL):** Python (Apache-2.0), SDK de memória/conhecimento com pipeline de ingestão → grafo → recuperação; servidor FastAPI e MCP no repositório. Dependências principais incluem `lancedb`, `litellm`, `pypdf`, `rdflib`, `alembic`, `fastapi`, `psutil`, `cryptography`, `dateparser`.

**Bancos padrão (FATO — `.env.template` linhas 3-6, 230, 263-267):** "Default databases (SQLite, LanceDB, Ladybug)"; `DB_PROVIDER="sqlite"`; `GRAPH_DATABASE_PROVIDER="kuzu"` (o código tem adaptadores `graph/kuzu` e `graph/ladybug`); `VECTOR_DB_PROVIDER="lancedb"`. Providers externos opcionais: Postgres, Neo4j, pgvector, etc.

**Ollama (FATO/EVIDÊNCIA DOCUMENTAL — `docs/ollama_models.md`):** configuração `LLM_PROVIDER=ollama`, `EMBEDDING_PROVIDER=ollama`, endpoint `http://localhost:11434` e `nomic-embed-text`. O documento alerta que o Cognee "depende de structured output generation (JSON schemas)" e lista modelos validados, usando `llama3.1:8b` como exemplo recomendado; modelos pequenos têm limitações conhecidas.

```mermaid
flowchart LR
    DOC[Documentos] --> ING[Pipeline cognee<br/>extract/cognify]
    ING --> LLM[LLM estruturado<br/>Ollama/outro]
    ING --> REL[(SQLite)]
    ING --> VEC[(LanceDB)]
    ING --> GR[(Kuzu/Ladybug<br/>grafo)]
    API[SDK / FastAPI / MCP] --> ING
    API --> Q[Busca híbrida grafo+vetor]
    Q --> GR
    Q --> VEC
    Q --> REL
```

### 4.9 langchain-ai/langgraph

**Linguagem e arquitetura (FATO):** Python `langgraph` 1.3.6 (`requires-python >=3.11`, MIT) e JS `@langchain/langgraph` 1.8.2 (MIT, Node ≥18). É uma biblioteca de orquestração de estado: grafos de nós, canais de estado, checkpoints, threads, `interrupt`/resume para aprovação humana, streaming, subgrafos.

**Persistência (FATO):** checkpointer plugável; existem `langgraph-checkpoint-sqlite` (Python, em `libs/checkpoint-sqlite`) e `@langchain/langgraph-checkpoint-sqlite` 1.1.1 (npm, MIT, Node ≥18, dependência `better-sqlite3`). Não há banco de conhecimento, memória semântica nem RAG embutidos — apenas estado de execução. `langgraph-checkpoint-postgres` é opcional.

**Modelos/Ollama (FATO/INFERÊNCIA):** a biblioteca não chama modelos diretamente; os nós usam qualquer cliente, inclusive endpoint OpenAI-compatível do Ollama. Camada de integração com modelos fica fora do núcleo.

**Extensibilidade (FATO):** checkpointer, store de longo prazo, nós e schemas substituíveis; o estado permanece sob controle da aplicação — maior independência arquitetural entre os candidatos.

```mermaid
flowchart LR
    APP[NestJS / Next.js] --> G[LangGraph JS<br/>StateGraph]
    G --> N1[Nó agente]
    G --> N2[Nó ferramenta]
    G --> N3[Nó aprovação humana<br/>interrupt/resume]
    G --> CK[(Checkpointer SQLite<br/>better-sqlite3)]
    N1 --> LLM[Modelo<br/>Ollama via endpoint]
    G --> STORE[Store opcional<br/>externo ao framework]
```

## 5. Análise de memória

### 5.1 Distinção entre memória de conversa e conhecimento persistente

Nesta análise, **memória de conversação** é o estado de curto prazo de um diálogo (mensagens recentes, resumo de sessão) e **conhecimento persistente** é informação durável, aprovada e rastreável (documentos, entidades, relações, versões, fontes). Um projeto que só guarda o histórico completo de conversas **não** atende ao requisito de conhecimento aprovado do TributAI.

### 5.2 Comparativo de capacidades

Legenda: **S** = implementado de forma nativa; **P** = parcial ou exige adaptação/configuração; **N** = não encontrado no escopo examinado.

| Capacidade | Hermes | LearnHarness | OpenMausBot | Mastra | Letta Code | Mem0 | LightRAG | Cognee | LangGraph |
|---|---|---|---|---|---|---|---|---|---|
| Memória de curto prazo | S (histórico/sessão; compressão) | S (turnos + compactação) | S (thread + brief recente) | S (message history/processors) | S | S (mensagens/histórico) | N (só KB) | P (sessão/cache) | S (estado/checkpoint) |
| Memória persistente de conversa | S (SQLite; obrigatória por padrão) | S (JSON por chat) | S (SQLite por thread) | S (opcional; requer storage) | S (JSON/MemFS) | S (histórico/ memórias) | N | P | S (checkpointer; opcional/in-memory) |
| Memória pessoal/do usuário | S (MEMORY.md/USER.md ou provedor) | P (modelo do aprendiz no grafo) | S (MEMORY.md por bot) | S (working/semantic/observational) | S (memory blocks) | S (user/session/agent) | N | P | N |
| Conhecimento documental persistente | N (sem KB/RAG) | P (grafo de domínio do aprendiz) | N (ferramentas de arquivo) | P (Knowledge alpha; RAG) | P (arquivos do agente) | N (memórias, não KB) | S (grafo+vetor) | S (grafo+vetor+relacional) | N (externo) |
| Armazenamento | SQLite+FTS5; MD | JSON/JSONL | SQLite+FTS5; MD | LibSQL/SQLite em arquivo | JSON/git | SQLite (histórico) + vector store externo | JSON/NanoVectorDB/NetworkX | SQLite+LanceDB+Kuzu/Ladybug | SQLite (checkpointer) |
| Busca semântica | N (FTS5 lexical; Honcho externo tem semântica) | N (busca/grafo própria) | N (FTS5 lexical + `session_search`) | S (semantic recall/RAG) | P (busca de mensagens; `/search`) | S (vetorial) | S | S | N (sem store semântico embutido) |
| Busca lexical | S (FTS5) | P (search.ts) | S (FTS5) | P (histórico/consultas) | P | P | S (grafo) | S | N |
| Grafo de conhecimento | N (grafo de skills/relacionadas apenas) | S (nós/chains/coverage) | N | P (Knowledge alpha) | N | N (grafo opcional Neo4j) | S | S | N |
| Relações entre informações | P (skills relacionadas) | S (chains) | P (links em memória) | P (links entre páginas) | P (memory blocks) | P (metadados/grafo opcional) | S (entidades/relações) | S (grafo/proveniência) | N |
| Deduplicação | P (curation/LLM) | P (consolidação de extração) | P (redação; sem dedup de fatos) | P (memory processors) | P (agente edita blocos) | S (extração/atualização) | P (fusão por LLM) | P (pipeline) | N |
| Atualização de conhecimento | S (skills/memória editáveis) | S (novos turnos atualizam grafo) | S (memória editável) | P (páginas/notas) | S (auto-rewrite) | S (update/delete) | S (reingestão) | S (re-cognify) | N |
| Controle de versões | P (git para config/skills; não do conhecimento) | P (JSONL append-only; `format.json`) | P (journal de memória com undo) | N (não encontrado versionamento de knowledge) | S (MemFS em git) | P (histórico de memória) | P (doc status) | P (migrações/proveniência) | P (checkpoints de estado) |
| Proveniência/origem | P (trace tool calls; sem citação de fontes de KB) | P (sources/citations no grafo) | P (log de turnos; sem fontes de KB) | P (notas atribuídas) | P | P (metadados) | S (entidades/chunks rastreados) | S (colunas de proveniência) | N |
| Aprendizado com documentos | P (extração via ferramenta read_file) | S (PDF/arquivos como fonte) | N (só ferramenta de arquivo) | P (RAG/importadores alpha) | P (arquivos via ferramentas) | N (memória, não documentos) | S | S | N |
| Criação/atualização de skills | S (criação autônoma + curador) | P (skills manuais no repo) | S (proposta com revisão) | P (tools/MCP; sem abstração de skill no core) | S (skill learning + `/skill-creator`) | N | N | N | N |

### 5.3 Observações por projeto

- **Hermes:** memória nativa em arquivos Markdown e busca em histórico por FTS5; provedor externo opcional (Honcho, API paga) adiciona busca semântica sobre conclusões. Não há base documental com embeddings. Persistência de sessão em SQLite é parte do funcionamento; não foi encontrado modo documentado para desativá-la por completo (`persistence/sqlite/`; `apps/docs/content/en/user-guide/features/honcho.md`). **Classificação: FATO/NÃO ENCONTRADO.**
- **LearnHarness:** conversa é registro durável em JSON; o diferencial é um grafo global (nós, chains, cobertura) atualizado continuamente por extração em background com checkpoints, mais ledger de eventos. O grafo é um "modelo objetivo dos domínios" e a compreensão do aprendiz é inferida, não armazenada (`docs/vision.md`, `docs/architecture.md`, `src/store/graph.ts`). Atende como **referência de aprendizado**, não como KB tributário aprovado. Conversas são sempre persistidas. **FATO.**
- **OpenMausBot:** memória por bot em `MEMORY.md` + temas + logs diários; orçamento de 200 linhas/24 KB no prompt; `session_search` FTS5 sobre logs/threads; journal com undo; redação de segredos antes de gravar (`docs/memory.md`, `server/message-db.ts`). Não há conhecimento organizacional curado além do que o bot escreve. **FATO.**
- **Mastra:** `@mastra/memory` cobre histórico, working memory, semantic recall e observational memory; sem `Memory` o agente não persiste mensagens. `Knowledge` (alpha) modela páginas/notas/links com escopos, mas a própria documentação declara ausência de importadores e de expiração. **FATO/EVIDÊNCIA DOCUMENTAL.**
- **Letta Code:** memória em blocos editados pelo próprio agente, versionados em git (MemFS), com "dreaming" e consolidação; forte para memória auto-melhorável, fraco para governança de conhecimento aprovado por humanos. **EVIDÊNCIA DOCUMENTAL.**
- **Mem0:** melhor referência de operações de memória — extração, deduplicação, atualização, exclusão, histórico e escopos usuário/sessão/agente; histórico em SQLite, vetores em store separado. Não é base de conhecimento documental. **FATO/EVIDÊNCIA DOCUMENTAL.**
- **LightRAG:** armazena o conhecimento em grafo (entidades/relações) + vetores + KV por documento, com estado de documentos; não guarda conversa. **FATO.**
- **Cognee:** bancos embutidos por padrão (SQLite, LanceDB, Kuzu/Ladybug) com pipeline de grafo e colunas/checkpoints de proveniência; mantém cache de sessão opcional. **FATO/EVIDÊNCIA DOCUMENTAL.**
- **LangGraph:** só guarda estado de execução (checkpoints/threads); memória e conhecimento ficam por conta da aplicação. **FATO.**

---

## 6. Análise de aprendizado

> **Definição nesta auditoria:** aprender significa incorporar, consolidar, revisar e tornar recuperável conhecimento (documentos, URLs, procedimentos, correções), com origem e aprovação — **não** significa treinar ou fazer fine-tuning de modelos.

| Capacidade | Hermes | LearnHarness | OpenMausBot | Mastra | Letta Code | Mem0 | LightRAG | Cognee | LangGraph |
|---|---|---|---|---|---|---|---|---|---|
| Aprender com documentos | P (lê PDF/Office via ferramenta; sem KB) | S (PDF/arquivos como fonte do grafo) | P (ferramenta de arquivo) | P (RAG; importadores alpha) | P (arquivos) | N | S | S | N |
| Aprender com URLs | S (web_extract/browser; sem curadoria) | S (pesquisa/leitura web) | P (ferramentas/browser) | P (RAG/importadores) | P (ferramentas) | N | S (fontes) | S (conectores) | N |
| Transformar procedimentos em skills | S (SKILL.md, curador, skill autônoma) | P (skills manuais) | S (proposta de skill com revisão) | P (tools/workflows) | S (skill learning) | N | N | N | N |
| Revisão de conhecimentos | P (auto-curadoria do agente) | S (checks/avaliação pedagógica + coverage) | S (revisão humana de skills e memória) | P (memory processors; sem fluxo de revisão) | P (agente revisa via dreaming) | P (re-extração) | N | P | N |
| Identificação de conhecimento obsoleto | N | P (corte por compactação/coverage) | N | N | P (dreaming) | S (update/delete por contradição) | P (reingestão/`doc_status`) | P | N |
| Consolidação de informações | P (compactação de memória) | S (fold de turnos em grafo) | P (resumo/brief) | S (observational memory) | S (dreaming/sleep-time) | S (extração e merge) | S (fusão de entidades) | S (pipeline) | N |
| Recuperação contextual | S (session search + memória) | S (grafo + contexto do aprendiz) | S (session_search + brief) | S (semantic recall + RAG) | S (busca/memória) | S (busca por escopo) | S (modos de query) | S (busca híbrida) | P (via nós da aplicação) |
| Aprovação humana | P (aprovação de ferramentas; memória/skill sem aprovação) | P (usuário conduz, não aprova grafo) | S (skill pendente inativa; aprovações de ferramentas) | S (suspend/resume em workflows; conhecimento sem fluxo) | P (permission modes) | N | N | N | S (interrupt/resume é primitiva) |
| Controle de origem das informações | P (tool trace) | S (sources/citations/coverage) | P (log de turnos) | P (notas atribuídas) | P | P (metadados) | S | S | N |

**Síntese (INFERÊNCIA):** o **LearnHarness** é a referência mais rica de ciclo de aprendizado contínuo (ledger + extração incremental + modelo inferido + avaliação); o **Hermes** é a referência mais rica de transformação de procedimentos em skills, com curadoria; o **Mem0** é referência de consolidação/deduplicação de memórias, não de conhecimento documental. Nenhum deles oferece, de fábrica, o fluxo completo exigido pelo TributAI: documento/URL aprovado → extração estruturada com proveniência → revisão humana → publicação versionada → detecção de obsolescência → descarte. Esse fluxo precisará ser do TributAI.

---

## 7. Análise de skills

O padrão de facto entre os projetos examinados é o arquivo **`SKILL.md` com frontmatter YAML**, carregado sob demanda (disclosure progressivo). Ele aparece no Hermes, no Letta Code, no OpenMausBot e no LearnHarness (como documentação de ferramentas).

| Projeto | Formato e armazenamento | Criação/instalação | Governança | Observações |
|---|---|---|---|---|
| **Hermes** | `SKILL.md` + `scripts/`/`references/` em `skills/` (13 categorias) e `optional-skills/`; instaladas em `~/.hermes/skills/` | Hub oficial (`/skills browse`), instalação por comando ou URL HTTPS; `/skills` e `skill_view`; curador e criação autônoma após tarefas complexas (README) | Sem aprovação obrigatória; revisão pelo operador recomendada; skill é código/instrução confiável (roda no processo do agente) | Melhor referência de skills: disclosure progressivo (`skills_list` ~3k tokens → `skill_view`) e slash commands |
| **LearnHarness** | `skills/learnharness/SKILL.md` + `scripts/graph.py`, `sessions.py`; `skills/learnharness-plugins` | Manual, no repositório | Repositório único; plugins são "trusted local code", sem sandbox | Skills servem para consultar o grafo; não há criação autônoma |
| **OpenMausBot** | `SKILL.md` importado do disco/pacotes; import entra **desabilitado** com avisos de varredura (`server/index.ts:14139-14140`) | Proposta via `skill_manage`; enquanto pendente, criação fica inativa e update mantém a versão atual (`agents-proxy.ts:812`) | Revisão humana obrigatória para novas skills/versões; pacotes levam só `SKILL.md` | Melhor referência de governança de skills |
| **Mastra** | Ferramentas nativas + **MCP**; não há abstração de skill no núcleo | Tools como código; MCP servers | Responsabilidade do integrador | Skills podem ser expostas como MCP/tools |
| **Letta Code** | Skills globais (`~/.letta`), de projeto (`.agents/skills`) e por agente (MemFS), com `/skill-creator` | Instalação de GitHub/ClawHub/Hermes Skills Hub; skill learning | Agente pode criar/editar skills | Referência de skill learning autocriada |
| **Mem0, LightRAG, Cognee, LangGraph** | Não há sistema de skills próprio | — | — | Fora do escopo desses projetos |

**Conclusão (INFERÊNCIA):** o TributAI pode adotar o formato `SKILL.md` como padrão para procedimentos tributários, com criação assistida por agente e **revisão humana antes de ativar**, inspirado no OpenMausBot, e carregamento sob demanda inspirado no Hermes. Skills devem descrever procedimentos recuperáveis, não substituir o conhecimento factual aprovado.

---

## 8. Análise de RAG

| Projeto | Chunking/indexação | Vetores | Busca | Reranking/multimodal | Observações de portabilidade |
|---|---|---|---|---|---|
| **Hermes** | Não há pipeline de chunking de KB próprio | Não encontrado armazenamento vetorial | FTS5 lexical para sessões; leitura de PDF/Office/EPUB por ferramenta (`firecrawl-anydoc`; PDF 50 MB, aviso de páginas sem texto; OCR via skill marker-pdf 3–5 GB) | Sem reranker; visão para imagens | Não atende como RAG de base tributária; útil como referência de extração de documentos pela ferramenta `read_file` |
| **LearnHarness** | Grafo + fontes; PDF/visão via app | Não encontrado índice vetorial no núcleo examinado | Recuperação no grafo/contexto do aprendiz; search próprio | Sem reranker | Domínio pedagógico; não é pipeline de documento |
| **OpenMausBot** | Sem RAG documental | Não encontrado | **FTS5** sobre transcrições e `memory_files` (`server/message-db.ts`) | Sem reranker | `session_search` é referência de busca lexical/local |
| **Mastra** | `@mastra/rag`: chunking (`recursive`, tamanho, overlap), `embedMany` | LibSQLVector (arquivo local) ou outros stores | Busca vetorial com filtros; semantic recall | Rerank documentado (`reference/rag/rerank.mdx`); Knowledge alpha sem importadores | Melhor combinação TS+Ollama+SQLite local para RAG básico |
| **Letta Code** | Memória por blocos; documentos via ferramentas | Não encontrado | Busca de mensagens | Sem RAG documental de fábrica | Não é engine de RAG |
| **Mem0** | Memórias extraídas por LLM (não chunks de documentos) | Qdrant (guia local) / outros; padrão TS em memória | Busca vetorial + filtros + temporal | Sem reranker/chunking | Não substitui RAG documental |
| **LightRAG** | Extração de entidades/relações via LLM; chunking configurável; parsing multimodal via MinerU/Docling (README) | NanoVectorDB padrão; opções Faiss/Qdrant/Milvus/pgvector/OpenSearch | Híbrida grafo+vetor com modos de consulta | Suporta VLM; sem detalhe de reranker verificado | RAG mais completo entre os leves; exige LLM na ingestão |
| **Cognee** | Pipeline de grafo + vetor; `pypdf` | LanceDB padrão | Híbrida grafo+vetor | Extração estruturada obrigatória; recomendação de modelo 8B | Riqueza de grafo alto; custo de CPU/modelo maior |
| **LangGraph** | Nenhum | Nenhum | Nenhuma | Nenhum | Camada de orquestração; RAG fica por conta do TributAI |

**Conclusão sobre RAG (INFERÊNCIA):** para o TributAI, o **Mastra RAG** cobre o essencial no mesmo processo Node (chunking, embeddings via Ollama, índice vetorial libSQL local), e o **LightRAG** é a melhor referência de grafo+vetor leve em arquivo, porém exige um serviço Python e um LLM de extração de qualidade. O **Cognee** tem o modelo de grafo/proveniência mais rico, mas sua documentação de Ollama recomenda `llama3.1:8b`, pesado para 8 GB de RAM.

---

## 9. Manutenção e atualizações

### 9.1 Quadro comparativo (consulta 2026-12-23)

| Projeto | Criado | Último push | Última release | Estrelas | Forks | Issues abertas/fechadas (issues) | PRs abertos | Contribuidores (amostra) | Maior contribuidor | Commits/semana (últimas 12) | Testes/CI | Avisos de segurança (API) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Hermes** | 2025-07-22 | 2026-12-23 | v1.0.8 (2026-12-20); canário quase diário | 275.626 | 63.080 | 22.420 / 24.470 | 35.871 | 100+ (cap 100; 10.361 arquivos de teste) | teknium1 36.656 (48,8%) | 3.667; 3.032; 3.180; 2.971; 1.844; 5.726; 6.735; 2.569; 3.203; 4.437; 4.481; 3.996 | ~50 workflows; pytest/CI; `tests/` com 141 entradas | 4 avisos (2 high, ex. GHSA-jhq9-2fj9-wjvq 2026-12-16); `SECURITY.md` |
| **LearnHarness** | 2026-10-16 | 2026-12-20 | v0.9.3 (2026-12-21) | 18.968 | 2.207 | 458 / 141 | 605 | 73 (1.504 commits na amostra) | amosblomqvist 1.195 (79,5%) | 120; 49; 18; 135; 206; 139; 66; 72; 8; 66; 59; 52 | CI com typecheck, 528 entradas de teste, lint e builds standalone em 3 SOs | 0 retornados |
| **OpenMausBot fork (pcedison)** | 2026-09-15 | 2026-09-15 | nenhuma | 0 | 0 | 0 / 0 | 0 | 81 no histórico do fork | milind-soni 1.150 | 12 semanas em 0 | Mesmo código do upstream de 2026-09; sem CI próprio observado | 0 |
| **OpenMausBot upstream** | 2026-08-11 | 2026-12-23 | v0.1.215 (2026-12-23) | 33.177 | 4.793 | 1.299 / 1.085 | 368 | 100+ (16.313 commits na amostra) | milind-soni 9.287 (56,9%) | 544; 909; 1.289; 1.367; 775; 1.884; 2.045; 1.826; 1.656; 885; 437; 280 | CI completo (typecheck, lint, Vitest, 292 testes de servidor, matriz de SO, job OSS) | 0 |
| **Mastra** | 2024-08-06 | 2026-12-23 | @mastra/core@1.91.0 (2026-12-18) | 30.352 | 3.258 | 486 / 7.754 | (inclui PRs em open_issues) | 100+ (24.856 commits) | bot dane-ai-mastra 2.792 (11,2%) | não coletado | 33.261 arquivos, 9.072 "test-ish", 39 workflows | 0 retornados; sem `SECURITY.md` raiz encontrado |
| **Letta Code** | 2025-10-25 | 2026-12-23 | v0.34.117 (2026-12-23) | 4.060 | 504 | 32 / 750 | 49 (open_issues) | não coletado | não coletado | não coletado | 2.726 arquivos, 576 "test-ish", 20 workflows; `SECURITY.md` | 0 |
| **Mem0** | 2023-06-20 | 2026-12-16 | v2.2.1 / ts-v3.3.1 (2026-09-25) | 70.876 | 8.490 | 674 / (não coletado) | inclui PRs em open_issues (1.269) | 100+ (2.339 commits) | Dev-Khant 453 (19,4%) | não coletado | 227 "test-ish", 34 workflows; `SECURITY.md` | 0 |
| **LightRAG** | 2024-10-02 | 2026-12-22 | v1.5.9rc2 (2026-12-09); v1.5.8 (2026-11-23) | 41.297 | 5.956 | 203 / (não coletado) | inclui PRs (322) | 100+ (13.678 commits) | danielaskdd 9.683 (70,8%) | não coletado | 102 "test-ish", 13 workflows; `SECURITY.md` | 0 |
| **Cognee** | 2023-08-16 | 2026-12-23 | v1.6.18 (2026-12-22) | 34.150 | 3.642 | 201 / (não coletado) | inclui PRs (616) | 100+ (13.633 commits) | dexters1 3.928 (28,8%) | não coletado | 2.360 "test-ish", 71 workflows; `SECURITY.md` | 0 |
| **LangGraph** | 2023-08-09 | 2026-12-22 | 1.3.6 (2026-12-22) | 46.693 | 8.153 | 424 / (não coletado) | inclui PRs (558) | 100+ (7.226 commits) | 24,0% no topo (login não exposto na API) | não coletado | 260 "test-ish", 17 workflows; sem `SECURITY.md` raiz encontrado | 0 |

> **Notas:** (1) "100+" indica que a página da API foi limitada a 100 contribuidores; o total real é maior. (2) O campo `open_issues_count` do GitHub soma issues e PRs; a coluna de issues usa busca `type:issue`. (3) **Tempo de resposta a issues/PRs não foi medido** — classificado como **Não comprovado** para todos. (4) Os avisos de segurança retornados são apenas os publicados como GitHub Security Advisories; CVEs em dependências não foram varridos. (5) Para Letta, a última release do `letta` original foi substituída pelo fluxo do `letta-code`; o servidor V1 antigo foi arquivado.

### 9.2 Leitura dos dados

- **Hermes:** cadência enorme (milhares de commits/semana, canários diários) e base de testes expressiva, mas com **backlog gigante** (22,4 mil issues e 35,9 mil PRs abertos) e 48,8% dos commits em um único mantenedor. Há 4 avisos de segurança recentes, incluindo dois de severidade alta. **Atividade não equivale a capacidade de revisão** (INFERÊNCIA).
- **LearnHarness:** projeto muito novo (criado em 2026-10-16), releases frequentes, CI robusto (typecheck, testes, lint, builds nos três SOs), mas **79,5% dos commits do fundador**, 458 issues abertas contra 141 fechadas e 605 PRs abertos. Dependência excessiva de um desenvolvedor **(FATO + INFERÊNCIA)**.
- **OpenMausBot:** o **fork pcedison está parado** desde 2026-09-15; qualquer plano baseado no link obrigatório herdaria três meses de correções e releases perdidos. O upstream está entre os mais ativos, com múltiplas releases por semana (v0.1.211→v0.1.215 em cinco dias), CI extenso, mas ainda em `0.1.x` com 2.384 itens abertos (issues+PRs) e 56,9% dos commits no fundador.
- **Mastra:** empresa mantenedora, releases semanais em `1.x`, 486 issues abertas contra 7.754 fechadas, maior contribuidor é um bot (11,2%) — melhor distribuição de manutenção entre os candidatos. Pontos de atenção: adaptador NestJS e módulo Knowledge em alpha, e churn alto de versões menores.
- **Letta Code:** releases quase diárias (v0.34.113→v0.34.117 em 22–23/12), 32 issues abertas/750 fechadas, mas o código mudou de repositório (`letta` → `letta-code`) e de paradigma (servidor V1 arquivado) em 2026 — risco de migração.
- **Mem0:** estável desde 2023, boa distribuição de contribuidores, porém releases v2.2.1/ts-v3.3.1 de setembro/2026 e desenvolvimento ativo em `main` (push 2026-12-16), indicando ciclo de release mais lento que a atividade.
- **LightRAG:** ativo, mas 70,8% dos commits concentrados em um mantenedor; versão atual em release candidate.
- **Cognee:** cadência semanal, 71 workflows, melhor distribuição (28,8% no topo) entre os projetos de menor porte; ainda em `1.x` inicial.
- **LangGraph:** `1.x` estável, releases a cada poucos dias, menor concentração no topo (24,0%), empresa mantenedora e uso amplo; **melhor perfil de manutenção** entre os analisados.

**Política de versões e compatibilidade (FATO/EVIDÊNCIA DOCUMENTAL):** Mastra e LangGraph adotam versionamento semântico em pacotes `1.x` com changelogs/releases; Hermes fixa todas as dependências diretas com `==` e mantém contrato próprio de atualização de plugins/testes de compatibilidade; Mem0 publica guia de migração v2→v3; OpenMausBot e Letta Code estão em `0.1.x`/`0.x` com mudanças frequentes; LearnHarness está em `0.9.x`. Documentação de atualização específica de versão para versão não foi verificada em todos — **Não comprovado** onde não citado.

---

## 10. Segurança

### 10.1 Quadro comparativo

| Dimensão | Hermes | LearnHarness | OpenMausBot | Mastra | Letta Code | Mem0 | LightRAG | Cognee | LangGraph |
|---|---|---|---|---|---|---|---|---|---|
| Execução de comandos/arquivos | **S** terminal no host por padrão; 6 backends de sandbox opcionais | **S** ferramentas locais no servidor/Electron | **S** CLIs reais com privilégios do usuário; VM/container opcional | Depende do integrador (tools definidas por você) | **S** CLI com permissões; shell | Não executa comandos (SDK) | Não executa comandos (servidor API) | Não executa comandos (pipeline) | Depende do integrador |
| Isolamento/sandbox | Apenas SO é fronteira (documentado); Docker/OpenShell para processo inteiro | Sem sandbox para plugins (documentado) | Broker de permissões + VM local/cloud; host control opt-in | Não fornece | Permission modes; não auditado | Não se aplica | Não fornece | Não fornece | Não fornece |
| Autenticação/autorização | API server com chave Bearer única; gateway com allowlists | Não é multi-usuário ("não é autenticação multi-usuário", docs) | Loopback por padrão; pareamento com token; API companion default-deny | **Não embutida** (responsabilidade da app) | Login Letta Cloud para recursos remotos | **Não embutida** | Opcional; **sem auth por padrão** se não configurar (alerta no `env.example`) | Servidor FastAPI; isolamento por dataset (handlers) | **Não embutida** |
| Isolamento entre usuários | Não (single-tenant) | Não | Bots/threads separados, não tenancy forte | Multi-user threads (memória), auth da app | Perfis por agente/peer | Escopos user/session/agent | Contas/permissões simples | Dataset handlers | Não |
| Acesso à rede | Amplo (web/browser/APIs) | Web/ferramentas | Web/browser/Composio (500+ apps) | Tools do integrador | MCP/web | Apenas LLM/vector store | Leitura web | Conectores | Do integrador |
| Credenciais | Vault/secret sources, env scrubbing | auth.json, chaves de provedor | config.json 0600, redação antes de gravar | Não fornece | Secrets Letta Cloud | Config do usuário | Config/env | Criptografia AES-256-GCM para credenciais OAuth | Do integrador |
| Prompt injection/conteúdo não confiável | Trata heurísticas in-process como acidentais, não fronteira; recomenda container/OpenShell para conteúdo não confiável | Conteúdo de PDF/web entra no turno; sem fronteira explícita | Aprovações e broker; conteúdo de apps/ferramentas pode pedir ações | Depende do integrador | Depende do agente | Extração por LLM de texto do usuário | Documento extraído pelo LLM (risco de injeção na extração) | Pipeline de extração por LLM | Depende do integrador |
| SSRF/proteção de URL | Política de URL no browser (`tools/browser_url_policy.py`) | Endpoint custom rejeita redirects/credenciais embutidas (docs) | Ferramentas de browser próprias | Não fornece | Não verificado | Não se aplica | Leitura de fontes/URLs (não verificada) | Conectores | Não fornece |
| Histórico de vulnerabilidades | 4 avisos recentes (2 high) em 2026-11/12 | Nenhum aviso retornado | Nenhum aviso retornado | Nenhum aviso retornado | Nenhum aviso retornado | Nenhum aviso retornado | Nenhum aviso retornado | Nenhum aviso retornado | Nenhum aviso retornado |
| Política de divulgação | `SECURITY.md` detalhado (349 linhas), sem bounty | `SECURITY.md` | `SECURITY.md` (e-mail do mantenedor) | Não encontrado `SECURITY.md` raiz | `SECURITY.md` | `SECURITY.md` (resposta em 72h) | `SECURITY.md` | `SECURITY.md` | Não encontrado |

### 10.2 Risco específico de conceder acesso ao servidor do TributAI

| Cenário | Projetos que habilitam | Risco | Classificação |
|---|---|---|---|
| Agente executa comando arbitrário no VPS como o usuário do serviço | Hermes, Letta Code, LearnHarness, OpenMausBot (via CLIs) | Um prompt injection vindo de página tributária, PDF ou mensagem pode levar a leitura de `.env`, banco SQLite, backups e chaves; no TributAI, backend e banco rodam no mesmo host | **ALTO** (se exposto a conteúdo externo) |
| Agente tem ferramentas de arquivo/rede sem lista de permissões | Hermes, LearnHarness, OpenMausBot | Exfiltração de dados e alteração de configuração | **ALTO** |
| Serviço de API exposto sem auth por padrão | LightRAG (se mal configurado) | Leitura do KB e invocação do LLM | **ALTO** (configuração) |
| Memória persistida/editável pelo próprio agente sem aprovação | Letta Code, Hermes, OpenMausBot (memória) | Envenenamento persistente do contexto; divergência com conhecimento aprovado | **MÉDIO** |
| Dependência de modelos sem tool calling/estruturação | Hermes (3B sem tools), Cognee (8B recomendado), Mem0/LightRAG (extração via LLM) | Falhas silenciosas de ferramenta/JSON; degradação de qualidade | **MÉDIO** |

### 10.3 Avaliação

- **Hermes** é o mais transparente: `SECURITY.md` afirma que "the only security boundary against an adversarial LLM is the operating system" e que aprovações, redação e listas são heurísticas. Para conteúdo não confiável, exige processo inteiro em container/OpenShell. O terminal padrão roda no host. A API server usa uma única chave Bearer compartilhada (`API_SERVER_KEY`) — não há RBAC. **FATO/EVIDÊNCIA DOCUMENTAL.**
- **OpenMausBot** tem os **controles de produto mais completos**: harness só em loopback, pareamento para mutações, broker de permissões, níveis de aprovação, isolamento por VM/container para computer use, redação de credenciais, permissões `0600` e redação antes de gravar memória. Ainda assim, "Full access" e controle de host existem, e o próprio doc alerta que qualquer processo local que alcance a porta tem controle total. **FATO/EVIDÊNCIA DOCUMENTAL.**
- **LearnHarness** declara explicitamente que checagens de desktop/same-origin "não são autenticação multi-usuário" e que plugins não são sandbox. **FATO/EVIDÊNCIA DOCUMENTAL.**
- **Mastra, Mem0, LightRAG, Cognee e LangGraph** não são fronteiras de segurança: a segurança fica na aplicação que os integra (autenticação, autorização, isolamento de ferramentas, SSRF, prompt injection). Mastra oferece primitivas de aprovação (suspend/resume) e tools controladas pelo desenvolvedor, o que permite manter o agente **sem shell** e com ferramentas restritas. **INFERÊNCIA.**
- **Recomendação de segurança:** no TributAI, o agente **não deve receber ferramentas de shell/arquivo do host**; ferramentas devem ser expostas por APIs internas tipadas (buscar conhecimento aprovado, consultar atualizações, pedir aprovação), com validação de entrada, sem credenciais no ambiente do agente e com execução de qualquer conteúdo externo em processo separado sem acesso ao banco/`.env`.

---

## 11. Consumo de recursos (VPS 4 vCPU / 8 GB RAM, sem swap)

> **Separação exigida:** (1) documentado oficialmente; (2) medido por terceiros; (3) estimativa técnica; (4) desconhecido.

| Projeto | (1) Documentado oficialmente | (2) Medido por terceiros | (3) Estimativa técnica | (4) Desconhecido |
|---|---|---|---|---|
| **Hermes** | Guia Ollama: RAM mínima 8 GB para modelos 3B; recomendado 32+ GB para 27B+; CPU mín. 4 núcleos; sem GPU obrigatória; 9B ~10 tok/s em CPU de 8 núcleos; aviso de que modelos 3B da tabela não fazem tool calling (`guides/local-ollama-setup.md`). Python + processo único. | Não comprovado | Modelo 3B (~2 GB) + Python/agente; funcionalmente exige modelo com tool calling (9B+), o que aproxima ou excede 8 GB com o restante da pilha | Consumo em repouso e pico; comportamento com paralelismo |
| **LearnHarness** | Não encontrado requisito mínimo oficial no README examinado; CI exige Node 26 | Não comprovado | Next.js server + Electron + deps pesadas (pdfjs, sherpa-onnx, puppeteer, onnxruntime); por ser desktop, não roda como serviço enxuto no VPS sem adaptação | RAM/CPU em uso e durante build |
| **OpenMausBot** | Node ≥24; deploy VPS via Docker Compose + Caddy; `npx openmausbot start`; VMs locais exigem Docker/Podman; engines são CLIs externos com contas próprias (`docs/self-hosting.md`, `docs/deploy-vps.md`) | Não comprovado | Electron + CLI de agente + eventual VM/container por bot: consumo muito acima do orçamento de 8 GB se usado como app | Consumo por bot/VM; limites |
| **Mastra** | Node `>=22.13.0` (npm/`package.json`); libSQL em arquivo local; sem serviço externo obrigatório | Não comprovado | Biblioteca no processo NestJS: somam-se apenas pacotes npm + conexão libSQL; vetores/modelos no Ollama; ordem de grandeza próxima ao backend atual (~185 MB RSS) somada a índices em memória | RSS após carga de módulos, latência de busca vetorial, overhead do adaptador NestJS |
| **Letta Code** | Node `^22.23.4 || ^24.22.1 || ^26.15.1`; Bun; CLI | Não comprovado | CLI + App Server em Node; memória em arquivos; uso de modelo local depende de provedor (Ollama não documentado) | Consumo em execução; suporte real a Ollama |
| **Mem0** | TS Node ≥18; Python ≥3.10; vetor Qdrant no guia local (processo/container adicional); histórico SQLite | Não comprovado | SDK leve em processo + LLM de extração (chamadas extras por `add`) + Qdrant (processo separado) se persistência vetorial; 3B local pode ser lento/instável na extração | RAM do Qdrant + latência de extração no modelo local |
| **LightRAG** | Python ≥3.11; padrão em arquivos (sem serviços externos) | Não comprovado | Biblioteca Python + grafo em memória/persistido; ingestão exige LLM para entidades/relações — em 3B CPU pode levar minutos por documento | Consumo de memória do grafo; latência de ingestão/consulta |
| **Cognee** | Python; padrões SQLite + LanceDB + Kuzu/Ladybug; doc Ollama usa `llama3.1:8b` + `nomic-embed-text` | Não comprovado | `llama3.1:8b` (~5 GB) + embeddings + LanceDB + Kuzu + FastAPI competem com backend/frontend no limite de 8 GB | Consumo real do pipeline; viabilidade de modelo 3B para JSON estruturado |
| **LangGraph** | Python ≥3.11 / Node ≥18; SQLite checkpointer via `better-sqlite3` | Não comprovado | Apenas biblioteca + arquivo SQLite de checkpoints; menor overhead entre os candidatos; modelo no Ollama | Consumo por checkpoint e tamanho do estado |

### 11.1 Avaliação de compatibilidade com 4 vCPU / 8 GB

- **Compatíveis com folga (biblioteca em processo, SQLite, Ollama):** Mastra (com reservas de validação), LangGraph, Mem0 (se o vetor for embutido/no próprio SQLite ou se usado apenas como referência).
- **Compatíveis com adaptações e serviço separado:** LightRAG (Python + arquivos; ingestão pesada), Hermes (Python; exige modelo com tool calling e expõe risco de shell).
- **Limítrofes/incompatíveis para o orçamento atual:** Cognee (8B recomendado), Letta Code (não comprovado em Ollama), LearnHarness (app desktop/Next pesado, AGPL), OpenMausBot (Electron + CLIs + VMs).
- **Nenhum benchmark confiável de terceiros foi localizado** para os candidatos neste escopo; qualquer número de memória/latência deverá ser medido em teste controlado (Seção 18). **Não comprovado.**

---

## 12. Licenciamento

| Projeto | Licença principal (arquivo) | Componentes/observações | Riscos de incorporação ao TributAI | Pontos para avaliação jurídica |
|---|---|---|---|---|
| **Hermes** | MIT (`LICENSE`); GitHub API reporta `NOASSERTION` por aviso adicional | Aviso: forks/redistribuições precisam de client OAuth Google próprio e não podem reutilizar o client da Nous; dependências com licenças próprias | Baixo para o código MIT; manter aviso de copyright; revisar licenças de dependências (ex.: `firecrawl-anydoc`, SDKs) | Uso do nome/marca; obrigações de NOTICE de terceiros; licenças de plugins/skills instaladas de terceiros |
| **LearnHarness** | **AGPL-3.0-only** (`package.json`, `LICENSE`); `"private": true` | Documentação de licenças só cobre onnxruntime/sherpa-onnx em `docs/licenses/`; demais precisam de varredura | **Alto**: uso modificado como serviço acessível por rede pode exigir disponibilizar fonte da obra derivada; "private" não impede efeitos da AGPL em redistribuição/serviço | Se qualquer código/derivação seria incorporada; se basta usar como referência conceitual (reimplementação independente); compatibilidade AGPL com distribuição comercial do TributAI |
| **OpenMausBot** | Apache-2.0 (`LICENSE`) com carve-out: tudo em `enterprise/` sob OpenMausBot Enterprise License (source-available; produção exige chave; white-label exige acordo) | `NOTICE`, marcas (nome/mascote não licenciados pelo Apache); CLA para `enterprise/`; terceiros em `third_party/` e SBOM | Médio: usar somente a edição OSS (sem `enterprise/`) é previsto pelo projeto e provado em CI; não usar nome/marca; o fork pcedison está sujeito à mesma licença | Confirmar que nenhum arquivo de `enterprise/` seja importado; revisar `NOTICE`/SBOM; marca própria |
| **Mastra** | Apache-2.0 fora de `ee/` (`LICENSE.md`); conteúdo em `ee/` sob **Mastra Enterprise Edition License 2.0** (source-available, uso em produção não permitido sem licença; redistribuição não permitida) | Pacotes npm públicos `@mastra/*` são Apache-2.0 | Médio: manter `ee/` fora do build e não usar funcionalidades Enterprise sem licença; Apache exige avisos e NOTICE | Lista de funcionalidades Enterprise (por designação, não por nome); se algum pacote npm inclui código `ee/`; obrigações de NOTICE |
| **Letta Code** | Apache-2.0 (`letta-code/LICENSE`; `letta` LICENSE Apache-2.0) | Repositório antigo arquivado; skills embutidas têm licenças próprias (`src/skills/builtin/.../LICENSE`) | Baixo/Médio: Apache permite uso comercial; manter avisos; revisar licenças de skills e do SDK | Obrigações de NOTICE; uso de marca Letta |
| **Mem0** | Apache-2.0 (`LICENSE`) | Integrações/plugins têm licenças próprias (ex.: integração Hermes com licença própria); plataforma em nuvem é serviço separado | Baixo/Médio: biblioteca Apache; não usar a oferta Cloud sem contrato | Avisos/NOTICE; dependências (Qdrant Apache-2.0, etc.) |
| **LightRAG** | MIT (`LICENSE`) | Dependências: `lightrag-cli==1.5.9`, `google-genai`, `nano-vectordb`, `networkx` etc. com licenças próprias; WebUI tem dependências JS | Baixo: MIT; revisar dependências e avisos | Manter copyright; SBOM das dependências Python/JS |
| **Cognee** | Apache-2.0 (`LICENSE`, `NOTICE.md`) | Conectores sob suas próprias licenças em `cognee-connectors/.../LICENSE`; `licenses/` no repo | Baixo/Médio: Apache; revisar conectores e dependências (LanceDB, LiteLLM etc.) | NOTICE e licenças de conectores; uso do nome |
| **LangGraph** | MIT (`LICENSE`; npm MIT) | `langgraph-checkpoint-sqlite` MIT; `better-sqlite3` MIT | Baixo | Manter avisos |

**Pontos que exigem avaliação jurídica (sem conclusão definitiva):** (a) eventual uso de LearnHarness sob AGPL-3.0 em serviço de rede; (b) se qualquer parte de Mastra `ee/` ou OpenMausBot `enterprise/` seria acionada; (c) obrigações de NOTICE e patentes do Apache-2.0; (d) uso de marcas e de clientes OAuth de terceiros; (e) licenças de dependências transitivas, modelos e datasets; (f) política de contribuição/CLA e de SBOM. A matriz de licenças deve ser validada por assessoria jurídica antes de qualquer incorporação.

---

## 13. Compatibilidade com o TributAI

Legenda: **C** = Compatível; **CA** = Compatível com adaptações; **NC** = Não compatível; **NCp** = Não comprovado. Referência: arquitetura do TributAI na Etapa 01 (NestJS 11, Next.js 14, SQLite/Prisma, Ollama `qwen2.5:3b` + `nomic-embed-text`, VPS 4 vCPU/8 GB sem swap, sem Redis/PostgreSQL/Docker, conversas hoje persistentes e meta de torná-las transitórias).

| # | Pergunta | Hermes | LearnHarness | OpenMausBot | Mastra | Letta Code | Mem0 | LightRAG | Cognee | LangGraph |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Funciona com backend NestJS? | CA (serviço HTTP separado) | NC (app Next/Electron) | NC (Electron/harness) | CA (lib TS + adaptador NestJS alpha) | CA (SDK TS/App Server) | C (SDK TS) | CA (serviço Python) | CA (serviço Python) | C (lib JS) |
| 2 | Usa Ollama local? | C (endpoint `/v1`) | CA (endpoint custom; sem preset) | CA (só openai-compat sem tools) | C (`ollama-ai-provider-v2`) | NCp (só provider dev encontrado) | C (LLM+embedder) | C (`LLM_BINDING=ollama`) | CA (exige JSON estruturado; 8B) | CA (via cliente nos nós) |
| 3 | Trabalha com SQLite? | C (SQLite próprio + FTS5) | NC (JSON/JSONL) | C (`node:sqlite` próprio) | C (LibSQL local) | NC (arquivos JSON) | CA (histórico SQLite; vetor externo) | NC (JSON/Nano/NetworkX) | C (SQLite + embutidos) | C (checkpointer SQLite) |
| 4 | Funciona sem Redis? | C | C | C | C | C | C | C (Redis opcional) | C | C |
| 5 | Funciona sem PostgreSQL? | C | C | C | C | CA (modo local; self-host não comprovado) | C (vetor opcional) | C | C (padrão embutido) | C |
| 6 | Funciona sem Docker? | C | C | CA (recursos de VM/computer exigem Docker/Podman) | C | C | C | C | C | C |
| 7 | Executa como serviço independente? | C (gateway/API server) | CA (Next server, foco desktop) | C (harness headless) | C (server ou in-process) | C (App Server) | CA (SDK; servidor OSS separado) | C (API server) | C (FastAPI/MCP) | CA (lib; servidor via CLI/plataforma) |
| 8 | Integra por API? | C (OpenAI-compatível) | NCp (rotas Next internas) | C (MCP/companion, escopo limitado) | C (server API/MCP) | C (SDK/App Server) | C (SDK/REST) | C (API HTTP) | C (API HTTP) | CA (lib/SDK; LangGraph Server à parte) |
| 9 | Permite usar só módulos necessários? | CA (memory/skills modulares; loop monolítico) | NC (app monolítico) | NC (app monolítico) | C (pacotes independentes) | CA | C (só memória) | CA (pacote RAG) | CA (pipeline acoplado) | C (lib de orquestração) |
| 10 | Substitui componentes sem mexer no núcleo? | CA (providers/memory/terminal plugáveis) | NC | NC (drivers plugáveis, resto fechado) | C (storage/vetor/LLM/memória) | CA | C (LLM/embedder/vector/history) | C (storage/bindings) | CA (DBs por env; pipeline fixo) | C (nós/checkpointer) |
| 11 | Permite impedir persistência de conversas? | CA (sessões em SQLite por padrão; modo sem persistência não encontrado) | NC (chats duráveis) | NC (transcrições SQLite) | C (memória/storage opcionais) | CA (`ephemeral-conversations`, mas MemFS/blocos persistem) | CA (memória é o propósito; histórico desativável) | C (não guarda conversa) | CA (cache de sessão opcional) | C (checkpointer em memória ou ausente) |
| 12 | Mantém conhecimento do TributAI independente do agente? | CA (documentos ficam fora; memória separada) | CA (KB externo; grafo é do aprendiz) | CA (memória em MD separada) | C (Knowledge opcional; KB no SQLite do TributAI) | CA | C (memória separada do KB) | CA (KB no storage do LightRAG) | CA (KB nos bancos do Cognee) | C (não armazena conhecimento) |
| 13 | Atualiza o núcleo sem quebrar integrações? | CA (deps fixadas; API server sem garantia formal) | NC (`0.9.x`, alto churn, AGPL) | NC (`0.1.x`, alto churn; fork parado) | CA (`1.x` semver; adaptador/Knowledge alpha) | NCp (`0.x` diário; V1 arquivado) | CA (guia v2→v3) | CA (`1.5.x`; schema não comprovado) | CA (`1.6.x`; migrações alembic) | C (`1.x` estável, contrato de checkpointer) |
| 14 | Custo de manutenção da integração | **Alto** (sidecar Python, segurança de shell, skills, sem KB) | **Muito alto** (AGPL, reescrita) | **Muito alto** (CLIs/contas, Electron, fork) | **Médio** (TS in-process, pinagem, camada anti-corrupção, evitar `ee/`) | **Alto** (churn, nuvem, armazenamento JSON) | **Médio** (camada de memória; vetor + LLM de extração) | **Médio/Alto** (sidecar Python + LLM de extração) | **Alto** (sidecar Python, deps pesadas, 8B) | **Médio** (lib; construir agente/memória/RAG) |

### 13.1 Justificativa resumida por candidato

- **Hermes:** encaixa apenas como serviço externo OpenAI-compatible; traz shell/arquivos por padrão, não tem KB/RAG e usa SQLite próprio. Para o TributAI, o custo de segurança e de sincronização de conhecimento supera o ganho. **INFERÊNCIA.**
- **LearnHarness:** incompatível como componente (app Next/Electron monousuário, arquivos JSON, AGPL) — serve como referência de aprendizado, não como integração.
- **OpenMausBot:** fork parado e arquitetura dependente de CLIs/contas; a edição OSS do upstream é um produto completo, não uma biblioteca; MCP limitado não cobre as necessidades. Referência de controles (aprovação, memória, skills).
- **Mastra:** melhor aderência técnica direta: TypeScript no mesmo runtime, LibSQL/SQLite em arquivo, Ollama como provider, adaptador NestJS (alpha), módulos independentes e memória opcional. Riscos: alpha do adaptador e do Knowledge, churn de versões e carve-out `ee/`.
- **Letta Code:** bom SDK/CLI, porém migrou de repositório/arquitetura recentemente, usa arquivos JSON no modo local, não documenta Ollama como primeira classe e mistura memória autoeditada com estado do agente. **Não comprovado** para o nosso caso.
- **Mem0:** compatível como camada de memória no SDK TS; exige decidir vector store (o padrão em memória não persiste; Qdrant adiciona processo) e aceitar chamadas extras de LLM para extração. Não resolve conhecimento documental.
- **LightRAG:** bom RAG em grafo leve, mas exige sidecar Python, LLM de extração na ingestão e armazenamento próprio (sem SQLite). A API fica sem autenticação se não configurada.
- **Cognee:** bancos embutidos e grafo rico, mas o stack Python é pesado e o guia Ollama recomenda `llama3.1:8b`; risco de memória na VPS de 8 GB.
- **LangGraph:** melhor para orquestração durável e aprovação com SQLite, porém não oferece memória, skills, RAG nem agente prontos; o TributAI teria de construir tudo — o que contraria o objetivo de reduzir manutenção própria, a menos que usado como base mínima.

---

## 14. Comparação das quatro estratégias arquiteturais

### 14.1 Alternativa A — Desenvolvimento próprio

Construir no TributAI todos os componentes de agente, ferramentas, memória, aprendizado e RAG. A Etapa 01 mostra o ponto de partida (RAG BM25+embeddings opcionais, sem fila, sem grafo, sem aprovação).

| Critério | Avaliação |
|---|---|
| Complexidade | **Alta** (agente, loop de ferramentas, memória, ingestão, índice vetorial, fila, aprovação, testes) |
| Manutenção | **Alta** — 100% da correção e evolução sob responsabilidade própria (objetivo declarado é reduzir isso) |
| Segurança | **Controlável** — superfície mínima, ferramentas restritas, sem shell; depende de disciplina interna |
| Atualizações | **Autônomas** — sem dependência de terceiros; exige equipe própria |
| Dependência externa | **Baixa** |
| Consumo de recursos | **Baixo/Médio** — só o necessário; previsível |
| Facilidade de evolução | **Média** — liberdade total, porém conhecimento e padrões precisam ser inventados |
| Risco de incompatibilidade | **Baixo** |
| Custo de desenvolvimento | **Alto** — meses de engenharia para chegar perto do que frameworks já entregam |
| Risco de fork próprio | **Não se aplica** |

### 14.2 Alternativa B — Adoção integral

Adotar um projeto existente como núcleo principal (por exemplo, Hermes como agente principal + RAG próprio; ou LearnHarness/OpenMausBot como aplicação).

| Critério | Avaliação |
|---|---|
| Complexidade | **Baixa de início / Alta de adaptação** — o projeto traz muito, mas com modelo de dados, UI e premissas próprias |
| Manutenção | **Média/Alta** — depende de releases do projeto e de adaptações próprias; risco de conflitos com o TributAI |
| Segurança | **Crítica** — traz shell, arquivos e ferramentas amplas por padrão (Hermes/OpenMausBot/Letta), aumenta a superfície no VPS |
| Atualizações | **Reféns do projeto** — `0.x`/mudanças rápidas; personalizações dificultam atualizar |
| Dependência externa | **Alta** |
| Consumo de recursos | **Alto** — Electron, Python, CLIs, modelos maiores |
| Facilidade de evolução | **Baixa** para o domínio tributário (o produto não foi feito para isso) |
| Risco de incompatibilidade | **Alto** — acoplamento a schema, UI e formato de dados do projeto |
| Custo de desenvolvimento | **Médio/Alto** — integração profunda, licenciamento (AGPL/enterprise) |
| Risco de fork próprio | **Alto** — personalizar o núcleo leva a fork difícil de atualizar |

### 14.3 Alternativa C — Arquitetura híbrida (recomendada)

Adotar **Mastra** para os mecanismos genéricos (loop de agente, ferramentas, workflows, memória, RAG básico) e manter no TributAI o conhecimento tributário, a governança, a ingestão, a privacidade, a autenticação e a política de conversas transitórias — atrás de uma camada de interfaces própria.

| Critério | Avaliação |
|---|---|
| Complexidade | **Média** — dois mundos (framework TS + domínio TributAI) com fronteira clara |
| Manutenção | **Média/Baixa** — correções de loop/ferramentas/RAG vêm do framework; domínio fica próprio |
| Segurança | **Boa** — agente sem shell; ferramentas só para APIs internas; aprovação via workflow; área de risco isolada atrás de interfaces |
| Atualizações | **Controladas** — versões fixadas, testes de compatibilidade, homologação, rollback (Seção 17) |
| Dependência externa | **Média** — npm/Mastra; mitigada por camada anti-corrupção e dados fora do framework |
| Consumo de recursos | **Baixo/Médio** — in-process Node + libSQL + Ollama; sem serviços extras |
| Facilidade de evolução | **Alta** — conhecimento e regras evoluem no TributAI; mecanismos genéricos evoluem no framework |
| Risco de incompatibilidade | **Médio** — mitigado por pinagem semver, adaptador próprio e testes |
| Custo de desenvolvimento | **Médio** — integrar Mastra + construir ingestão/governança próprias |
| Risco de fork próprio | **Baixo** — proibido modificar arquivos internos do framework; só APIs públicas |

### 14.4 Alternativa D — Reutilização seletiva

Integrar/reproduzir apenas componentes específicos de projetos de referência sem adotar framework integralmente: padrão `SKILL.md`; primitiva de aprovação interrupt/resume do LangGraph (ou implementação própria equivalente); ledger/extração incremental do LearnHarness; journal/redação de memória do OpenMausBot; operações de dedup do Mem0; extração de PDF do Hermes.

| Critério | Avaliação |
|---|---|
| Complexidade | **Média/Alta** — várias peças heterogêneas para colar e testar |
| Manutenção | **Média** — peças menores, porém múltiplas origens e linguagens (Python/TS) |
| Segurança | **Boa** — cada peça pode ser auditada isoladamente; menos superfície que um framework completo |
| Atualizações | **Difícil** — sem release unificado; correções vêm de fontes distintas |
| Dependência externa | **Média** — muitas dependências dispersas |
| Consumo de recursos | **Baixo** — somente o que for usado |
| Facilidade de evolução | **Média** |
| Risco de incompatibilidade | **Médio/Alto** — como estimado, peças podem divergir |
| Custo de desenvolvimento | **Alto/Médio** — integrar padrões sem código compartilhado exige reimplementação |
| Risco de fork próprio | **Baixo/Médio** — AGPL do LearnHarness impede copiar código; reproduzir ideias é legítimo, mas exige cuidado |

### 14.5 Quadro-resumo das estratégias

| Critério | A — Próprio | B — Integral | C — Híbrida | D — Seletiva |
|---|---|---|---|---|
| Complexidade | Alta | Baixa/Alta | Média | Média/Alta |
| Manutenção | Alta | Média/Alta | Média/Baixa | Média |
| Segurança | Controlável | Crítica | Boa | Boa |
| Atualizações | Autônomas | Reféns | Controladas | Difícil |
| Dependência externa | Baixa | Alta | Média | Média |
| Consumo de recursos | Baixo/Médio | Alto | Baixo/Médio | Baixo |
| Facilidade de evolução | Média | Baixa | Alta | Média |
| Risco de incompatibilidade | Baixo | Alto | Médio | Médio/Alto |
| Custo de desenvolvimento | Alto | Médio/Alto | Médio | Alto/Médio |
| Risco de fork próprio | N/A | Alto | Baixo | Baixo/Médio |

**Conclusão (INFERÊNCIA):** a Alternativa **C** equilibra os objetivos declarados (reduzir manutenção própria, complexidade e risco de incompatibilidade) com a infraestrutura limitada e com a necessidade de governança tributária. A Alternativa **D** deve ser aplicada **dentro** da C para padrões e desenhos (não para copiar código AGPL ou acoplar frameworks concorrentes).

---

## 15. Matriz comparativa (notas de 0 a 10)

> Escala: 0 = ausente/inadequado; 10 = excelente para o contexto do TributAI. Notas baseadas em evidências coletadas em 2026-12-23. Onde não há informação suficiente, o critério é marcado **NCp** (Não comprovado). A linha do fork reaproveita o código do upstream, mas penaliza manutenção/atualização por estar defasada desde 2026-09-15.

### 15.1 Primeira metade

| Projeto | Maturidade | Manutenção | Segurança | Memória | Aprendizado | Skills |
|---|---|---|---|---|---|---|
| Hermes | 8 | 8 | 6 | 6 | 7 | 9 |
| LearnHarness | 4 | 5 | 4 | 5 | 8 | 6 |
| OpenMausBot (fork pcedison) | 3 | 1 | 5 | 6 | 5 | 7 |
| OpenMausBot (upstream) | 7 | 8 | 7 | 6 | 5 | 7 |
| Mastra | 7 | 8 | 5 | 8 | 5 | 4 |
| Letta Code | 7 | 6 | 5 | 8 | 8 | 8 |
| Mem0 | 8 | 7 | 4 | 9 | 6 | 1 |
| LightRAG | 8 | 7 | 4 | 6 | 4 | 1 |
| Cognee | 7 | 8 | 5 | 8 | 6 | 1 |
| LangGraph | 9 | 9 | 5 | 5 | 2 | 2 |

### 15.2 Segunda metade

| Projeto | RAG | Integração | Eficiência de recursos | Licenciamento | Facilidade de atualização | Independência arquitetural |
|---|---|---|---|---|---|---|
| Hermes | 4 | 4 | 5 | 9 | 5 | 5 |
| LearnHarness | 4 | 2 | 4 | 1 | 3 | 3 |
| OpenMausBot (fork pcedison) | 2 | 2 | 3 | 6 | 1 | 3 |
| OpenMausBot (upstream) | 2 | 2 | 3 | 6 | 3 | 3 |
| Mastra | 8 | 9 | 8 | 8 | 7 | 8 |
| Letta Code | 4 | 3 | 5 | 9 | 5 | 4 |
| Mem0 | 5 | 6 | 6 | 9 | 6 | 7 |
| LightRAG | 8 | 4 | 5 | 9 | 6 | 6 |
| Cognee | 7 | 4 | 4 | 8 | 6 | 5 |
| LangGraph | 2 | 9 | 8 | 9 | 8 | 9 |

### 15.3 Justificativa das notas (por critério)

- **Maturidade:** Hermes 8 (v1.0.8, 10.361 arquivos de teste, 100+ contribuidores, mas 1.0 recente). LearnHarness 4 (criado em 2026-10-16, v0.9.3). Fork 3 (snapshot completo, porém 3 meses defasado). Upstream 7 (v0.1.215, 292 testes de servidor, ainda 0.1.x desde 2026-08). Mastra 7 (desde 2024, 1.91.0, 9.072 "test-ish", porém Knowledge e adaptador NestJS alpha). Letta Code 7 (linhagem MemGPT, 0.34.117, 576 "test-ish", mas mudou de repositório/arquitetura). Mem0 8 (desde 2023, v2.2.1, 227 "test-ish"). LightRAG 8 (EMNLP2025, 1.5.8, 102 "test-ish"). Cognee 7 (desde 2023, 1.6.18, 2.360 "test-ish"). LangGraph 9 (1.3.6, "Production/Stable" no pyproject, 260 "test-ish").
- **Manutenção:** LangGraph 9 (releases em 2026-12-18/22, topo 24,0%, 424 issues abertas). Hermes 8 (milhares de commits/semana, releases canárias; perde por 22,4 mil issues, 35,9 mil PRs abertos, 48,8% no topo e 4 avisos). Mastra 8 (semanal, topo é bot 11,2%, 486 abertas/7.754 fechadas). Upstream 8 (releases semanais). Cognee 8 (semanal, 28,8% no topo). Mem0/LightRAG 7 (ativos, mas 70,8% no topo no LightRAG; release do Mem0 de setembro). Letta Code 6 (diário, mas churn alto). LearnHarness 5 (CI forte, porém 79,5% no fundador e 458 abertas vs 141 fechadas). Fork 1 (12 semanas sem commits, sem releases).
- **Segurança:** Upstream 7 (broker, pareamento, loopback, VM/container, redação, permissões 0600). Hermes 6 (modelo de ameaças exemplar, mas terminal no host e heurísticas). Mastra/Letta/Cognee/LangGraph 5 (sem fronteira própria; no caso de Mastra há primitiva de aprovação e ferramentas controladas). LearnHarness 4 (plugins sem sandbox, sem auth multiusuário). Mem0/LightRAG 4 (LightRAG sem auth por padrão; extração por LLM). Fork 5 (mesmos controles, sem correções recentes). Nota limitada a evidências documentais; auditoria de código não realizada.
- **Memória:** Mem0 9 (dedup/update/histórico/escopos). Mastra 8 (4 modos de memória + threads multi-usuário). Letta 8 (blocos em git + dreaming). Cognee 8 (grafo+vetor+proveniência). Hermes/Upstream/LightRAG 6 (memória pessoal ou KB sem governança). LearnHarness 5 (grafo do aprendiz). LangGraph 5 (só estado). Fork 6 (igual ao upstream).
- **Aprendizado:** LearnHarness 8 (ledger + extração contínua + modelo inferido + avaliação). Letta 8 (skill learning, dreaming). Hermes 7 (criação autônoma de skills + curador). Mem0/Cognee 6 (consolidação/grafo). Mastra/Upstream 5. LightRAG 4. LangGraph 2 (não aprende; estado apenas). Fork 5.
- **Skills:** Hermes 9 (SKILL.md, hub, disclosure progressivo, curadoria). Letta 8 (skill learning, `/skill-creator`). Upstream/Fork 7 (propostas com revisão humana, import desabilitado com scan, mas limitado a SKILL.md). LearnHarness 6 (skills manuais no repo). Mastra 4 (tools/MCP; não é abstração de skill). Mem0/LightRAG/Cognee/LangGraph 1 (inválido para skills).
- **RAG:** Mastra 8 (chunking, embeddings, rerank, vetor libSQL, Knowledge alpha). LightRAG 8 (grafo+vetor leve, multimodal via MinerU/Docling). Cognee 7 (grafo+vetor, porém pesado). Mem0 5 (memória, não documentos). Hermes/LearnHarness/Letta 4 (extração por ferramenta, sem RAG documental). Upstream/Fork 2 (só FTS5 de sessão). LangGraph 2 (nenhum RAG).
- **Integração:** Mastra 9 (TS, NestJS, LibSQL, Ollama, sem serviços externos). LangGraph 9 (lib JS, checkpointer SQLite, baixo acoplamento). Mem0 6 (SDK TS; vetor externo). Hermes/LightRAG/Cognee 4 (sidecar; limitações próprias). Letta 3 (JSON, Ollama não comprovado). LearnHarness/Upstream/Fork 2 (app monousuário/CLIs externos).
- **Eficiência de recursos:** Mastra/LangGraph 8 (biblioteca em processo + arquivo SQLite; sem medição real). Mem0 6 (SDK + possível Qdrant + LLM extra). Hermes/Letta/LightRAG 5 (Python/Node + modelo; estimativa). LearnHarness/Cognee 4 (stack pesado/8B). Upstream/Fork 3 (Electron + CLIs + VMs).
- **Licenciamento:** Hermes/Letta/Mem0/LightRAG/LangGraph 9 (MIT/Apache-2.0 sem carve-out de runtime). Mastra/Cognee/Upstream 8/8/6 (Apache com `ee/`, Apache com conectores, Apache com `enterprise/` e marca). Fork 6 (mesma do upstream). LearnHarness 1 (AGPL-3.0-only).
- **Facilidade de atualização:** LangGraph 8 (`1.x`, semver, checkpointer). Mastra 7 (`1.x` semver; alpha e churn). Mem0/LightRAG/Cognee 6 (migrações e releases, schema em evolução). Hermes/Letta 5 (deps fixadas/ganchos no Hermes; `0.x` diário e V1 arquivado no Letta). LearnHarness 3 (`0.9.x`, alto churn, AGPL). Upstream 3 (`0.1.x`, churn). Fork 1 (parado).
- **Independência arquitetural:** LangGraph 9 (sem dados próprios, só estado). Mastra 8 (conhecimento opcional/externo, interfaces). Mem0 7 (camada isolada). LightRAG 6 (exportável, mas storage próprio). Hermes/Cognee 5. Letta 4. LearnHarness 3. Upstream/Fork 3 (produto completo).

### 15.4 Melhores por dimensão

| Pergunta | Resposta | Justificativa curta |
|---|---|---|
| Melhor projeto como **núcleo de agente** | **Mastra** | TypeScript no processo NestJS, Ollama, libSQL/SQLite, memória e workflows com aprovação; Apache-2.0 (core). Ressalva: adaptador NestJS alpha. |
| Melhor projeto como **referência de memória** | **Mem0** (referência); **Mastra Memory** (implementação) | Mem0 tem operações completas de extração, dedup, histórico e escopos; Mastra Memory entrega working/semantic/observational e threads multi-usuário. |
| Melhor projeto como **referência de aprendizado** | **LearnHarness** | Ledger de eventos + extração contínua em background com checkpoints + grafo de domínio + avaliação; usar como referência conceitual, sem copiar código (AGPL). Complemento: skills autônomas do Hermes. |
| Melhor projeto para **skills** | **Hermes** | `SKILL.md`, hub, disclosure progressivo e curadoria; governança de revisão inspirada no OpenMausBot. |
| Melhor projeto em **manutenção** | **LangGraph** | `1.x` estável, releases a cada poucos dias, menor concentração no topo (24,0%), empresa mantenedora. |
| Melhor projeto em **segurança** | **OpenMausBot (upstream)** | Controles implementados de aprovação, pareamento e isolamento; Hermes tem o melhor modelo de ameaças documentado. Nenhum deve receber acesso amplo ao VPS. |
| Melhor alternativa para a **infraestrutura do TributAI** | **Mastra (Alternativa C)** | Menor custo de integração com NestJS/SQLite/Ollama em 4 vCPU/8 GB, mantendo o conhecimento no TributAI. |

---

## 16. Riscos e dependências

| ID | Risco | Probabilidade | Impacto | Evidência/Base | Mitigação sugerida |
|---|---|---|---|---|---|
| R-01 | **Agente com acesso a shell/arquivos no VPS** permite leitura de `.env`, banco e backups via prompt injection | Média (se habilitado) | **CRÍTICO/ALTO** | Hermes `SECURITY.md`; Letta/CLIs; conteúdo de links do TributAI já não é confiável (Etapa 01, P-10) | Não conceder shell; ferramentas só para APIs internas; processo separado sem segredos; bloqueio de rede de saída |
| R-02 | **Mudanças de API/versão** do framework quebram integração | Média/Alta | Médio/Alto | Mastra `ee/` alpha Knowledge/NestJS; releases semanais; `0.x` em LearnHarness/OpenMausBot/Letta | Versões exatas, lockfile, camada anti-corrupção, suíte de compatibilidade, homologação, rollback |
| R-03 | **Projeto abandonado ou pouco mantido** | Baixa/Média (Mastra tem empresa) | Alto | Fork pcedison parado; LearnHarness single-maintainer; LightRAG 70,8% topo; Letta migrou de repo | Monitorar releases/avisos; plano de saída via interfaces próprias e dados no TributAI |
| R-04 | **Licenciamento**: AGPL, carve-outs enterprise, marcas | Média | Alto | LearnHarness AGPL-3.0-only; Mastra `ee/`; OpenMausBot `enterprise/`; Hermes aviso OAuth | Excluir LearnHarness do código; não usar `ee/`/`enterprise/`; parecer jurídico (Seção 12) |
| R-05 | **Consumo de RAM/CPU** acima de 8 GB sem swap | Média | Alto | Etapa 01: 8 GB sem swap, histórico de OOM com 7b; Hermes exige 8 GB mín. e tool calling 9B; Cognee recomenda 8B | Medir PoC; manter modelo 3B + embeddings; fila de concorrência; swap/limites; vetor local; não rodar sidecar Python |
| R-06 | **Persistência de conversas** contrária à política de transitoriedade | Alta se configurado padrão | Médio/Alto | Hermes/LearnHarness/OpenMausBot/Letta persistem por padrão; Etapa 01 P-01 (ALTO) | Usar Mastra sem `Memory` persistente ou com storage com TTL/expurgo; manter política no TributAI |
| R-07 | **Envenenamento de memória/conhecimento** por auto-edição do agente | Média | Médio/Alto | Letta/Hermes editam memória; Mem0 extrai por LLM; conteúdo externo | Conhecimento só entra após aprovação humana; memória do agente separada do KB; revisão e versão |
| R-08 | **Qualidade de extração/estruturação** com modelo 3B | Alta | Médio | Cognee exige JSON estruturado e valida 8B; LightRAG/Mem0 usam LLM na ingestão; Hermes alerta 3B sem tool calling | Não usar extração por LLM como único método; validar com conjunto de perguntas; fallback lexical; considerar modelo maior sob demanda |
| R-09 | **Prompt injection via conteúdo tributário/link** | Média | Médio | Etapa 01 P-10; documentos vão para o prompt | Delimitação forte, conteúdo tratado como dados, ferramentas com mínimo privilégio, aprovação para ações |
| R-10 | **Complexidade de atualização** do framework escolhido | Média | Médio | Mastra churn; alpha adapters | Fixar versão, testar em homologação, atualizar em janela planejada, backup antes |
| R-11 | **Perda de dados/estado** em atualização | Baixa/Média | Alto | Etapa 01 P-04 (chunks apagados sem transação); frameworks com storage próprio | Conhecimento no SQLite do TributAI com migrações; backup/restauração testados; não guardar KB só no framework |
| R-12 | **Dependência de contas/serviços externos** | Alta em OpenMausBot/Hermes | Médio | OpenMausBot exige CLIs/assinaturas; Hermes tem telemetria/portal opcionais | Não adotar como núcleo; manter Ollama local e sem chaves externas obrigatórias |
| R-13 | **Dependências vulneráveis/supply chain** | Média | Médio/Alto | Hermes fixa deps por causa de incidentes; 4 avisos recentes; dependências npm/Python numerosas | Dependabot/npm audit, SBOM, lockfile, allowlist, revisão de atualizações, evitar pacotes sem manutenção |
| R-14 | **IA/skills maliciosas ou com credenciais** | Baixa/Média | Médio | Hermes/Letta instalam skills de URLs; OpenMausBot importa desabilitado com scan | Somente skills internas revisadas; nenhuma instalação automática; varredura e assinatura |

**Dependências externas relevantes:** Node 22+ (Mastra exige ≥22.13; VPS tem 22.24.0), Ollama e modelos `qwen2.5:3b`/`nomic-embed-text`, npm registry, GitHub (código/releases/avisos), libSQL (SQLite-compatível, pacote npm) e modelo de embeddings local. Para alternativas descartadas: Python 3.11+, Docker/Podman, CLIs `claude`/`codex`/`grok`, contas Letta Cloud, Qdrant, modelos 8B.

---

## 17. Recomendação técnica

### 17.1 Recomendação principal

Adotar a **Alternativa C (híbrida)** com **`mastra-ai/mastra` como núcleo dos mecanismos genéricos de agente** (loop, ferramentas, workflows, memória, RAG básico) e manter no TributAI o que é específico e crítico:

**Permanece no TributAI:**
- banco SQLite/Prisma e **modelo de conhecimento aprovado** (documentos, chunks/entidades, versões, fontes, status de aprovação, validade, relações, deduplicação);
- pipeline de **ingestão** (texto, HTML seguro, PDF/DOCX no futuro, OCR/transcrição sob demanda) com fila/worker;
- **governança**: rascunho → revisão humana → aprovado/obsoleto; trilha de auditoria;
- **autenticação/RBAC**, Privacy Guard, política de **conversas transitórias** (retenção/expurgo), backups e observabilidade;
- **ferramentas internas tipadas** (buscar conhecimento, listar atualizações, pedir aprovação), sem shell/arquivos do host;
- tabelas `Conversation`/`Message` apenas se/se enquanto a política de retenção permitir (o frontend atual nem usa histórico salvo; Etapa 01, P-01).

**Vai para o Mastra (atrás de interfaces próprias):**
- execução do turno do agente, ferramentas, workflows com suspensão/aprovação, memória curta/estruturada, chunking/embeddings/rerank e roteamento de modelos;
- **não usar `ee/`** (licença Enterprise) nem `Knowledge` alpha como armazenamento oficial;
- **não persistir conversas no framework** se a política exigir transitoriedade: usar `Memory` desligada ou storage com TTL/expurgo gerenciado pelo TributAI; se memória de curto prazo for necessária, manter em memória do processo/sessão e descartar;
- pinar versões exatas e encapsular imports em um único módulo/porta (`AgentRuntimePort`, `ToolPort`, `MemoryPort`, `RetrievalPort`).

**Por que Mastra e não os obrigatórios:** atende NestJS/TypeScript sem sidecar, SQLite/libSQL, Ollama local, sem Redis/PostgreSQL/Docker, com menor custo de integração e licença Apache-2.0 no core. Os obrigatórios entram como **fontes de padrões** (skills `SKILL.md` e curadoria do Hermes; governança de skills/journal/redação do OpenMausBot; ledger/extração incremental do LearnHarness — somente ideias, sem copiar código AGPL).

**Condições de decisão (se qualquer uma falhar, migrar para a Alternativa D):**
1. PoC de Mastra com `Memory` opcional, `LibSQLStore` e `LibSQLVector` em arquivo, modelo `qwen2.5:3b` + `nomic-embed-text` via Ollama, sem exceder o orçamento de RAM/latência aceito na VPS (Seção 18).
2. Validação do adaptador `@mastra/nestjs` (alpha) ou uso direto de `@mastra/core` dentro do NestJS sem adaptador.
3. Parecer jurídico sobre Apache-2.0 + carve-out `ee/` e dependências.

### 17.2 Arquitetura alvo proposta

```mermaid
flowchart LR
    U[Usuário / Frontend Next.js] --> N[Nginx]
    N --> BE[NestJS Backend]
    BE --> AUTH[Auth/RBAC + Privacy Guard]
    BE --> KB[(SQLite TributAI<br/>conhecimento aprovado + governança)]
    BE --> ING[Fila/Worker de ingestão<br/>texto, HTML, PDF...]
    ING --> KB
    ING --> OL[Ollama<br/>qwen2.5:3b + nomic-embed-text]
    BE --> PORT[Portas internas<br/>AgentRuntime / Tool / Retrieval / Memory]
    PORT --> MA[Mastra in-process<br/>Agents + Workflows + Memory + RAG]
    MA --> ST[(LibSQL local<br/>opcional / TTL ou sem conversa)]
    MA --> VEC[(LibSQLVector ou índice próprio)]
    MA --> OL
    MA --> TOOLS[Ferramentas internas tipadas<br/>sem shell/arquivos]
    TOOLS --> KB
    MA --> APROVA[Workflow suspend/resume<br/>aprovação humana]
```

### 17.3 Proposta de gerenciamento de versões e atualizações

| Prática | Como aplicar no TributAI |
|---|---|
| Núcleo em versão fixada | `package-lock.json` + versões exatas (`@mastra/core`, `@mastra/memory`, `@mastra/libsql`, `@mastra/rag`, `ollama-ai-provider-v2`); `npm ci` no build/instalador; sem ranges flutuantes |
| Atualizar por releases oficiais | Somente versões publicadas (npm/GitHub Releases); ler changelog/release notes; nunca apontar para branch `main` nem para `alpha` em produção |
| Monitorar vulnerabilidades | `npm audit`/Dependabot ou equivalente no CI; acompanhar GitHub Security Advisories dos projetos e do npm; alerta mensal no calendário de operação |
| Testes de compatibilidade | Suíte automatizada com perguntas/respostas de referência (golden set), smoke de health, chat, ingestão, busca, aprovação e autorização; rodar contra a versão candidata antes de qualquer update |
| Validar em homologação | Segunda instância local/porta separada ou diretório temporário com cópia do banco; mesma VPS em janela sem usuários ou máquina de teste; comparar RAM/latência |
| Reverter atualizações | Backup do banco + `git` do instalador + lockfile anterior; reinstalar versão anterior (`npm ci` com lock antigo); migrações do TributAI sempre reversíveis/testadas |
| Integrações próprias separadas | Todo uso do Mastra isolado em `agent/` atrás de interfaces; nenhum import de Mastra em controllers/serviços de domínio; ferramentas e prompts versionados no repositório do TributAI |
| Evitar modificações internas | Nunca editar arquivos em `node_modules`/código do framework; contribuições ou correções vão no nosso wrapper; usar padrão de adaptador; registrar exceções em documento próprio |

```mermaid
flowchart LR
    R[Release oficial detectada] --> C[Ler changelog + avisos]
    C --> H[Homologação: npm ci + suíte de compatibilidade]
    H -->|falha| X[Rejeitar / manter versão atual]
    H -->|passa| A[Aprovação da mudança]
    A --> B[Backup do banco + snapshot]
    B --> D[Deploy da versão + migrações]
    D --> E[Monitorar erros/latência/RAM]
    E -->|regressão| RB[Rollback: versão + backup]
    E -->|ok| OK[Documentar versão e data]
```

### 17.4 Cenários de continuidade

| Cenário | O que acontece com o TributAI |
|---|---|
| **Projeto-base sem manutenção por 12 meses** | O código fixado continua funcionando no VPS enquanto Node/Ollama atuais forem compatíveis. Surgem riscos: dependências sem correções (npm audit apita), adaptação a mudanças de sistema/modelo não lançadas, e atraso de melhorias. Como o conhecimento e as regras ficam no TributAI e não no framework, o produto continua operando; a equipe pode manter um fork mínimo ou substituir o executor pelas interfaces próprias. **INFERÊNCIA.** |
| **Atualização incompatível publicada** | A versão fixada em `package-lock.json` não é alterada automaticamente. A suíte de compatibilidade em homologação detecta a quebra e a atualização é rejeitada; produção permanece na versão anterior. Se uma atualização for aplicada, o rollback usa versão anterior + backup do banco. **INFERÊNCIA.** |
| **Projeto-base abandonado** | Aciona-se o plano de saída: congelar versão, assumir correções críticas no wrapper (sem alterar o núcleo), avaliar migração para a Alternativa D/LangGraph ou implementação própria do loop de agente. O banco de conhecimento aprovado, a ingestão e a governança não são perdidos, pois nunca ficaram dependentes do formato do framework. **INFERÊNCIA.** |

### 17.5 Alternativa de contingência

Se a PoC de Mastra falhar (RAM/latência ou adaptador alpha), usar a **Alternativa D**: `langgraph` (JS, MIT) apenas para orquestração/aprovação com checkpointer SQLite ou um loop de agente próprio pequeno, mantendo RAG no SQLite existente e adotando os padrões de skills/memória/ledger selecionados. Nesse caso, o esforço de desenvolvimento aumenta, mas a segurança e a independência dos dados permanecem.

---

## 18. Pontos que precisam de validação prática

| # | Validação proposta | Critério de aceite sugerido | Método |
|---|---|---|---|
| 1 | Consumo de RAM/CPU do Mastra in-process no NestJS a partir da VPS (4 vCPU/8 GB, sem swap) | Sem OOM; pico de RSS aceitável ao lado de backend atual (~185 MB), Next (~110 MB), Ollama + `qwen2.5:3b` (est. ~2 GB) e `nomic-embed-text` | Medir `ps`/`free -m` em repouso, chat único, 2 chats simultâneos, ingestão com embeddings |
| 2 | Suporte real a `qwen2.5:3b` via `ollama-ai-provider-v2` (tool calling e modo JSON) | Respostas com ferramentas quando necessário; fallback seguro quando o modelo não emitir tool call | Teste com perguntas de referência e ferramentas mockadas |
| 3 | Latência de resposta e de busca vetorial | Comparar com baseline atual (registro histórico de 30–40 s com 3b; não remedido) | Conjunto de 20–50 perguntas reais e medição por etapa |
| 4 | LibSQL como armazenamento e vetor local em arquivo | Persistência, filtros de metadados e busca funcionando; crescimento controlado | Ingestão de 5 documentos atuais (1.139 chunks) + 1 PDF |
| 5 | Adaptador `@mastra/nestjs` (alpha) × uso direto de `@mastra/core` | Escolher o menor acoplamento; sem conflito de rotas/guards com NestJS | Spike de integração |
| 6 | Memória transitória | Nenhuma mensagem/conversa persistida além do TTL definido; expurgo comprovado | Logs e inspeção do SQLite/LibSQL após TTL |
| 7 | Qualidade de RAG no domínio tributário | Comparar BM25 atual + 2 trechos com Mastra RAG (topK 8, embeddings, rerank) | Golden set de perguntas com resposta/fontes esperadas |
| 8 | Extração de PDF/DOCX na VPS | Amostra de PDFs tributários convertida com qualidade; tempo e memória medidos | Script de teste com lotes de tamanhos diferentes |
| 9 | Licenciamento | Nenhum arquivo `ee/`/`enterprise/` presente ou acionado; SBOM revisado; parecer jurídico emitido | Varredura de pacotes, `npm ls`, revisão jurídica |
| 10 | Dependências e vulnerabilidades | `npm audit` sem alertas críticos/alto abertos sem mitigação | CI + varredura |
| 11 | Aprovação humana em workflow | Suspensão/resumo e aprovação/ recusa registrados e auditáveis | Teste integrado com operador |
| 12 | Rollback | Restaurar versão anterior + backup do banco em homologação sem perda | Simulação de falha |
| 13 | Isolamento de segurança | Agente não tem shell/arquivos; ferramentas só para APIs internas; conteúdo externo não altera permissões | Revisão de código + teste de prompt injection |
| 14 | Concorrência/fila | Chat + ingestão simultâneos sem OOM e sem corrupção de estado | Teste de carga leve (2–3 sessões) |
| 15 | Acompanhamento do projeto-base | Alertas de releases e avisos de segurança funcionando | Configurar monitoramento |
| 16 | Hindsight e LlamaIndex (pendentes) | Decidir se há ganho em revisar depois | Pesquisa complementar futura |

> Nenhum item acima foi executado nesta etapa; todos dependem de autorização para a Etapa 03.

---

## 19. Referências

Todas as URLs foram consultadas em **2026-12-23**.

### 19.1 Projetos obrigatórios

1. Hermes Agent — repositório: https://github.com/NousResearch/hermes-agent
   - Arquitetura: `apps/docs/content/en/developer-guide/architecture.md` (https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/developer-guide/architecture.md)
   - Ollama local: `apps/docs/content/en/guides/local-ollama-setup.md`
   - Memória: `agent/memory_manager.py`, `agent/memory_provider.py`, `apps/docs/content/en/getting-started/memory-explained.md`, `apps/docs/content/en/user-guide/features/honcho.md`
   - Skills: `apps/docs/content/en/guides/work-with-skills.md`, `apps/docs/content/en/developer-guide/creating-skills.md`
   - Segurança: `SECURITY.md`, `apps/docs/content/en/user-guide/security.md`
   - API server: `gateway/platforms/api_server.py`, `apps/docs/content/en/user-guide/features/api-server.md`
   - Extração de documentos: `apps/docs/content/en/user-guide/features/document-extraction.md`
   - Licença: `LICENSE`; manifesto `pyproject.toml`; releases https://github.com/NousResearch/hermes-agent/releases
   - API: https://api.github.com/repos/NousResearch/hermes-agent (e subendpoints citados na Seção 2)

2. LearnHarness — repositório: https://github.com/amosblomqvist/learnharness
   - Arquitetura: `docs/architecture.md`, `docs/vision.md`, `docs/plugin-architecture.md`
   - Provedores customizados: `docs/custom-providers.md`
   - Armazenamento: `config.ts`, `src/store/chats.ts`, `src/store/graph.ts`
   - Skills: `skills/learnharness/SKILL.md`, `skills/learnharness/scripts/graph.py`, `skills/learnharness/scripts/sessions.py`
   - Licença: `LICENSE`, `package.json`; CI `.github/workflows/ci.yml`
   - Releases: https://github.com/amosblomqvist/learnharness/releases

3. OpenMausBot — fork: https://github.com/pcedison/openmausbot; upstream: https://github.com/milind-soni/OpenMausBot
   - README, `LICENSING.md`, `LICENSE`, `SECURITY.md`, `package.json`
   - Memória: `docs/memory.md`, `server/message-db.ts`, `server/store.ts`
   - Aprovação: `docs/approval-levels.md`; self-hosting: `docs/self-hosting.md`, `docs/deploy-vps.md`
   - Skills: `server/drivers/agents-proxy.ts:812`, `server/index.ts:14139-14140`
   - Engines: `docs/custom-engines.md`; MCP: `docs/mcp-server.md`
   - Releases upstream: https://github.com/milind-soni/OpenMausBot/releases

### 19.2 Alternativas analisadas

4. Mastra — https://github.com/mastra-ai/mastra
   - `LICENSE.md`, `ee/LICENSE`, `package.json`, `packages/core/package.json`, `packages/memory/package.json`, `server-adapters/nestjs/package.json`
   - Docs: `docs/src/content/en/docs/memory/overview.mdx`, `semantic-recall.mdx`, `docs/knowledge/overview.mdx`, `reference/rag/overview.mdx`, `reference/rag/rerank.mdx`, `docs/integrations/databases/libsql.mdx`, `vectors/libsql.mdx`, `docs/models/providers/ollama.mdx`
   - npm: https://www.npmjs.com/package/@mastra/core, `@mastra/memory`, `@mastra/libsql`, `@mastra/nestjs`, `ollama-ai-provider-v2`

5. Letta / Letta Code — https://github.com/letta-ai/letta e https://github.com/letta-ai/letta-code
   - `letta`: `README.md`, `LICENSE`; `letta-code`: `README.md`, `LICENSE`, `package.json`, `src/backend/local/local-store.ts`, `src/backend/dev/pi-ollama-provider.ts`
   - npm: https://www.npmjs.com/package/@letta-ai/letta-code

6. Mem0 — https://github.com/mem0ai/mem0
   - `LICENSE`, `pyproject.toml`, `SECURITY.md`, `mem0-ts/README.md`, `mem0-ts/package.json`, `mem0-ts/src/oss/src/config/defaults.ts`, `mem0-ts/src/oss/src/storage/SQLiteManager.ts`
   - Docs: `docs/components/llms/models/ollama.mdx`, `docs/cookbooks/companions/local-companion-ollama.mdx`
   - npm: https://www.npmjs.com/package/mem0ai

7. LightRAG — https://github.com/HKUDS/LightRAG
   - `LICENSE`, `pyproject.toml`, `README.md`, `env.example`, `lightrag/lightrag.py` (linhas 890-899), `lightrag/kg/`, `lightrag/llm/ollama.py`, `lightrag/api/routers/ollama_api.py`

8. Cognee — https://github.com/topoteretes/cognee
   - `LICENSE`, `NOTICE.md`, `pyproject.toml`, `.env.template`, `docs/ollama_models.md`, `examples/guides/local_ollama_example.py`

9. LangGraph — https://github.com/langchain-ai/langgraph
   - `LICENSE`, `libs/langgraph/pyproject.toml`, `libs/checkpoint-sqlite/`, releases
   - npm: https://www.npmjs.com/package/@langchain/langgraph e `@langchain/langgraph-checkpoint-sqlite`

### 19.3 Triados e não aprofundados

10. LlamaIndex — https://github.com/run-llama/llama_index (API do GitHub; metadados).
11. Open WebUI — https://github.com/open-webui/open-webui (API do GitHub; metadados).
12. Hindsight — referência em OpenMausBot; endpoint consultado retornou redirecionamento; não investigado.

### 19.4 Referências internas do TributAI

13. `relatorios/tributai/01-auditoria-tecnica-atual.md` (Etapa 01).
14. `backend/src/rag/rag.service.ts`, `backend/src/chat/chat.controller.ts`, `backend/prisma/schema.prisma`, `install.sh`, `deploy/nginx/tributai.conf.tpl` (conforme Etapa 01).

---

## Anexo A — Evidências brutas coletadas (2026-12-23)

### A.1 Metadados principais

```text
NousResearch/hermes-agent
  created 2025-07-22 | pushed 2026-12-23 | license API NOASSERTION (MIT + aviso)
  stars 275626 | forks 63080 | open_issues_count 58304
  issues open 22420 / closed 24470 | PRs open 35871
  contributors amostra 100 | total contrib 75108 | top1 teknium1 36656 (48.8%) | top3 64.2%
  releases: v1.0.8 2026-12-20; canary.20261222T064612Z-v1.0.8 2026-12-22
  participation (12 sem): 3667,3032,3180,2971,1844,5726,6735,2569,3203,4487,4481,3996
  community health 75 | advisories 4 (GHSA-jhq9-2fj9-wjvq high 2026-12-16; GHSA-p22p-9ph6-gmrh high 2026-11-19; GHSA-rfch-f32v-386j medium 2026-12-07)
  clone commit daade848aa69a257e4f646d5cb1ff6a27c408441 | pyproject version 1.0.6 | py files 14575 | tests py 10361 | tests/ entries 141

amosblomqvist/learnharness
  created 2026-10-16 | pushed 2026-12-20 | license AGPL-3.0 | package version 0.9.3
  stars 18968 | forks 2207 | open_issues_count 1063
  issues open 458 / closed 141 | PRs open 605
  contributors 73 | total 1504 | top1 amosblomqvist 1195 (79.5%) | top3 83.9%
  releases: v0.9.3 2026-12-21; v0.9.2 2026-12-17; v0.9.1 2026-12-16; v0.9.0 2026-12-15; v0.8.0 2026-12-05
  participation (12 sem): 120,49,18,135,206,139,66,72,8,66,59,52
  clone commit 0f4252e283bce5b37b1f91fe8e6f505287e307d5 | ts/tsx files 1207 | tests entries 528 | workflows 4

pcedison/openmausbot
  fork=true | parent/source milind-soni/OpenMausBot | created 2026-09-15 | pushed 2026-09-15
  stars 0 | forks 0 | releases [] | participation 12 sem = 0
  clone commit 0101f1c29407ee77298d787536363c987ad429e2 (2026-09-16) | package version 0.1.81
  contributors no histórico 81 | top1 milind-soni 1150

milind-soni/OpenMausBot (upstream)
  created 2026-08-11 | pushed 2026-12-23 | license Apache-2.0
  stars 33177 | forks 4793 | open_issues_count 1667
  issues open 1299 / closed 1085 | PRs open 368
  contributors amostra 100 | total 16313 | top1 milind-soni 9287 (56.9%) | top3 70.4%
  releases: v0.1.215 2026-12-23; v0.1.213 2026-12-20; v0.1.212 2026-12-19; v0.1.211 2026-12-18
  participation (12 sem): 544,909,1289,1367,775,1884,2045,1826,1656,885,437,280
  community health 100 | server *.test.ts 292

mastra-ai/mastra
  created 2024-08-06 | pushed 2026-12-23 | license NOASSERTION (Apache-2.0 + ee/ Enterprise)
  stars 30352 | forks 3258 | open_issues_count 912
  issues open 486 / closed 7754 | contributors amostra 100 | total 24856 | top1 bot 11.2% | top3 28.7%
  releases @mastra/core@1.91.0 2026-12-18; 1.90.0 2026-12-17; 1.89.0 2026-12-10
  tree files 33261 | test-ish 9072 | workflows 39 | engines node >=22.13.0

letta-ai/letta-code
  created 2025-10-25 | pushed 2026-12-23 | license Apache-2.0
  stars 4060 | forks 504 | issues open 32 / closed 750 | releases v0.34.117 2026-12-23
  npm @letta-ai/letta-code 0.34.117 | engines node ^22.23.4 || ^24.22.1 || ^26.15.1, bun >=1.3.2
  tree files 2726 | test-ish 576 | workflows 20

mem0ai/mem0
  created 2023-06-20 | pushed 2026-12-16 | license Apache-2.0
  stars 70876 | forks 8490 | open_issues_count 1269 | issues open 674
  contributors amostra 100 | total 2339 | top1 19.4% | top3 38.6%
  releases v2.2.1 / ts-v3.3.1 2026-09-25 | npm mem0ai 3.3.1 | py >=3.10,<4.0

HKUDS/LightRAG
  created 2024-10-02 | pushed 2026-12-22 | license MIT
  stars 41297 | forks 5956 | open_issues_count 322 | issues open 203
  contributors amostra 100 | total 13678 | top1 danielaskdd 9683 (70.8%) | top3 80.1%
  releases v1.5.9rc2 2026-12-09; v1.5.8 2026-11-23 | py >=3.11

Topoteretes/cognee
  created 2023-08-16 | pushed 2026-12-23 | license Apache-2.0
  stars 34150 | forks 3642 | open_issues_count 616 | issues open 201
  contributors amostra 100 | total 13633 | top1 28.8% | top3 59.7%
  releases v1.6.18 2026-12-22; v1.6.17 2026-12-18; v1.6.16 2026-12-17; v1.6.15 2026-12-16
  tree files 6858 | test-ish 2360 | workflows 71

langchain-ai/langgraph
  created 2023-08-09 | pushed 2026-12-22 | license MIT
  stars 46693 | forks 8153 | open_issues_count 558 | issues open 424
  contributors amostra 100 | total 7226 | top1 24.0% | top3 45.9%
  releases 1.3.6 2026-12-22; checkpoint==4.4.2 2026-12-22 | py >=3.11
  npm @langchain/langgraph 1.8.2 MIT node >=18 | @langchain/langgraph-checkpoint-sqlite 1.1.1 MIT node >=18 (better-sqlite3)
  tree files 875 | test-ish 260 | workflows 17
```

### A.2 Configurações e trechos citados

- Hermes `pyproject.toml`: `requires-python = ">=3.11,<3.15"`, `license = "MIT"`, dependências com pin exato `==`.
- Hermes `SECURITY.md`: "The only security boundary against an adversarial LLM is the operating system."
- Hermes `apps/docs/content/en/guides/local-ollama-setup.md`: tabela RAM mín. 8 GB (3B), recomendado 32+ GB (27B+), CPU mín. 4 núcleos; "A 9B model on a modern 8-core CPU gives ~10 tokens/sec"; `llama3.2:3b` marcado "No" para tool calling.
- Hermes `apps/docs/content/en/user-guide/features/api-server.md`: `API_SERVER_ENABLED=true`, `API_SERVER_KEY=...`, servidor em `http://127.0.0.1:8642`, endpoint OpenAI-compatível em `/v1`.
- LearnHarness `docs/custom-providers.md`: "LearnHarness does not append `/v1`"; "There is no model-name inference, Ollama preset..."; "Desktop capability/same-origin browser checks are not multi-user authentication."
- LearnHarness `docs/plugin-architecture.md`: "Plugins are trusted local code... the plugin API is not a filesystem/network sandbox or resource-isolation guarantee."
- LearnHarness `config.ts`: `DATA_ROOT` = `LH_DATA_DIR` ou `data`; `chats`, `graph`; `LEDGER_FILES` nodes/chains/sessions/coverage em JSONL.
- LearnHarness `package.json`: `"license": "AGPL-3.0-only"`, `"private": true`, `next ^16.4.6`, `electron ^44.9.3`, `pdfjs-dist`, `sherpa-onnx-node`.
- OpenMausBot `package.json`: `"license": "Apache-2.0"`, `engines.node >=24`, `packageManager pnpm@10.33.0`, scripts `test` com `vitest run`.
- OpenMausBot `server/message-db.ts`: `node:sqlite` (`DatabaseSync`), `messages.db`, WAL, tabelas `messages`, `thread_state`, `chat_followups`, `ensureRecallIndex`, `ensureMemoryIndex`.
- OpenMausBot `docs/memory.md`: `MEMORY.md` primeiras 200 linhas ou 24 KB no system prompt; arquivos de tema não carregados automaticamente; logs diários; journal com undo; redação de credenciais.
- OpenMausBot `docs/custom-engines.md`: `openai-compat` — "no tool calls, so bots on these instances answer and write, but don't operate computers or connected apps."
- OpenMausBot `docs/self-hosting.md`: harness solto em loopback, "any process that can reach 127.0.0.1:8799 has full control".
- OpenMausBot `LICENSING.md`: `enterprise/` sob OpenMausBot Enterprise License (source-available; produção exige chave; white-label exige acordo); marcas fora do Apache.
- OpenMausBot `docs/deploy-vps.md`: deploy com Docker Compose + Caddy; `ENGINES=@anthropic-ai/claude-code @openai/codex`.
- Mastra `LICENSE.md`: Apache-2.0 fora de `ee/`; `ee/LICENSE`: Mastra Enterprise Edition License 2.0 (source-available; "não permite Production Use, nem redistribuição").
- Mastra `docs/src/content/en/docs/knowledge/overview.mdx`: Knowledge em alpha, grafo de páginas/notas/escopos, "no built-in importers", "cannot expire old pages".
- Mastra `docs/src/content/en/docs/memory/overview.mdx`: requires storage provider (`@mastra/libsql`); observational memory, working memory, multi-user threads, memory processors.
- Mastra `docs/src/content/en/integrations/databases/libsql.mdx`: `LibSQLStore({ url: 'file:./storage.db' })`; `vectors/libsql.mdx`: `LibSQLVector` em arquivo local/Turso.
- Mastra `docs/src/content/en/models/providers/ollama.mdx`: instalar `ollama-ai-provider-v2`; passar instância do provider.
- Letta `README.md`: código atual em `letta-code`; `archive` guarda o V1 API server aposentado.
- Letta Code `package.json`: `@letta-ai/letta-code` 0.34.117, Apache-2.0, engines Node `^22.23.4 || ^24.22.1 || ^26.15.1`.
- Mem0 `mem0-ts/src/oss/src/config/defaults.ts`: embedder OpenAI, `vectorStore.provider="memory"`, `llm.provider="openai"`, `historyStore.provider="sqlite"` (`memory.db`).
- Mem0 `docs/cookbooks/companions/local-companion-ollama.mdx`: vetor Qdrant em localhost; LLM e embedder Ollama (`llama3.1:latest`, `nomic-embed-text:latest`).
- LightRAG `lightrag/lightrag.py:890-899`: `kv_storage="JsonKVStorage"`, `vector_storage="NanoVectorDBStorage"`, `graph_storage="NetworkXStorage"`, `doc_status_storage="JsonDocStatusStorage"`.
- LightRAG `env.example:176-230`: sem `AUTH_ACCOUNTS`/`LIGHTRAG_API_KEY` o servidor roda sem autenticação (alerta de segurança).
- Cognee `.env.template`: "Default databases (SQLite, LanceDB, Ladybug)"; `DB_PROVIDER="sqlite"`; `GRAPH_DATABASE_PROVIDER="kuzu"`; `VECTOR_DB_PROVIDER="lancedb"`.
- Cognee `docs/ollama_models.md`: `LLM_PROVIDER=ollama`, `llama3.1:8b`, `nomic-embed-text`, `LLM_ENDPOINT=http://localhost:11434`; alerta sobre structured output.
- LangGraph `libs/langgraph/pyproject.toml`: `version 1.3.6`, `requires-python >=3.11`, `license = "MIT"`; `libs/checkpoint-sqlite/`; npm `@langchain/langgraph-checkpoint-sqlite` 1.1.1.

---

## Anexo B — Comandos de reprodução (sem escrita no repositório do TributAI)

```bash
# 1. Clones rasos em pasta temporária
mkdir -p /tmp/tributai-audit02 && cd /tmp/tributai-audit02
git clone --depth 1 https://github.com/NousResearch/hermes-agent.git
git clone --depth 1 https://github.com/amosblomqvist/learnharness.git
git clone --depth 1 https://github.com/pcedison/openmausbot.git

# 2. Metadados e manutenção (API GitHub, 2026-12-23)
curl -s https://api.github.com/repos/NousResearch/hermes-agent
curl -s "https://api.github.com/repos/NousResearch/hermes-agent/releases?per_page=8"
curl -s "https://api.github.com/repos/NousResearch/hermes-agent/contributors?per_page=100&anon=1"
curl -s https://api.github.com/repos/NousResearch/hermes-agent/stats/participation
curl -s "https://api.github.com/search/issues?q=repo:NousResearch/hermes-agent+type:issue+state:open"
# (repetir para amosblomqvist/learnharness, pcedison/openmausbot e milind-soni/OpenMausBot)

# 3. Arquivos das alternativas (exemplos)
curl -sL https://raw.githubusercontent.com/mastra-ai/mastra/main/LICENSE.md
curl -sL https://raw.githubusercontent.com/mastra-ai/mastra/main/ee/LICENSE
curl -sL https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/knowledge/overview.mdx
curl -sL https://raw.githubusercontent.com/HKUDS/LightRAG/main/lightrag/lightrag.py | grep -n "JsonKVStorage\|NanoVectorDBStorage\|NetworkXStorage"
curl -sL https://raw.githubusercontent.com/topoteretes/cognee/main/.env.template
curl -sL https://registry.npmjs.org/@langchain/langgraph-checkpoint-sqlite/latest
```

---

## Anexo C — Separação entre fatos, inferências e lacunas

| Conclusão | Classificação | Base |
|---|---|---|
| Os três projetos obrigatórios têm finalidades diferentes | **FATO** | Código, README e arquitetura de cada um (Seção 3) |
| `pcedison/openmausbot` é fork parado do upstream ativo | **FATO** | API GitHub (`fork`, `parent`, datas e participação) |
| LearnHarness é AGPL-3.0-only e monousuário | **FATO** | `package.json`, `LICENSE`, `docs/custom-providers.md`, `docs/plugin-architecture.md` |
| Mastra suporta Ollama, LibSQL local e tem adaptador NestJS (alpha) | **FATO** | npm, docs e `server-adapters/nestjs` |
| Mastra é o melhor custo de integração para o TributAI | **INFERÊNCIA** | Matriz de compatibilidade (Seção 13) + requisitos da Etapa 01 |
| Hermes exigiria modelo com tool calling para uso agentic pleno, pressionando 8 GB | **INFERÊNCIA** | Tabela do guia Ollama + arquitetura de ferramentas |
| Cognee recomendado com `llama3.1:8b` pode exceder 8 GB | **INFERÊNCIA** | `docs/ollama_models.md` + Etapa 01 (8 GB sem swap) |
| Consumo real de RAM/CPU e latência de qualquer candidato | **NÃO COMPROVADO** | Nenhuma execução/benchmark realizado |
| Tempo de resposta a issues/PRs | **NÃO COMPROVADO** | Contagens agregadas apenas |
| Ollama como suporte de primeira classe no Letta Code | **NÃO COMPROVADO** | Apenas provider em `src/backend/dev/` encontrado |
| Suporte a SQLite nativo no LightRAG | **NÃO ENCONTRADO** | Árvore sem backend SQLite; padrões em arquivo |
| Hindsight e análise profunda de LlamaIndex/Open WebUI | **NÃO INVESTIGADO** | Fora do corte de escopo / redirecionamento |
| Licenciamento definitivo | **PENDENTE DE AVALIAÇÃO JURÍDICA** | Seção 12 |

---

*Fim do relatório da Etapa 02. Nenhuma implementação foi realizada; a Etapa 03 depende de auditoria deste relatório e autorização do usuário.*
