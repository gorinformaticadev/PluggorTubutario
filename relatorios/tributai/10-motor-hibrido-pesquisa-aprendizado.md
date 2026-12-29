# Etapa 10 — Motor de inteligência híbrida, pesquisa autônoma, otimização RAG e aprendizado governado

Data: 2026-12-29
Branch: `audit/tributai`

## 1. Auditoria do motor atual (antes da mudança)

### Gargalos encontrados
- **Busca sobre todos os chunks a cada pergunta:** `RagService.search` fazia `chunk.findMany` de todos os trechos do escopo e tokenizava/contava termos de todos eles em cada consulta (`backend/src/rag/rag.service.ts`).
- **BM25 recalculado do zero:** `df`, `idf`, `avgLen` e mapas de contagem eram reconstruídos a cada pergunta, sem cache nem índice invertido.
- **Custo de tokenização:** normalização de acentos, remoção de stopwords e radicalização simples rodavam para todos os chunks em cada busca. Em bases grandes isso domina a latência.
- **Sem expansão semântica:** não havia sinônimos, abreviações (NF-e, DAS, IBS/CBS, GDOOR/Gweb) nem reformulação de consulta. Só casamento lexical exato (com radical).
- **Embeddings:** `OLLAMA_EMBED_MODEL` era opcional e **não era gravado pelo instalador**. Produção tinha o valor configurado manualmente. Além disso, `Chunk` não guardava modelo nem dimensão, então vetores de modelos diferentes podiam se misturar sem aviso e não havia diagnóstico nem reindexação.
- **Sem fallback:** se a base não tivesse trecho, o chat devolvia mensagem fixa de "não encontrei". Não havia resposta geral nem pesquisa externa.
- **Sem pesquisa externa:** `link-fetcher` só lia links cadastrados por administradores. Não havia busca na internet, múltiplas fontes nem citação/comparação de fontes externas.
- **Sem aprendizado governado a partir do chat:** a governança (`SharedKnowledge`) só aceitava rascunhos manuais; respostas novas não viravam proposta para revisão.
- **Um provedor fixo:** `LlmService` falava apenas com Ollama (`/api/generate`, `/api/chat`, `/api/embeddings`), com `stream: false`.
- **Sem transmissão progressiva:** o frontend só recebia a resposta completa após o modelo terminar.
- **Outras observações:** a atualização de documento gerava embeddings dentro de uma transação do banco; o proxy Nginx não desativava buffer, o que atrapalharia SSE.

## 2. Implementação

### 2.1 Busca híbrida otimizada (`backend/src/rag/rag.service.ts`)
- **Índice lexical em cache por escopo** (`global` ou `org:<id>`), com postings por termo, título e `avgLen`. Cache invalidado em ingestão, edição, exclusão e reindexação, com TTL de 60 s para múltiplas instâncias.
- **Seleção de candidatos por postings** em vez de percorrer todos os chunks; a tokenização só ocorre quando o índice é construído.
- **Expansão semântica** por dicionário de sinônimos/abreviações em português (`backend/src/rag/query-expansion.ts`), com peso menor (0,45) que os termos originais.
- **Híbrido:** BM25 + cosseno de embeddings. Candidatos sem termo lexical mas com similaridade ≥ 0,55 entram pela via semântica. Vetores de modelo diferente do configurado são ignorados na busca.
- **Chunk** ganhou `embeddingModel` e `embeddingDim` (migração SQLite e PostgreSQL).
- **Diagnóstico e reindexação:** `GET /api/documents/embeddings/stats` e `POST /api/documents/reindex-embeddings` (SUPER_ADMIN).
- Embeddings de edição são gerados antes da transação do banco.

### 2.2 Pesquisa autônoma multi-fonte (`backend/src/rag/web-search.service.ts`)
- Acionada automaticamente quando a busca interna não retorna trechos.
- Provedores plugáveis por ambiente: `SEARXNG_URL`, `BRAVE_SEARCH_API_KEY`, `TAVILY_API_KEY` e, sem chave, DuckDuckGo HTML + Wikipedia.
- Seleciona resultados de hosts distintos, lê as páginas com o leitor seguro existente (mesmas proteções SSRF) e mantém o trecho do buscador como fallback.
- Filtra URLs privadas/localhost antes de qualquer acesso (`isPublicHttpUrl`) e cacheia consultas por 5 minutos.
- Limites por `WEB_SEARCH_ENABLED`, `WEB_SEARCH_MAX_RESULTS` (1–8) e `WEB_SEARCH_PAGE_CHARS`.

### 2.3 Resposta geral e propostas de conhecimento
- Sem base e sem resultado web, o assistente responde com conhecimento geral deixando explícito que não há documento cadastrado.
- Respostas gerais e web geram **proposta** (`KnowledgeProposal`) com pergunta, resposta, fontes e origem (`general`/`web`).
- Endpoints `/api/proposals` (listar/criar/aprovar/rejeitar). Aprovação exige administrador do escopo, impede autor de revisar a própria proposta, indexa o conteúdo como documento (`source = proposta:<id>`) e registra auditoria (`knowledge.proposal.*`). UI de revisão adicionada em Governança.
- Endpoint e mensagens de chat retornam `sources` com `kind` (`base`/`web`) e `mode`.

### 2.4 Múltiplos provedores/modelos e streaming (`backend/src/llm/llm.service.ts`)
- `LLM_PROVIDER=ollama|openai` (compatível com OpenAI, OpenRouter, Groq etc.), `LLM_API_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_FAST_MODEL`, `LLM_EMBED_PROVIDER`.
- Mantido o mesmo contrato de `generate`, `chat`, `embed`, semáforo e tratamento de erros; `/api/health` expõe provedor, modelo e status da busca web.
- `chatStream` em NDJSON (Ollama) e SSE (OpenAI-compatível).
- Novo endpoint `POST /api/chat/stream` (SSE) com eventos `meta`, `sources`, `token`, `done`/`error`; persiste a conversa ao final e aplica o Privacy Guard. O frontend usa streaming e cai para `POST /api/chat` se necessário.
- Nginx: `proxy_buffering off` e `gzip off` em `/api/` para não segurar SSE.

### 2.5 Instalador e documentação
- `install.sh`: `--embed-model` (padrão `nomic-embed-text`), download do modelo de embeddings, gravação de `OLLAMA_EMBED_MODEL` e `WEB_SEARCH_ENABLED=true` em instalações novas e preenchimento em atualizações sem sobrescrever valores existentes.
- `docs/OPERACAO-SEGURANCA.md` e `README.md` atualizados com as novas variáveis e o funcionamento.

## 3. Validação executada
- `bash -n install.sh`: OK.
- `npm run build` no backend (TypeScript): OK.
- `npm run build` no frontend (Next.js): OK.
- `prisma validate` (SQLite e PostgreSQL): OK; `prisma generate` para ambos: OK.
- `node --test tests/stage10.hybrid.test.mjs`: 9/9 aprovados (sinônimos, cache do índice, metadados/reindexação de embeddings, parser/filtro SSRF da busca web, fallback geral com proposta, streaming SSE do controller, aprovação/rejeição de propostas, provedor OpenAI-compatível, streaming Ollama/OpenAI).
- Regressão: `tests/stage06.chat.privacy.test.mjs` 7/7 e `tests/stage055.unit.test.mjs` 13/13 aprovados.

## 4. Não validado neste ambiente
- Pesquisa web real contra os provedores externos e geração real com o modelo no VPS (testes usaram respostas simuladas de rede).
- Aplicação das migrações e do novo instalador no servidor de produção não foi executada nesta etapa (sem acesso/deploy autorizado).
- Interface de streaming e a seção de propostas não foram abertas em navegador; o build validou tipos/compilação.
