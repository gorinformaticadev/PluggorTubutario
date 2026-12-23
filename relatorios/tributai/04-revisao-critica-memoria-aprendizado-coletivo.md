# Revisão Crítica da Arquitetura de Memória e Aprendizado Coletivo (Etapa 04)

- **Data da análise:** 2026-12-23
- **Repositório do TributAI:** `https://github.com/gorinformaticadev/PluggorTubutario`
- **Branch de trabalho:** `audit/tributai` (branch central de auditoria)
- **Commit base desta etapa:** `99e7e001682b6cbd26f84a375120fefbb05dc9a1` (relatório da Etapa 03)
- **Relatórios base (lidos e preservados sem alteração):**
  - `relatorios/tributai/01-auditoria-tecnica-atual.md` (Etapa 01, commit `294c239c34eb3efed910aab4d1db62c564a3c3e0`)
  - `relatorios/tributai/02-auditoria-projetos-referencia.md` (Etapa 02, commit `f4d745e86634acdb33bb0fbe0b217c1eda2e36a1`)
  - `relatorios/tributai/03-arquitetura-memoria-aprendizado-coletivo.md` (Etapa 03, commit `99e7e001682b6cbd26f84a375120fefbb05dc9a1`)
- **Natureza desta etapa:** revisão crítica e documentação. Nenhum código, dependência, schema, migração, banco, configuração da VPS/Ollama, agente, deploy ou PoC foi alterado ou executado.
- **Deliverável:** este relatório complementar. Os relatórios 01, 02 e 03 não são sobrescritos.

### Legenda de classificação das recomendações

| Etiqueta | Significado | Efeito |
|---|---|---|
| **[REQ]** | **Requisito obrigatório.** Condição de aprovação da arquitetura e da futura implementação. | Violação bloqueia aprovação. |
| **[REC]** | **Recomendação técnica.** Prática indicada; pode ser ajustada com justificativa registrada. | Não bloqueia sozinha. |
| **[HIP]** | **Hipótese a validar.** Precisa de PoC, medição ou prova documental. | Não pode ser tratada como decisão aprovada. |
| **[DEC]** | **Decisão pendente.** Exige decisão humana (produto, jurídico ou técnica). | Não pode ser tratada como decidida. |

### Legenda de classificação da evidência

| Etiqueta | Significado |
|---|---|
| **[FATO]** | Observado em código, Git local/remoto consultado, documento ou registro oficial em 2026-12-23. |
| **[DOC]** | Consta em documentação oficial de terceiros; pode divergir da implementação. |
| **[INF]** | Inferência técnica derivada dos fatos; sujeita a validação. |
| **[NCp]** | Não comprovado no escopo examinado. |

---

## 1. Resumo executivo

A Etapa 03 foi aprovada com ressalvas. Esta revisão transforma as ressalvas em requisitos técnicos verificáveis e corrige três pontos conceituais que, se implementados como estavam, gerariam risco de vazamento, de conhecimento tributário incorreto e de exclusão incompleta.

**Correções conceituais principais**

1. **Aprendizado coletivo não produz conhecimento tributário.** Recorrência de perguntas mede demanda, dúvida ou lacuna, e não comprova correção de uma resposta tributária. Estatística de conversa **nunca** vira fato tributário. O pipeline passa a gerar somente **sinal de demanda**, **lacuna de conhecimento** e **proposta de pesquisa**. Conhecimento compartilhado só existe após **pesquisa de fundamentação**, **proposta redigida com fontes**, **revisão humana técnica** e **aprovação registrada**. A indexação no RAG ocorre somente depois da aprovação (Seções 4 e 10).
2. **HMAC não é anonimização.** O identificador derivado por HMAC é **pseudonimização**: é estável, permite correlacionar registros entre períodos e assuntos, e quem possui a chave pode relacioná-lo ao usuário. Além disso, temas específicos permitem reidentificação indireta e um limiar de três usuários não garante anonimato. A arquitetura revisada elimina o hash estável por usuário do desenho padrão, elimina dados desnecessários antes da agregação, suprime temas raros e limita correlação temporal. O termo "anonimizado" deixa de ser usado para esse mecanismo (Seção 5).
3. **Isolamento exige integridade no banco e nas consultas, não apenas no prompt.** Filtros escopados no código são necessários, mas insuficientes se o banco aceitar vínculos incoerentes e se `currentVersionId` não tiver integridade. Esta revisão exige chaves estrangeiras compostas entre dono e entidade, restrições de coerência entre `Conversation` e `Message`, impedimento de acesso direto ao `PrismaService` fora dos repositórios escopados, filtro de dono em toda consulta vetorial e regras próprias para cache, filas, jobs e ferramentas (Seções 6 e 7).

**Correções de versionamento e exclusão**

4. **Versão é a fonte de verdade do conteúdo; a entidade principal guarda apenas metadados e a versão vigente.** O relatório 03 duplicava `content` em `UserMemory` e `MemoryVersion`. A revisão remove a cópia e exige que toda leitura de conteúdo atual use a versão vigente. `currentVersionId` recebe chave estrangeira composta para impedir ponteiro para versão de outra memória ou conhecimento, e a troca de versão ocorre em transação com sincronização de índice por *outbox* (Seção 8).
5. **Exclusão e retenção precisam ser reconciliadas com o direito de eliminação.** Versões antigas para auditoria não podem reter conteúdo pessoal indefinidamente. A revisão define exclusão em cadeia, tombstone, carência, expurgo físico, tratamento de backups e regra de não reintrodução após restauração. Políticas de retenção continuam como hipóteses técnicas, não como decisões jurídicas (Seção 9).
6. **A PoC recebe o Teste G (governança do conhecimento coletivo).** Os Testes A–F da Etapa 03 são preservados; o Teste G comprova que o sistema identifica recorrência sem publicar conhecimento tributário e que a indexação só ocorre após aprovação com proveniência (Seção 11).

**Hipóteses, decisões pendentes e estado do Git**

7. **Mastra continua como hipótese técnica**, não como tecnologia aprovada para produção. Mantém-se o papel de runtime opcional atrás de portas internas, sem memória persistente oficial e sem rotas de memória expostas. A aprovação depende de PoC real com critérios objetivos de isolamento, retenção, compatibilidade com Ollama/SQLite, RAM, CPU e concorrência (Seção 12.6).
8. **Divergência de Git registrada sem atribuição de autoria.** A Etapa 03 declara que nenhum push foi realizado, mas o remoto `origin/audit/tributai` existe no mesmo commit `99e7e00` (Seção 2.3). Esta etapa apenas registra o estado observado; nenhum push ou exclusão de branch remota é feito.

**O que esta etapa não é:** não é implementação, não é migração, não é execução da PoC e não aprova a Etapa 05. Toda recomendação abaixo está etiquetada como [REQ], [REC], [HIP] ou [DEC].

---

## 2. Referência aos relatórios anteriores

### 2.1 Relatórios base e uso nesta etapa

| Relatório | Conteúdo usado | Relação com esta etapa |
|---|---|---|
| `01-auditoria-tecnica-atual.md` | Arquitetura atual (NestJS + Next.js + SQLite/Prisma + Ollama), achados P-01 a P-18, limites da VPS 4 vCPU/8 GB sem swap | Verifica que a arquitetura revisada continua compatível com o estado atual; nenhum achado é reaberto |
| `02-auditoria-projetos-referencia.md` | Mastra, Mem0, LangGraph, Hermes, LearnHarness, OpenMausBot, LightRAG, Cognee; licenças e manutenção | Mantém a decisão de não adotar projetos como núcleo; Mastra permanece hipótese |
| `03-arquitetura-memoria-aprendizado-coletivo.md` | Proposta de três camadas, entidades, isolamento, governança, PoC A–F, métricas e referências [R01]–[R30] | Base das ressalvas; os números [Rxx], D-xx, Q-xx e Testes A–F deste relatório referem-se ao relatório 03 quando indicado |

Os relatórios 01, 02 e 03 permanecem intactos. Este relatório usa a numeração de referências do relatório 03 (Seção 20) e acrescenta referências próprias com prefixo **R4-** quando necessário.

### 2.2 Estado do Git observado antes desta etapa (2026-12-23)

Branch atual: `audit/tributai`. Working tree limpo. Commits locais e remotos observados (`git branch -a -vv`, `git ls-remote --heads origin`):

| Ref | Commit | Observação |
|---|---|---|
| `audit/tributai` (local) | `99e7e001682b6cbd26f84a375120fefbb05dc9a1` | Branch de trabalho; rastreando `origin/audit/tributai` |
| `origin/audit/tributai` | `99e7e001682b6cbd26f84a375120fefbb05dc9a1` | Existe no remoto no mesmo SHA do relatório 03 |
| `main` (local) e `origin/main` | `51937986bb03b799473b274d57a99ce3a0878182` | Produção aprovada; intacta |
| `origin/audit/tributai-etapa-01` | `294c239c34eb3efed910aab4d1db62c564a3c3e0` | Commit da Etapa 01; ancestral de `audit/tributai` |
| `origin/audit/tributai-etapa-02` | `f4d745e86634acdb33bb0fbe0b217c1eda2e36a1` | Commit da Etapa 02; ancestral de `audit/tributai` |

**Relatórios preservados:** `git log` confirma a sequência linear `main` → `294c239` (Etapa 01) → `f4d745e` (Etapa 02) → `99e7e00` (Etapa 03) na branch central, com `main` inalterada.

### 2.3 Divergência sobre o push da Etapa 03 [FATO]

- O relatório 03 (Anexo B.2) e o relatório desta auditoria registram que "nenhum push foi realizado nesta etapa (aguardando autorização explícita)".
- O estado observado hoje mostra `origin/audit/tributai` no remoto público com o **mesmo commit** `99e7e001682b6cbd26f84a375120fefbb05dc9a1`, e a branch local `audit/tributai` configurada para rastrear `origin/audit/tributai`.
- **Não há evidência no escopo examinado** de quem realizou o envio, quando ou por qual mecanismo (push manual, sincronização externa, automação ou outro). Este relatório **não atribui autoria**.
- Consequências: a afirmação "nenhum push foi realizado" do relatório 03 não corresponde ao estado remoto observado; o remoto já contém os relatórios 01, 02 e 03; a política "não fazer push sem autorização expressa" precisa ser reconciliada com esse fato.
- **Registro desta etapa:** [REQ] não executar push nesta etapa; [DEC] o responsável pela auditoria deve confirmar se o envio de `audit/tributai` foi autorizado e reconciliar o registro histórico, sem reescrever commits já publicados. Ver Anexo A.

### 2.4 Política de branches antigas [DEC]

A política de branches antigas permanece pendente. Nesta etapa apenas se inventaria e se recomenda, sem excluir nada:

| Branch remota | Situação | Recomendação |
|---|---|---|
| `origin/audit/tributai-etapa-01` | Aponta para `294c239`, ancestral da branch central | [REC] Manter como registro histórico ou, após autorização expressa, excluir somente depois de confirmar que o relatório 01 está preservado na branch central e em backups. A exclusão remota não é feita nesta etapa |
| `origin/audit/tributai-etapa-02` | Aponta para `f4d745e`, ancestral da branch central | [REC] Mesma regra; nenhuma exclusão sem autorização expressa |
| `origin/audit/tributai` | Branch central; contém os relatórios 01, 02 e 03 | [REQ] Branch oficial de auditoria para as próximas etapas; nenhum merge com `main` |

Critério de reconciliação proposta [DEC]: confirmar que (a) os relatórios estão na branch central, (b) os commits das branches antigas são ancestrais dela, (c) existe backup ou aprovação formal para retirar os nomes antigos. Enquanto a decisão não existir, as branches remotas antigas ficam como estão.

---

## 3. Lista das ressalvas da Etapa 03

| ID | Ressalva | Onde aparece no relatório 03 | Gravidade | Correção nesta etapa |
|---|---|---|---|---|
| **RV-01** | Pipeline de aprendizado coletivo permite que padrão estatístico gere candidato de "conhecimento" e, após revisão, vire conhecimento compartilhado; o texto sugere conteúdo preparado a partir das estatísticas, sem exigir pesquisa de fundamentação nem fonte confiável | Seção 6.2 (itens 3, 4, 7) e D-08 | **Crítica** | Seção 4: separação formal de sinal de demanda, lacuna, pesquisa, proposta, revisão, aprovação e indexação; proibição de estatística virar fato tributário |
| **RV-02** | HMAC estável por usuário tratado como "sinal sem conteúdo"; limiar de 3 usuários usado como se garantisse não reidentificação; não há regra para temas raros, correlação entre janelas nem eliminação de dados antes da agregação | Seções 4.1, 6.2 (itens 1, 2, 9), 14.2 | **Alta** | Seção 5: pseudonimização declarada, minimização antes da agregação, supressão de temas raros, hash rotativo por época, retenção e exclusão de sinais |
| **RV-03** | Isolamento multiusuário apoiado em filtros de serviço; coerência `Message`/`Conversation` verificada "no serviço"; sem chave estrangeira composta de dono; sem regra para impedir uso do `PrismaService` cru; cache/fila recebem tratamento breve | Seções 8.1, 8.6, 9.3, 9.4, 9.6 | **Alta** | Seções 6 e 7: integridade referencial, repositórios escopados, cenários de vazamento, regras para cache, fila, jobs, ferramentas e subagentes |
| **RV-04** | Conteúdo duplicado em `UserMemory.content` e `MemoryVersion.content`; `currentVersionId` sem chave estrangeira; sincronização de índice/embeddings fora da mesma garantia transacional | Seções 8.2, 8.3, 8.5, 14.1 | **Alta** | Seção 8: versão como fonte de verdade, FK composta em `currentVersionId`, criação/troca transacional, outbox de indexação, concorrência otimista e consultas que exigem versão vigente |
| **RV-05** | Retenção de versões antigas para auditoria/rollback sem conciliação com eliminação; carência de 7 dias mantém nova cópia; exclusão de candidatos, sinais derivados e fila pendente pouco definida; backup tratado apenas como "replay de tombstone" sem modelo de tombstone | Seções 9.7, 13.2, 14.2, 14.3 | **Alta** | Seção 9: cadeia de exclusão, tipos de exclusão, tombstone, expurgo, restore e retenção como hipótese técnica |
| **RV-06** | PoC sem teste de governança do conhecimento coletivo; critérios de aprovação não exigem fonte, revisor, proveniência e indexação pós-aprovação | Seções 15 e 16 | **Alta** | Seção 11: Teste G com cenário, critérios de reprovação, métricas e evidências |
| **RV-07** | Mastra tratado como "runtime opcional" sem lista objetiva de critérios para aprovar ou rejeitar seu uso; faltam critérios de retenção e de isolamento nos testes | Seções 3.2, 9.5, 11.3, 15.4 | Média | Seção 12.6: critérios objetivos de aprovação/rejeição da hipótese Mastra |
| **RV-08** | Governança editorial sem metadados mínimos obrigatórios de proveniência para conhecimento compartilhado (fonte, data, responsável pela revisão, versão, status) e sem fluxo formal de pesquisa | Seções 6.2, 8.3, D-08 | **Alta** | Seções 4 e 10: fluxo de governança completo, campos obrigatórios e segregação de funções |
| **RV-09** | Termos como "sinal sem conteúdo" e "tema normalizado" podem esconder conteúdo sensível (tema jurídico ou tributário específico pode identificar pessoa, empresa ou caso) | Seções 4.1, 6.2 | Média | Seção 5: taxonomia fechada de temas, nível mínimo de abstração, supressão de cauda longa |
| **RV-10** | Declaração de "nenhum push" diverge do estado remoto observado | Anexo B.2 | Média (governança) | Seção 2.3 e Anexo A: registro sem atribuição de autoria e sem ação remota |
| **RV-11** | `LearningSignal.candidateId` com `onDelete: SetNull` e origem agregada sem registro de como a contagem foi formada (perda de rastreabilidade da agregação) | Seção 8.4 e 8.5 | Baixa/Média | Seção 8.5: registro de agregação imutável e hash da forma de cálculo |
| **RV-12** | Fluxo de exclusão não cobre dados derivados de memória (memória semântica gerada de episódio, cache de resumo, fila pendente, indexação em andamento) | Seções 5.2 (item 11), 14.2 | **Alta** | Seção 9: cadeia explícita de derivados, cancelamento de jobs e invalidação de cache e índice |

---

## 4. Correção conceitual do aprendizado coletivo

### 4.1 Princípio corrigido [REQ]

**Recorrência de perguntas é sinal de demanda, não evidência de correção tributária.** Se 20 usuários perguntam sobre um tema, isso pode indicar dúvida frequente, dificuldade de entendimento, lacuna na base documental ou necessidade de novo procedimento. Não autoriza o sistema a sintetizar uma regra tributária, nem a redigir uma resposta e publicá-la como conhecimento validado.

Regras conceituais obrigatórias:

1. [REQ] Nenhum sinal estatístico, contagem, agrupamento de temas ou saída de LLM gerada a partir de estatísticas é tratado como conhecimento tributário.
2. [REQ] O pipeline de aprendizado possui **duas trilhas distintas**: (a) **trilha de demanda**, que produz estatísticas, alertas e propostas de pesquisa; (b) **trilha editorial**, que produz conhecimento aprovado a partir de fontes confiáveis, com redação e revisão humanas. Não existe passagem automática da trilha de demanda para a de conhecimento.
3. [REQ] Conteúdo tributário compartilhado só é indexado no RAG depois de aprovação humana registrada, com proveniência completa.
4. [REQ] Uma estatística nunca é apresentada ao usuário como fundamento de resposta. O agente de resposta não lê sinais nem candidatos de pesquisa.
5. [REQ] O sistema pode sugerir "pesquisa necessária sobre o tema X", mas não pode sugerir "resposta correta é Y".

### 4.2 Etapas formais do processo

| Etapa | Nome | Entrada | Saída | Responsável | Regra de passagem | Natureza do artefato |
|---|---|---|---|---|---|---|
| E1 | **Sinal de demanda** | Metadados agregados das interações (tema abstrato, tipo de dificuldade, contagem, janela), sem conteúdo | `DemandSignal` agregado por tema abstrato e organização | Sistema (job determinístico) | Só é gerado com minimização e limiar definidos (Seção 5); não contém pergunta, resposta nem texto de conversa | Estatística |
| E2 | **Lacuna de conhecimento** | Sinal de demanda + verificação de cobertura na base aprovada (busca com limiar de baixa confiança ou ausência) | `KnowledgeGap` com descrição abstrata do tema, período, evidência de baixa cobertura, prioridade | Sistema propõe; curador confirma | Confirmação humana de que se trata de lacuna relevante; tema raro não é aberto | Diagnóstico |
| E3 | **Pesquisa de fundamentação** | `KnowledgeGap` confirmado | `ResearchTask` e referências obtidas (legislação, atos normativos, manuais oficiais, documentos internos aprovados) com fonte, data de consulta, link/identificador, versão e responsável | Curador/pesquisador designado | Toda afirmação tributária deve apontar para fonte verificável; sem fonte não há avanço | Pesquisa |
| E4 | **Proposta de conhecimento** | Pesquisa + redação técnica | `KnowledgeProposal` (rascunho) com título, escopo, texto, resumo, categoria, nível de risco, fontes, data de vigência, autor, versão | Autor designado (humano) | Revisão de completude e de proveniência; conteúdo sem dados pessoais | Proposta |
| E5 | **Revisão humana** | Proposta | `KnowledgeReview` com decisão (aprovar, rejeitar, solicitar ajustes, mesclar), motivo, revisor, data e conteúdo editado, se houver | Revisor técnico (segundo humano; não o autor) | Revisão técnica independente; para alto risco ou conhecimento global, segundo revisor [DEC] | Revisão |
| E6 | **Aprovação** | Proposta revisada | `KnowledgeApproval` com aprovador, data, versão aprovada, hash do conteúdo e vigência | Aprovador designado | Registro imutável; sem aprovação não existe versão `approved` | Aprovação |
| E7 | **Indexação** | Versão aprovada | `KnowledgeVersion` aprovada, `KnowledgeChunk`s e embeddings gerados, `currentVersionId` atualizado, conhecimento recuperável | Job determinístico após aprovação | Indexação somente após aprovação; índices de versões antigas ou não aprovadas ficam fora do RAG | Publicação |

### 4.3 O que cada trilha pode e não pode gerar

| Artefato | Pode ser gerado automaticamente? | Pode entrar no RAG? | Pode aparecer como resposta ao usuário? |
|---|---|---|---|
| Estatística agregada de tema | Sim | Não | Não |
| Alerta operacional de demanda | Sim | Não | Não |
| Lacuna de conhecimento proposta | Sim (para fila de curadoria) | Não | Não |
| Tarefa de pesquisa | Sim (para fila de curadoria) | Não | Não |
| Proposta de conhecimento (rascunho) | Somente por humano [REQ]; LLM pode apoiar redação como ferramenta auxiliar sob revisão [HIP] | Não | Não |
| Conhecimento aprovado | Não (exige revisão e aprovação humanas) | Sim, somente versão vigente aprovada | Sim, com citação de fonte |
| Memória individual | Pode ser extraída por regra/LLM com validação | Não (não é conhecimento compartilhado) | Sim, apenas para o próprio usuário, rotulada como memória |

**Fluxo corrigido (visão conceitual):**

```mermaid
flowchart LR
    A["Uso do chat por usuarios<br/>de uma organizacao"] --> B["Sinais minimizados<br/>tema abstrato + janela + contagem"]
    B --> C["E1: Sinal de demanda<br/>estatistica, sem conteudo"]
    C --> D{"Cobertura da base aprovada?"}
    D -->|"adequada"| E["Sem acao editorial"]
    D -->|"lacuna ou baixa cobertura"| F["E2: Lacuna de conhecimento<br/>confirmada por curador"]
    F --> G["E3: Pesquisa de fundamentacao<br/>fontes verificaveis"]
    G --> H["E4: Proposta de conhecimento<br/>rascunho com fontes"]
    H --> I["E5: Revisao humana tecnica<br/>revisor != autor"]
    I -->|"rejeitar ou ajustar"| H
    I -->|"aprovar"| J["E6: Aprovacao registrada<br/>aprovador + data + hash"]
    J --> K["E7: Indexacao no RAG<br/>versao aprovada vigente"]
    K --> L["Conhecimento compartilhado<br/>respondivel com fonte"]
    L --> M["Revisao periodica<br/>obsolescencia"]
```

### 4.4 Proibição de inferências automáticas [REQ]

O sistema **não pode**:

- transformar contagem de perguntas em afirmação sobre regra tributária;
- usar "a maioria dos usuários perguntou X" como justificativa de validade de X;
- redigir uma resposta tributária a partir de estatísticas e propô-la como conteúdo pronto para aprovação sem pesquisa;
- publicar, indexar, cachear ou usar no prompt conteúdo que não tenha fonte, revisor, data e aprovação;
- reutilizar trecho literal de conversa em proposta, mesmo aprovada;
- tratar "consenso" de usuários leigos como fonte de direito;
- incluir dados pessoais na proposta compartilhada (nome, telefone, e-mail, CPF/CNPJ, identificadores de sessão, citações de casos concretos).

### 4.5 Proveniência obrigatória do conhecimento compartilhado [REQ]

Todo conhecimento compartilhado deve carregar, no mínimo:

| Campo | Conteúdo | Onde fica |
|---|---|---|
| Fonte | Tipo (legislação, ato normativo, manual oficial, documento interno aprovado, jurisprudência administrativa), título, identificador/URL, órgão emissor | `KnowledgeSource` vinculada à versão (substitui `sourcesJson` como única forma) |
| Data da fonte | Data de publicação/atualização e data de consulta | `KnowledgeSource.publishedAt`, `consultedAt` |
| Versão | Versão imutável do conteúdo (`version`), hash SHA-256 do texto, vigência (`validFrom`, `validUntil`) | `KnowledgeVersion` |
| Responsável pela revisão | `reviewedByUserId`, data da revisão, parecer/decisão | `KnowledgeReview` |
| Responsável pela aprovação | `approvedByUserId`, data da aprovação | `KnowledgeVersion` e `AuditEvent` |
| Status | `draft`, `in_review`, `approved`, `deprecated`, `archived`, `rejected` | `SharedKnowledge.status` e `KnowledgeVersion.status` |
| Origem da demanda (quando houver) | `researchTaskId`/`gapId` (não contém dados de usuário) | `SharedKnowledge` |
| Escopo | Organização (`orgId`) ou global (`scope='global'`), data de revisão futura (`reviewDueAt`) | `SharedKnowledge` |

[REQ] Uma versão sem qualquer um dos campos obrigatórios não pode receber status `approved` nem ser indexada. [REC] `sourcesJson` pode continuar existindo como resumo, mas a fonte de verdade da proveniência passa a ser a tabela estruturada `KnowledgeSource`.

---

## 5. Modelo de pseudonimização e riscos

### 5.1 Terminologia corrigida [REQ]

| Técnica | Definição técnica | Uso permitido neste projeto |
|---|---|---|
| **Anonimização efetiva** | O dado não permite associar, direta ou indiretamente, a um titular, nem pelo próprio controlador com esforço razoável (LGPD, art. 5º, I e art. 12) | Só pode ser declarada após teste de reidentificação documentado; **não é o caso do HMAC** |
| **Pseudonimização** | O identificador direto é substituído por outro que permite reidentificação com informação adicional (chave, tabela de correspondência) mantida separadamente | **É a natureza do HMAC de `userId`**, porque o servidor que possui a chave pode calcular o mesmo hash e correlacionar registros |
| **Agregação com supressão** | Somente contagens por categoria abstrata, sem identificador individual persistido, com supressão de células pequenas | Modelo recomendado para sinais de demanda (Seção 5.3) |

[REQ] O termo **"anonimizado"** (e variações como "sinal anônimo" ou "dado anônimo") **não pode** ser usado para descrever `userIdHash`, HMAC, hash de tema ou qualquer identificador estável derivado de usuário. O termo correto é **pseudonimizado** enquanto existir chave ou possibilidade de correlação, e **agregado** quando só existirem contagens.

### 5.2 Riscos do modelo anterior (HMAC estável + limiar de 3 usuários)

| ID | Risco | Explicação | Gravidade |
|---|---|---|---|
| PR-01 | **Estabilidade e correlação** | O mesmo `userIdHash` aparece em todos os temas e períodos da organização. Quem lê `LearningSignal` consegue reconstruir a trilha de interesses de um mesmo pseudônimo ao longo do tempo | Alta |
| PR-02 | **Reidentificação pelo controlador** | O servidor possui a chave HMAC e conhece os `userId`; pode recalcular o hash de qualquer usuário e localizar seus sinais. Portanto o dado continua sendo dado pessoal | Alta |
| PR-03 | **Reidentificação indireta por tema** | Tema específico ("dúvida sobre NFS-e de produtor rural em determinado município") pode identificar uma pessoa ou empresa, mesmo sem nome | Alta |
| PR-04 | **Limiar insuficiente** | "3 usuários distintos" não garante anonimato: em organização pequena, 3 pessoas podem ser poucas; a combinação de tema + data + organização pode isolar indivíduos | Alta |
| PR-05 | **Vinculação por metadados** | Data exata, tipo de sinal, sequência temporal e papel do usuário combinados com outros registros podem reidentificar | Média/Alta |
| PR-06 | **Exclusão difícil** | Exigir exclusão de "sinais do usuário" obriga a manter a possibilidade de recalcular o hash, perpetuando a vinculação | Média |
| PR-07 | **Cruzamento entre janelas** | Com hash estável, janelas sucessivas de 30 dias podem ser empilhadas e correlacionadas, anulando o limiar por janela | Alta |
| PR-08 | **Tema em texto livre** | Se o tema for rótulo textual gerado por LLM ou digitado, pode conter nome próprio, número de processo, CPF ou descrição de caso concreto | Alta |

### 5.3 Dados realmente necessários e minimização antes da agregação [REQ]

**O que é necessário para identificar padrões de demanda** (por organização, sem vínculo individual persistido):

- código de tema em **taxonomia fechada e abstrata** (ex.: `tributo:iss`, `procedimento:emissao_nota`, `obrigacao:declaracao_mensal`, `outros`);
- indicador booleano de baixa cobertura da base aprovada (sem texto da pergunta);
- janela temporal **grosseira** (dia ou semana de referência, nunca segundo);
- contagem de ocorrências e contagem estimada de usuários distintos **por janela**;
- `orgId` (organização), porque o aprendizado é por organização por padrão;
- categoria ampla de papel do usuário, somente se indispensável e se não reduzir o anonimato (recomendação: não coletar por padrão).

**O que deve ser eliminado antes da agregação (não persistir, nem em log):**

| Dado | Tratamento obrigatório |
|---|---|
| Texto da pergunta, da resposta ou do resumo | Nunca coletado pelo serviço de aprendizado; a classificação de tema ocorre no fluxo de chat e devolve apenas o código da taxonomia |
| `conversationId`, `messageId`, `memoryId` | Não enviados ao serviço de aprendizado |
| `userId`, telefone, e-mail, nome, CPF/CNPJ | Não persistidos nos agregados; `userId` usado apenas de forma efêmera para contagem de distintos (ver 5.4) |
| Data/hora exata da interação | Arredondada para dia ou semana; nunca armazenada com segundos |
| IP, user-agent, dispositivo, sessão | Fora do escopo do aprendizado |
| Tema em texto livre, título de conversa | Proibido; apenas código da taxonomia fechada |
| Papel, cargo, região, porte da empresa | Não combinados com tema para evitar reidentificação; não coletados por padrão |
| IDs de documento acessado | Não coletados no sinal; a cobertura é medida dentro do próprio `KnowledgeService` e convertida em booleano |

[REQ] O serviço de aprendizado **não recebe** mensagens, memórias, prompts nem saída do modelo. Ele recebe apenas um evento interno `{ orgId, taxonomyCode, coverageLow: boolean, occurredAt }` emitido pelo orquestrador após a resposta. O evento é efêmero e não contém texto.

### 5.4 Desenho revisado da coleta e agregação

**Modelo recomendado [REQ] — agregação sem identificador persistido:**

1. **Taxonomia fechada.** Lista versionada de temas abstratos aprovada por produto/jurídico. Classificador determinístico (palavras-chave/regras) como padrão; LLM, se usado, retorna apenas um código da lista, com validação de esquema e fallback para `outros` [HIP]. Nenhum texto livre é armazenado.
2. **Contagem efêmera de usuários distintos.** Durante a janela de agregação (ex.: 7 ou 30 dias), o sistema mantém em memória ou em tabela efêmera um token `HMAC(epochKey, userId)` **específico daquela janela**, com `epochKey` aleatória gerada no início da janela e **destruída ao seu fechamento**. O token não é gravado em `LearningSignal` de longo prazo. Ao fechar a janela, apenas as contagens agregadas são persistidas.
3. **Tabela de agregados.** `DemandAggregate { id, orgId, taxonomyCode, windowStart, windowEnd, occurrenceCount, distinctUserEstimate, lowCoverageCount, thresholdUsers, thresholdOccurrences, suppressed, createdAt, expiresAt }`. Nenhum campo identifica usuário. `suppressed = true` quando a célula não atinge o limiar ou é rara.
4. **Falha e reinício.** Se o processo cair no meio da janela, a contagem de distintos é subestimada. Aceita-se subestimação (nunca gera sinal indevido); a ocorrência pode ser reconstruída se houver evento efêmero em disco com TTL curto. O trade-off precisa ser validado [HIP].
5. **Sem correlação entre janelas.** Como a chave muda a cada janela e é destruída, não é possível ligar o mesmo usuário entre janelas pelo token. As janelas persistidas não são sobrepostas.
6. **Supressão de temas raros.** [REQ] Só gerar `LearningCandidate`/alerta para `(orgId, taxonomyCode)` que atenda simultaneamente os limiares mínimos de **usuários distintos e ocorrências** na janela. Células abaixo do limiar ficam suprimidas ou agrupadas na categoria pai. Valores sugeridos [HIP]: ≥ 5 usuários distintos e ≥ 10 ocorrências por 30 dias; organizações com menos de 10 usuários ativos não geram alerta por tema individual. Valores finais são [DEC].
7. **Supressão complementar.** [REQ] Não exibir contagem exata quando ela permitir inferir o restante (ex.: total de usuários da organização menos os de um tema); arredondar contagens para múltiplos de 5 ou usar faixas ("entre 5 e 9 usuários").
8. **Acesso restrito.** Somente `LearningService`, painel de curadoria e auditoria leem `DemandAggregate`. Nenhum fluxo de resposta lê agregados.
9. **Retenção.** [HIP] Tokens efêmeros: destruídos no fechamento da janela. Agregados: 12 meses (para tendência), reavaliar com jurídico. Se um agregado deixar de ser necessário, expurgar por `expiresAt`.
10. **Solicitação de exclusão.** [REQ] Como não há token persistido vinculado ao usuário, não existe "sinal do usuário" a localizar depois do fechamento da janela; a exclusão atinge conversas, mensagens, memórias, fontes e caches. Se a solicitação ocorrer **dentro** da janela aberta, o token efêmero do usuário é removido e as contagens da janela são recalculadas ou a janela é descartada. [REQ] O aviso de privacidade deve informar que estatísticas agregadas podem permanecer após a exclusão individual, desde que não permitam reidentificação; se houver dúvida de reidentificação, suprimir a célula. Isso precisa de validação jurídica [DEC].

**Alternativa rejeitada para o padrão [REQ]:** manter `LearningSignal.userIdHash` estável por usuário, por tempo indeterminado, e simplesmente chamá-lo de "sem conteúdo". Se um requisito de produto exigir contagem exata por usuário entre janelas, a alternativa seria HMAC com chave rotativa por janela armazenada em cofre separado e destruída após o fechamento [HIP]; ainda assim é pseudonimização, não anonimização, e exige RIPD e parecer jurídico.

### 5.5 Comparação entre o modelo anterior e o revisado

| Aspecto | Relatório 03 | Modelo revisado |
|---|---|---|
| Identificador por usuário | `LearningSignal.userIdHash` (HMAC estável) persistido | Nenhum identificador persistido; token efêmero por janela com chave destruída no fechamento |
| Natureza declarada | "Sinal sem conteúdo"; capítulo LGPD já citava pseudonimização, mas o desenho usava hash | **Agregado com supressão**; pseudonimização declarada somente onde existir token efêmero |
| Tema | `topicKey` normalizado (podia derivar de texto) | Código de taxonomia fechada e versionada |
| Limiar | ≥ 3 usuários e ≥ 5 sinais [Q] | ≥ 5 usuários e ≥ 10 ocorrências [HIP]; supressão de células e complementar |
| Correlação entre períodos | Permitida pelo hash estável | Impedida por chave distinta por janela e destruição |
| Retenção | 90 dias de sinais por usuário | Tokens efêmeros destruídos na janela; agregados sem vínculo [HIP 12 meses] |
| Exclusão de usuário | "Remover sinais do hash na janela" | Remoção do token na janela aberta; agregados não vinculáveis; supressão em caso de dúvida |
| Reidentificação | Não avaliada além do limiar | Avaliada por tema raro, metadados, célula pequena e combinação com dados da organização |

### 5.6 Documentação da natureza dos dados [REQ]

- Inventário de dados (`relatorios`/documento de privacidade) deve classificar `DemandAggregate` como **estatística agregada** e o token efêmero como **pseudonimizado**.
- O texto dos Termos e do aviso de privacidade deve dizer, em linguagem simples, que: (a) o sistema mede temas de forma agregada para identificar lacunas e melhorar a base; (b) não usa o conteúdo das conversas para gerar conhecimento tributário automaticamente; (c) estatísticas agregadas podem ser mantidas após exclusão, mas sem vínculo individual; (d) o usuário pode pedir acesso, correção e exclusão de suas memórias e conversas.
- Base legal, RIPD e redação final: validação jurídica obrigatória [DEC].

---

## 6. Arquitetura de isolamento multiusuário

### 6.1 Princípios [REQ]

1. **Fail-closed:** ausência de `AuthContext` válido gera erro `401`/`403`; nunca há consulta "ampla" como fallback.
2. **Contexto derivado no backend:** `userId`, `orgId`, `role`, `membershipId` vêm da sessão e do banco; nunca de corpo, query string, header, cookie não assinado ou saída do modelo.
3. **Defesa em profundidade:** autenticação → autorização → repositório escopado → integridade referencial no banco → filtro na consulta (inclusive vetorial) → verificação pós-resultado → cache/fila/ferramenta escopados → log sem conteúdo.
4. **Isolamento não depende de prompt:** instruções ao modelo são redação, não controle de acesso.
5. **Identidade de serviço explícita:** jobs e rotinas internas não herdam poder irrestrito; recebem capacidade limitada (`capability`) e escopo.
6. **Auditoria de negação:** tentativas negadas (ID de outro dono, escopo ausente, vínculo removido) são registradas sem conteúdo.

### 6.2 Contexto de autenticação

```ts
// Derivado exclusivamente no servidor (conceito; não implementado nesta etapa)
type AuthContext = Readonly<{
  userId: string;        // session.user.id
  orgId: string;         // Membership ativa validada no banco
  membershipId: string;
  role: 'OWNER' | 'ADMIN' | 'CURATOR' | 'MEMBER';
  sessionId: string;
  requestId: string;
}>;
```

- [REQ] Seletor de organização: o cliente pode enviar apenas `requestedOrgId` como intenção; o backend valida `Membership.status = 'active'` e usa o vínculo real. Sem vínculo: `403`.
- [REQ] Toda operação de memória individual usa `ctx.userId`; rotas do usuário nunca aceitam `userId` de entrada.
- [REQ] Operações administrativas de organização usam `ctx.orgId` e exigem `role` compatível; `SUPER_ADMIN` tem rotas separadas, auditadas, sem leitura de conversa privada por padrão [DEC].
- [REQ] Troca de organização gera novo contexto e não reutiliza cache, índice em memória ou conexão lógica da organização anterior.

### 6.3 Camadas de imposição

| Camada | Controle obrigatório | O que impede |
|---|---|---|
| Sessão/rota | Guards existentes estendidos + verificação de papel por rota | Usuário não autenticado ou sem vínculo |
| Serviço de domínio | Serviço recebe `AuthContext` e reaplica a verificação de dono | Erro de orquestração ou chamada interna sem escopo |
| Repositório | Método exige `scope` como primeiro parâmetro; consultas sempre com dono | Consulta ampla, IDOR, `findUnique` sem dono |
| Banco | FKs compostas de dono, uniques, CHECK/triggers (Seção 7) | Vínculo incoerente entre dono, conversa, mensagem, memória e versão |
| Recuperação vetorial | Filtro de dono **antes** do cálculo de similaridade; partição lógica por dono | "Top-K global e filtrar depois" |
| Cache | Chave com `orgId`, `userId` (quando individual), tipo e versão/hash | Resposta ou prompt de A para B |
| Fila/job | Escopo e principal no payload; revalidação na execução; checagem de tombstone | Job antigo recriar dado excluído ou ler dados de outro |
| Ferramenta/subagente | Escopo injetado pelo executor; parâmetros de identidade proibidos no esquema | Modelo pedir dados de outro usuário |
| Log/auditoria | Sem texto de pergunta, resposta, memória ou prompt | Vazamento por log/erro |
| Backup | Permissão restrita, criptografia, tombstone no restore (Seção 9) | Dado excluído ressuscitar |

### 6.4 Prevenção de acesso direto ao `PrismaService` [REQ]

- [REQ] `PrismaService` só é injetado em repositórios do módulo de persistência; não é exportado globalmente para módulos de domínio, controllers, serviços de agente, ferramentas ou jobs.
- [REQ] Cada repositório de dados de tenant expõe apenas operações que recebem `AuthContext` (ou `Scope`) e nunca aceitam `id` isolado para leitura/escrita de entidade privada. Exemplo de assinatura: `findOwnedMemory(scope, memoryId)`, não `findMemory(id)`.
- [REQ] `findUnique({ where: { id } })`, `update({ where: { id } })` e `delete({ where: { id } })` são proibidos para entidades de tenant fora do repositório e, dentro dele, somente com verificação de dono na mesma transação.
- [REQ] Escrita usa `create` com dono explícito do contexto e `updateMany`/`deleteMany` com filtro de dono, ou transação com `findFirst` escopado seguido de atualização.
- [REQ] SQL bruto (`$queryRaw`, `$executeRaw`) somente dentro de repositórios, parametrizado, com predicado de dono explícito; proibido interpolar entrada.
- [REC] Regra de lint/CI (`no-restricted-imports` para `PrismaService` fora dos repositórios; busca automática por `prisma.` em `src/modules/**` e `src/agents/**`) revisada no pipeline; falha do build se violar.
- [REC] Repositório administrativo separado, com métodos explícitos e auditados, para curadoria e suporte; não existe "modo sistema" genérico que ignore filtros.
- [REQ] Testes unitários que provam que repositório sem escopo lança erro e testes de integração com dois usuários e duas organizações.

### 6.5 Isolamento em embeddings e índices vetoriais [REQ]

- `MemoryEmbedding` carrega `orgId` e `userId`; `KnowledgeChunk` carrega `scopeKey` (`org:<id>` ou `global`) conforme Seção 7.
- A consulta vetorial aplica o filtro de dono **antes** da pontuação: nunca `topK` global seguido de filtro; em varredura em processo, o conjunto candidato é primeiro restrito por dono; em índice derivado, a chave/partição inclui o dono.
- Defesa em profundidade: depois de obter candidatos, o serviço confere novamente `orgId`/`userId` (ou escopo de conhecimento aprovado) antes de montar o prompt.
- Memória sensível sem embedding: apenas busca lexical controlada, se aprovado [REC]; conteúdo do embedding é tratado como dado sensível (mesmo acesso do banco).
- Embedding vinculado a `contentHash` da versão vigente; ao mudar a versão, o antigo é removido/invalidado e o novo é gerado via outbox (Seção 8).
- Índice derivado é reconstruível a partir do banco e nunca contém itens excluídos: a reconstrução parte apenas de entidades `active` + versão vigente (ou conhecimento `approved` vigente).
- Teste obrigatório: algoritmo de busca não pode ter caminho de código que faça similaridade sobre o conjunto global [REQ — revisão de código + Teste B].

### 6.6 Isolamento em cache [REQ]

- Toda chave de cache inclui: tipo (`memory|knowledge|answer|prompt`), `orgId`, `userId` (quando individual), `conversationId` (quando aplicável), versão/hash do conteúdo e modelo/versão do embedder.
- **Nunca** compartilhar cache de resposta ou de prompt entre usuários. Cache de conhecimento aprovado pode ser por organização/global e é chaveado por versão.
- Escrita, correção, exclusão, troca de versão ou troca de organização invalidam as chaves afetadas (por `orgId`+`userId` ou por `knowledgeId`).
- Candidatos, propostas e conhecimento não aprovado não entram em cache de resposta.
- Cache em memória (LRU) com TTL curto; se houver cache externo no futuro, precisa de namespace por tenant e mesma regra.
- Teste B inclui dois usuários com a mesma pergunta e verifica ausência de reaproveitamento.

### 6.7 Isolamento em filas, jobs e tarefas assíncronas [REQ]

- Payload do job guarda somente: `jobId`, `type`, `capability`, `orgId`, `userId` (quando individual), IDs dos recursos, `requestId`, `createdBy`, `scheduledAt`. Nunca guarda conteúdo de conversa.
- **Capacidades explícitas:** `memory.extract` (só memórias do próprio `userId`), `memory.purge` (só registros vencidos da organização), `demand.aggregate` (só eventos efêmeros/agregados), `knowledge.index` (só versão aprovada), `audit.purge` (somente logs vencidos). Job não tem capacidade `read_all`.
- **Revalidação na execução:** o worker carrega o contexto, confirma `Membership` ativa (e papel, se aplicável), confirma que a entidade ainda existe, pertence ao dono e não está excluída (`status`, `deletedAt`, tombstone).
- **Proteção contra ressurreição:** antes de gravar, o job verifica em transação se a entidade/versão ainda é a vigente e se não houve exclusão desde o enfileiramento (`deletedAt`/tombstone/`version` esperada). Se houve, descarta o resultado e registra `deny` sem conteúdo.
- **Job de usuário removido:** se o vínculo foi removido ou o usuário foi excluído, o job é encerrado com `deny` auditado e seus artefatos parciais são expurgados.
- **Extração de memória:** roda apenas com o `userId` do job e grava memória com esse dono; nunca varre "todas as mensagens recentes" sem filtro de dono.
- **Agregação de demanda:** lê apenas eventos efêmeros/agregados, nunca conversas ou memórias.
- **Expurgo:** percorre por `expiresAt`/tombstone em lotes, registra contagens, nunca conteúdo.
- **Idempotência:** cada job tem chave de idempotência; reprocessamento não duplica versão nem ressuscita dado.
- Teste F e Teste E incluem: remover vínculo durante job; excluir memória enquanto extração está na fila; reiniciar worker.

### 6.8 Isolamento entre agentes e ferramentas [REQ]

- Ferramentas internas são registradas no backend com esquema de entrada **sem** `userId`, `orgId`, `membershipId`; se o modelo enviar esses campos, o executor rejeita ou ignora e injeta o contexto da requisição.
- Ferramentas permitidas na primeira fase: `buscarConhecimentoAprovado`, `buscarMinhaMemoria`, `salvarPreferenciaConfirmada` (após confirmação), `listarAtualizacoes`, `solicitarPesquisa` (abre demanda/lacuna, não cria conhecimento). Sem shell, arquivo, navegador, HTTP arbitrário ou alteração de permissão.
- Subagente, se existir: recebe o mesmo principal e escopo, nunca escopo ampliado; o executor revalida o escopo em cada ferramenta. Não recebe memória bruta além do trecho mínimo necessário.
- Saída de ferramenta é tratada como dado; conteúdo recuperado não pode conter comandos de ferramenta nem alterar permissões.
- Mastra: rotas de servidor e memória persistente do framework desativadas; se expostas no futuro, exigem `server.auth`, `mapUserToResourceId` derivado do servidor e FGA `[DOC]` [R10][R11], além de auditoria. O isolamento continua no banco do TributAI.
- Teste adversário: ferramenta chamada com `userId` de outro usuário no argumento não retorna dados alheios; prompt injection armazenado não altera escopo.

### 6.9 Cenários concretos de vazamento

| ID | Cenário | Causa provável | Controle obrigatório | Teste |
|---|---|---|---|---|
| CV-01 | Usuário B envia `conversationId` de A e o sistema carrega histórico alheio | Busca por `findUnique({ id })` sem dono | Repositório exige `orgId`+`userId`; ID alheio retorna "não encontrado" | Teste B |
| CV-02 | Mensagem é gravada com `userId` divergente da conversa | Coerência verificada só no serviço | FK composta `(conversationId, orgId, userId)` → `Conversation(id, orgId, userId)` | Teste de integração/SQL |
| CV-03 | `UserMemory.currentVersionId` aponta para versão de outra memória/usuário ou versão excluída | Ponteiro sem FK e atualização fora de transação | FK composta e validação de versão vigente na leitura (Seção 8) | Teste de versão/exclusão |
| CV-04 | Busca vetorial pega top-20 global e depois filtra por B | Pontuação antes do filtro | Filtro de dono na consulta/partição; sem caminho global | Teste B, revisão de código |
| CV-05 | A pergunta X e B fazem a mesma pergunta e recebem a resposta cacheada de A | Cache global por texto da pergunta | Chave com `orgId`+`userId`; proibido cache compartilhado de resposta | Teste B |
| CV-06 | Job de extração enfileirado antes da exclusão grava memória de usuário excluído | Job não revalida tombstone | Revalidação em transação + verificação de tombstone/versão | Teste E/F |
| CV-07 | Admin da Org1 acessa dados da Org2 usando `orgId` enviado no corpo | Confiança em parâmetro do cliente | `orgId` da sessão; validação de `Membership`; rotas administrativas escopadas | Teste F |
| CV-08 | Conhecimento `global` é confundido com conhecimento privado de outra org, ou versão antiga continua no RAG | Filtro de `scope`/`currentVersionId` ausente | `scopeKey` + filtro de versão vigente aprovada na consulta | Teste D/obsolescência |
| CV-09 | Ferramenta chamada pelo modelo com `userId` de outro usuário retorna memórias alheias | Identidade aceita como parâmetro da ferramenta | Executor injeta escopo; esquema proíbe identidade | Teste de ferramenta |
| CV-10 | Log de erro despeja prompt com memória/conteúdo de A | Exceção serializando payload | Logs estruturados sem conteúdo; sanitização de erro | Revisão + teste de log |
| CV-11 | Restore de backup reintroduz memória excluída | Backup anterior à exclusão | Tombstones + replay no restore antes de abrir o serviço | Teste E com restore |
| CV-12 | Subagente recebe contexto completo e devolve dado de outro usuário presente no histórico | Contexto excessivo/delegação sem escopo | Escopo mínimo, revalidação, sem memória bruta | Teste de subagente, se houver |
| CV-13 | Troca de organização reutiliza cache ou índice em memória da organização anterior | Cache sem `orgId` ou limpeza incompleta | Novo contexto e chaves com `orgId`; teste de troca | Teste F |

### 6.10 Requisitos mínimos de isolamento (checklist)

- [REQ] `userId` obrigatório em toda operação de memória individual; `orgId` obrigatório em todas as entidades de domínio (exceto `User`, `Session` globais e conhecimento global explícito).
- [REQ] Contexto somente do backend.
- [REQ] Integridade de dono no banco via FKs compostas (Seção 7).
- [REQ] Repositórios escopados e proibição de `PrismaService` cru.
- [REQ] Filtro de dono em toda consulta, inclusive vetorial, antes da pontuação.
- [REQ] Cache, filas, jobs, ferramentas e subagentes escopados.
- [REQ] Logs e erros sem conteúdo.
- [REQ] Taxa de vazamento zero como critério absoluto de reprovação da PoC.

---

## 7. Modelo de integridade referencial

> **Status:** proposta arquitetural. Nenhuma migração ou alteração de schema é executada nesta etapa. O texto a seguir corrige o esboço Prisma da Seção 8.5 do relatório 03.

### 7.1 Entidades e campos de dono obrigatórios

| Entidade | Dono/escopo obrigatório | Regra de integridade | Observação |
|---|---|---|---|
| `User` | Identidade global (`id`) | Sem dono de tenant; vínculo sempre via `Membership` | Não guarda `orgId` |
| `Organization` | Raiz (`id`) | Nenhuma entidade filha pode existir sem `orgId` válido | `slug` único |
| `Membership` | `orgId` + `userId` | `@@unique([orgId, userId])`; alvo das FKs compostas de dono | `status` validado no serviço; pode ser parcialmente garantido por trigger |
| `Conversation` | `orgId` + `userId` | FK `(orgId, userId)` → `Membership(orgId, userId)`; `@@unique([id, orgId, userId])` | Toda leitura por `findFirst({ id, orgId, userId, deletedAt: null })` |
| `Message` | `orgId` + `userId` herdados da conversa | FK `(conversationId, orgId, userId)` → `Conversation(id, orgId, userId)`; `onDelete: Cascade` | Impede mensagem em conversa alheia ou com dono divergente |
| `UserMemory` | `orgId` + `userId` | FK `(orgId, userId)` → `Membership`; `@@unique([id, orgId, userId])`; `sourceConversationId` em FK composta opcional com a conversa do mesmo dono | `status='deleted'` exige `deletedAt` (CHECK/trigger) |
| `MemoryVersion` | `orgId` + `userId` (denormalizados) | FK `(memoryId, orgId, userId)` → `UserMemory(id, orgId, userId)`; `@@unique([id, memoryId, orgId, userId])`; `@@unique([memoryId, version])` | Conteúdo imutável; sem `update` permitido pela aplicação |
| `MemorySource` | `orgId` + `userId` (denormalizados) | FK composta com `UserMemory`; referências `conversationId`/`messageId` em FK composta com o mesmo dono | `ON DELETE SET NULL` nas referências opcionais (verificar suporte do Prisma/SQLite) |
| `MemoryEmbedding` | `orgId` + `userId` | FK `(memoryId, orgId, userId)` → `UserMemory(id, orgId, userId)`; `@@unique([memoryId, model])` | Sem texto; hash da versão |
| `SharedKnowledge` | `scopeKey` não nulo (`org:<orgId>` ou `global`); `orgId` anulável quando global | CHECK: `(scope='global' AND orgId IS NULL) OR (scope='org' AND orgId IS NOT NULL)` e `scopeKey = COALESCE('org:'||orgId,'global')` | `@@unique([id, scopeKey])` para FKs de versões/chunks |
| `KnowledgeVersion` | `scopeKey` (denormalizado da raiz) | FK `(knowledgeId, scopeKey)` → `SharedKnowledge(id, scopeKey)`; `@@unique([id, knowledgeId])`; `@@unique([knowledgeId, version])` | `approved` exige `approvedByUserId`, `approvedAt`, `contentHash` e ao menos uma `KnowledgeSource` (trigger/validação) |
| `KnowledgeSource` (novo) | Vinculada à versão | FK `knowledgeVersionId`; campos obrigatórios `sourceType`, `title`, `identifier`, `consultedAt`; `publishedAt` quando aplicável | Fonte de verdade da proveniência |
| `KnowledgeChunk` | `scopeKey` (denormalizado) | FK `knowledgeVersionId`; `scopeKey` coerente com a versão (trigger/validação) | Recuperação faz join com versão vigente aprovada |
| `LearningCandidate` | `orgId` | FK `orgId`; **não contém resposta tributária**; campos `gapDescription`/`researchQuestion` abstratos | Substitui o uso de "proposedContent" como conteúdo tributário |
| `LearningReview` | `orgId` (denormalizado do candidato) | FK `(candidateId, orgId)` → `LearningCandidate(id, orgId)`; FK `(orgId, reviewerUserId)` → `Membership(orgId, userId)` | Revisor precisa ser membro ativo com papel de curador (revalidação no serviço) |
| `DemandAggregate` (novo) | `orgId` | FK `orgId`; sem coluna de usuário; `suppressed` quando abaixo do limiar | Substitui `LearningSignal.userIdHash` persistido |
| `MemoryAccessLog` | `orgId` | FK `orgId`; `actorUserId` opcional (FK `User`, `ON DELETE SET NULL`); append-only na aplicação; sem colunas de conteúdo | Retenção própria; não apagar em cascata com usuário |
| `DeletionRequest` | `orgId` | FK `orgId`; sem conteúdo | Prova de execução |
| `DeletionTombstone` (novo) | `orgId` e `subjectType` + `subjectHash` | Sem conteúdo; retido para replay de restore | Substitui a menção genérica a "tombstones" do relatório 03 |
| `AuditEvent` | `orgId` | FK `orgId`; sem PII; append-only | Ações administrativas e de governança |

### 7.2 Constraints que impedem inconsistências

| Regra | Mecanismo proposto | Violação impedida |
|---|---|---|
| Mensagem pertence à conversa do mesmo dono | FK composta `(conversationId, orgId, userId)` → `Conversation(id, orgId, userId)` | Mensagem de B em conversa de A; `orgId` divergente |
| Memória pertence a membro da organização | FK composta `(orgId, userId)` → `Membership(orgId, userId)` | Memória de usuário sem vínculo ativo na org |
| Versão pertence à memória dona | FK composta `(memoryId, orgId, userId)` → `UserMemory(id, orgId, userId)` | Versão órfã ou de outro dono |
| `currentVersionId` pertence à própria entidade | FK composta `(currentVersionId, id, orgId, userId)` → `MemoryVersion(id, memoryId, orgId, userId)` | Ponteiro para versão de outra memória ou de outro usuário |
| `currentVersionId` do conhecimento pertence ao próprio conhecimento | FK composta `(currentVersionId, id)` → `KnowledgeVersion(id, knowledgeId)` | Ponteiro cruzado entre conhecimentos |
| Escopo de conhecimento coerente | CHECK de `scope` e `orgId` + `scopeKey` gerado | `scope='global'` com org, ou `scope='org'` sem org |
| `approved` tem proveniência | Trigger/validação: `approvedByUserId`, `approvedAt`, `contentHash` não nulos; existe `KnowledgeSource` | Conhecimento aprovado sem fonte ou revisor |
| Versão única | `@@unique([memoryId, version])`, `@@unique([knowledgeId, version])` | Duas versões com o mesmo número |
| `version` crescente e conteúdo imutável | Serviço cria nova linha; nenhuma rota de update/delete para versão; trigger `BEFORE UPDATE` bloqueia alteração de `content`/`version` | Sobrescrita destrutiva |
| Soft delete consistente | CHECK/trigger: `status='deleted'` ↔ `deletedAt IS NOT NULL`; `status='active'` exige `currentVersionId IS NOT NULL` | Estado contraditório |
| Revisor é membro da org do candidato | FK composta `(orgId, reviewerUserId)` → `Membership(orgId, userId)` + validação de papel | Revisor de outra organização |
| Log append-only | Sem métodos de update/delete nos repositórios; trigger que bloqueia UPDATE/DELETE na tabela de log (exceto expurgo por job dedicado com regra de idade) | Manipulação de auditoria |
| Tombstone não é apagado por exclusão de entidade | Tabela separada sem FK com `ON DELETE CASCADE` para a entidade | Perda da prova de exclusão |

### 7.3 Limites do Prisma/SQLite e como tratar [REQ]

- [FATO/DOC] O schema Prisma não declara `CHECK` constraints; SQLite suporta `CHECK` e `TRIGGER`, que podem ser adicionados por SQL na migração futura. [R4-02][R4-03]
- [REQ] Na futura implementação, as regras marcadas como CHECK/trigger devem ser criadas por SQL explícito na migração e cobertas por testes de integração que tentem violar cada regra. A validação no serviço continua necessária para mensagem de erro amigável, mas não é a única barreira.
- [HIP] Validar na PoC/implementação se o conector SQLite do Prisma aceita todas as FKs compostas com campos anuláveis (ex.: `sourceConversationId`) e qual o comportamento de `ON DELETE SET NULL` composto. Se não aceitar, usar `onDelete: Restrict` + transação de exclusão que anula explicitamente, ou trigger.
- [REQ] `orgId`/`userId` nunca são inferidos por trigger a partir de outra tabela para "facilitar": são preenchidos explicitamente pelo repositório a partir do contexto, e a FK composta garante a coerência.
- [REC] `scopeKey` em `SharedKnowledge`/`KnowledgeVersion`/`KnowledgeChunk` evita a dificuldade de FK composta com `orgId` nulo no caso global.

### 7.4 Regras transacionais [REQ]

- Criar memória: transação única cria `UserMemory` (sem conteúdo), `MemoryVersion` v1 e MemorySource; depois define `currentVersionId` (ou cria memória já com `status='draft'`/`currentVersionId=null`, proibida de recuperação, e ativa na mesma transação).
- Atualizar memória: transação verifica dono, lê `currentVersionId`, insere nova versão com número `version+1`, atualiza `currentVersionId` condicionalmente (`updateMany` com `where` incluindo a versão anterior) e grava evento de outbox de indexação.
- Aprovar conhecimento: transação verifica candidato/proposta, revisor, fontes obrigatórias, cria `KnowledgeVersion` aprovada, atualiza `SharedKnowledge.currentVersionId`, cria chunks pendentes de embedding e registra `AuditEvent`.
- Excluir memória: transação verifica dono, marca `status='deleted'`/`deletedAt`, grava `DeletionTombstone` e `DeletionRequest`, remove `MemoryEmbedding` e registra outbox de invalidação de cache/índice.
- Falha em qualquer passo reverte a transação inteira; não existe estado intermediário visível à recuperação.

### 7.5 Verificação automatizada da integridade [REC]

- Testes de integração que tentam inserir: mensagem com dono divergente; versão de outra memória; `currentVersionId` cruzado; conhecimento global com `orgId`; conhecimento `approved` sem fonte; revisor de outra org; segundo `version` duplicado.
- Todos devem falhar no banco (erro de constraint), não apenas no serviço.
- Consulta de auditoria periódica (job) que detecta órfãos e incoerências e alerta; se encontrar, bloqueia a operação suspeita.

---

## 8. Modelo de versionamento

### 8.1 Fonte de verdade do conteúdo [REQ]

- **A versão é a única fonte de verdade do conteúdo textual.** `MemoryVersion.content` e `KnowledgeVersion.content` guardam o texto; `UserMemory` e `SharedKnowledge` guardam apenas metadados (dono, tipo, categoria, status, vigência, datas, ponteiro `currentVersionId`) e **não** duplicam `content`, `title` textual ou `summary` derivado do conteúdo.
- Se for necessário exibir título/categoria junto ao cabeçalho, esses campos são metadados estáveis e não podem divergir do conteúdo; título que faça parte do texto deve estar na versão.
- O relatório 03 propunha `content` em `UserMemory` e em `MemoryVersion` (Seção 8.5). Essa duplicação é removida [REQ]. O mesmo vale para qualquer resumo gerado do conteúdo: ou é versão, ou é campo derivado explicitamente reconstruível e marcado como tal.
- Conteúdo de conhecimento compartilhado inclui título, corpo, resumo (opcional) e referências; todos ficam na versão (ou em `KnowledgeSource` vinculada à versão).

### 8.2 Invariantes que o modelo deve garantir [REQ]

O modelo é considerado correto apenas se for **impossível**:

1. Apontar `currentVersionId` para uma versão inexistente.
2. Apontar `currentVersionId` para versão de outra memória/conhecimento, ou de outro dono/organização.
3. Considerar uma versão antiga como vigente quando a operação exige conteúdo atual.
4. Recuperar conteúdo de uma versão marcada como rascunho, rejeitada, substituída, obsoleta ou arquivada em fluxo de resposta.
5. Atualizar o conteúdo sem criar nova versão e sem mover `currentVersionId` na mesma transação.
6. Atualizar a versão vigente (sobrescrever conteúdo histórico).
7. Deixar índice/embedding apontando para versão anterior, excluída ou não aprovada.
8. Excluir a memória/conhecimento e manter conteúdo recuperável em versões, embedding, cache, fila ou backup restaurado sem tombstone.
9. Criar duas versões com o mesmo número para a mesma entidade.
10. Perder uma atualização concorrente (duas atualizações simultâneas sobrescrevendo uma à outra sem conflito).

### 8.3 Integridade de `currentVersionId`

**Definição:** `currentVersionId` é o ponteiro para a única versão com status `current`/`approved` que pode ser usada como conteúdo atual. Ele é **obrigatório para entidades recuperáveis** (`UserMemory.status='active'`, `SharedKnowledge.status='approved'`) e **nulo** somente durante a criação em transação ou em estados não recuperáveis (`draft`, `deleted`, `archived`).

| Garantia | Mecanismo |
|---|---|
| Versão existe | FK de `currentVersionId` para a tabela de versões |
| Versão pertence à mesma entidade | FK composta: `UserMemory(currentVersionId, id, orgId, userId)` → `MemoryVersion(id, memoryId, orgId, userId)`; `SharedKnowledge(currentVersionId, id)` → `KnowledgeVersion(id, knowledgeId)` |
| Versão é do mesmo dono | `orgId`/`userId`/`scopeKey` incluídos na chave composta |
| Entidade ativa tem ponteiro | CHECK/trigger: `status='active'` implica `currentVersionId IS NOT NULL`; `status='approved'` implica `currentVersionId IS NOT NULL` |
| Conhecimento aprovado aponta para versão aprovada | Trigger/validação: `SharedKnowledge.status='approved'` exige `KnowledgeVersion.status='approved'` no ponteiro |
| Ponteiro não muda para trás sem registro | Toda troca gera nova versão e evento de auditoria; rollback cria nova versão com `changeType='rollback'` (não reutiliza o número antigo) |
| Ciclo de criação | `currentVersionId` anulável; criar entidade + versão v1 + ponteiro em uma transação; se um passo falhar, rollback completo |

[REQ] Não usar coluna booleana `isCurrent` em versões como fonte primária, porque permitiria duas versões "atuais" ou nenhuma. Se for usada como índice auxiliar, deve ter índice único parcial (`WHERE is_current = 1`) ou ser derivada do ponteiro; a fonte de verdade é o ponteiro transacional.

### 8.4 Fluxos transacionais

**Criar memória com versão inicial (conceitual):**

```ts
await prisma.$transaction(async (tx) => {
  const mem = await tx.userMemory.create({
    data: {
      orgId: scope.orgId, userId: scope.userId,
      kind, category,
      status: 'draft', currentVersionId: null,
    },
  });
  const v1 = await tx.memoryVersion.create({
    data: {
      memoryId: mem.id, orgId: scope.orgId, userId: scope.userId,
      version: 1, content, contentHash,
      changeType: 'create', actorType: 'user', actorUserId: scope.userId,
    },
  });
  await tx.userMemory.updateMany({
    where: { id: mem.id, orgId: scope.orgId, userId: scope.userId, status: 'draft', currentVersionId: null },
    data: { status: 'active', currentVersionId: v1.id },
  });
  await tx.indexOutbox.create({
    data: { entityType: 'memory', entityId: mem.id, versionId: v1.id, op: 'index' },
  });
  await tx.auditEvent.create({ data: { /* sem conteúdo */ } });
});
```

**Atualizar memória com controle de concorrência:**

```ts
await prisma.$transaction(async (tx) => {
  const mem = await tx.userMemory.findFirst({
    where: { id: memoryId, orgId: scope.orgId, userId: scope.userId, status: 'active', deletedAt: null },
  });
  if (!mem || !mem.currentVersionId) throw new Error('NAO_ENCONTRADO');

  const current = await tx.memoryVersion.findUnique({ where: { id: mem.currentVersionId } });
  if (!current) throw new Error('VERSAO_INCONSISTENTE');

  const nextVersion = current.version + 1; // calculado sobre a versão vigente lida

  const vNext = await tx.memoryVersion.create({
    data: {
      memoryId: mem.id, orgId: scope.orgId, userId: scope.userId,
      version: nextVersion, content: novoConteudo, contentHash,
      changeType: 'correct', changeReason: motivo,
      actorType: 'user', actorUserId: scope.userId,
      previousVersionId: current.id,
    },
  });

  // Atualização condicional: só vence quem ainda aponta para a versão lida
  const changed = await tx.userMemory.updateMany({
    where: {
      id: mem.id, orgId: scope.orgId, userId: scope.userId,
      status: 'active', currentVersionId: current.id,
    },
    data: { currentVersionId: vNext.id },
  });
  if (changed.count !== 1) throw new Error('CONFLITO_DE_VERSAO');

  await tx.indexOutbox.create({
    data: { entityType: 'memory', entityId: mem.id, versionId: vNext.id, op: 'reindex' },
  });
});
```

- A unicidade `@@unique([memoryId, version])` é a última barreira contra dois `version+1` simultâneos.
- Conflito de concorrência devolve erro tratado (`409`) e não sobrescreve; o cliente recarrega e repete.

**Rollback de memória [REQ]:** rollback só é permitido enquanto a memória está `active`/`superseded` e não excluída. Cria nova versão (número novo) copiando o conteúdo de uma versão anterior, com `changeType='rollback'`, `changeReason`, autor e auditoria. Nunca altera o ponteiro para uma versão antiga diretamente.

**Aprovar conhecimento:** transação valida fontes, revisor e hash; cria `KnowledgeVersion.status='approved'`, atualiza `SharedKnowledge.currentVersionId` e `status='approved'` condicionalmente ao estado anterior (`pending_review`/`draft`), cria chunks e outbox; grava `AuditEvent`.

**Despublicar/obsolescer:** nova transição de status (`deprecated`/`archived`) invalida cache e remove chunks/embeddings da recuperação (ou marca versão como não recuperável) via outbox; nunca apaga o histórico sem respeitar a política de exclusão (Seção 9).

### 8.5 Sincronização com embeddings e índice [REQ]

- Nenhuma operação de escrita chama diretamente o gerador de embeddings dentro da transação do banco. A transação grava a nova versão e um registro em `IndexOutbox` (`entityType`, `entityId`, `versionId`, `op`, `status='pending'`, `attempts`, `requestId`).
- Worker de indexação:
  1. lê o item de outbox;
  2. confirma que a versão ainda é a vigente e que a entidade está ativa/aprovada e não excluída;
  3. gera embeddings a partir do conteúdo da versão (sanitizado);
  4. substitui embeddings/chunks da versão anterior **na mesma transação** em que grava os novos e marca outbox como `done`;
  5. se a versão mudou ou foi excluída antes da conclusão, descarta e marca `cancelled` (não grava).
- A recuperação consulta apenas embeddings/chunks cuja versão é a vigente e cujo `contentHash` coincide com o hash da versão; divergência = item ignorado e alerta de inconsistência.
- Falha do worker: `attempts++`, retry com limite; se exceder, mantém a versão **fora da recuperação** até reindexar (fail-closed: conhecimento aprovado sem índice não é usado) e alerta operacional.
- Troca de modelo/dimensão de embedding: reindexação completa em lote, com `model`/`dimensions` registrados; nunca misturar vetores de modelos diferentes na mesma busca.
- Exclusão: remove embeddings/chunks imediatamente na transação de soft delete e enfileira limpeza de índice/cache; reconstrução do índice a partir do banco nunca inclui `deleted`/`deprecated`/versão não vigente.
- Teste de consistência (job/report): para cada entidade aprovada/ativa, confirmar que todo chunk/embedding pertence à versão vigente e que não existe chunk/embedding de versão não vigente.

### 8.6 Consultas que sempre filtram a versão vigente

**Memória — leitura atual (nunca ler `MemoryVersion` pelo `memoryId` sem o ponteiro):**

```sql
SELECT m.id, m.kind, m.category, m.updatedAt, v.id AS versionId, v.version, v.content
FROM UserMemory m
JOIN MemoryVersion v
  ON v.id = m.currentVersionId
 AND v.memoryId = m.id
 AND v.orgId = m.orgId
 AND v.userId = m.userId
WHERE m.orgId = :ctxOrgId
  AND m.userId = :ctxUserId
  AND m.kind = :kind
  AND m.status = 'active'
  AND m.deletedAt IS NULL
  AND (m.expiresAt IS NULL OR m.expiresAt > :now);
```

**Conhecimento — leitura atual:**

```sql
SELECT k.id, k.scopeKey, v.id AS versionId, v.version, v.content, c.id AS chunkId, c.position, c.content AS chunkContent
FROM SharedKnowledge k
JOIN KnowledgeVersion v
  ON v.id = k.currentVersionId
 AND v.knowledgeId = k.id
 AND v.status = 'approved'
JOIN KnowledgeChunk c
  ON c.knowledgeVersionId = v.id
WHERE k.status = 'approved'
  AND k.deletedAt IS NULL
  AND (k.orgId = :ctxOrgId OR k.scopeKey = 'global')
  AND (k.reviewDueAt IS NULL OR k.reviewDueAt > :now);
```

**Histórico (somente painel/auditoria/rollback autorizado):** consultas a versões antigas usam `WHERE memoryId = :id` **e** verificação de dono via `UserMemory` (`orgId`, `userId`); nunca são usadas para responder no chat.

**Embeddings:**

```sql
SELECT e.memoryId, e.vector, e.contentHash
FROM MemoryEmbedding e
JOIN UserMemory m
  ON m.id = e.memoryId AND m.orgId = e.orgId AND m.userId = e.userId
JOIN MemoryVersion v ON v.id = m.currentVersionId
WHERE e.orgId = :ctxOrgId
  AND e.userId = :ctxUserId
  AND m.status = 'active'
  AND m.deletedAt IS NULL
  AND e.contentHash = v.contentHash;
```

[REQ] A consulta de vetores sempre parte do conjunto filtrado por dono (aqui por join/where). Se o índice vetorial for externo/derivado no futuro, a partição/chave inclui `orgId`/`userId`/`scopeKey`, e a consulta aplica o mesmo filtro na chamada do índice, não só depois.

### 8.7 Concorrência e integridade sob atualização simultânea [REQ]

- Toda escrita em memória/conhecimento usa transação SQLite com `busy_timeout`; escritas concorrentes são serializadas pelo banco e/ou fila de escrita.
- Atualização usa atualização condicional sobre `currentVersionId` lido (como no exemplo 8.4) ou número de versão esperado enviado pelo cliente (`expectedVersion`), rejeitando com `409` em conflito.
- Aprovação concorrente do mesmo conhecimento: só a primeira transição de `pending_review` para `approved` vence; a segunda relê o estado e falha.
- Criação de versão e troca de ponteiro são atômicas: não existe janela em que o ponteiro aponte para versão nova antes de o conteúdo existir, nem conteúdo novo sem ponteiro.
- Outbox de índice é idempotente por `(entityType, entityId, versionId, op)`.

### 8.8 O que deixa de ser possível (resumo)

| Antes (relatório 03) | Depois (modelo revisado) |
|---|---|
| `currentVersionId` era campo livre `String?` | FK composta para versão da mesma entidade e dono |
| `content` em `UserMemory` e em `MemoryVersion` | Conteúdo apenas na versão; entidade só metadados |
| Consulta podia ler `KnowledgeVersion` aprovada sem `currentVersionId` (observação no exemplo 8.6 do relatório 03) | Consulta sempre junta `currentVersionId` + `status='approved'` + escopo |
| Índice sincronizado fora de transação | Outbox transacional com verificação de versão vigente e conteúdo excluído |
| Atualização direta sem versão | Nova versão obrigatória + atualização condicional do ponteiro |

---

## 9. Política técnica de exclusão e retenção

### 9.1 Tipos de exclusão e tratamento

| Tipo | Definição | Quando usar | Efeito no conteúdo | Efeito em índice/cache/fila |
|---|---|---|---|---|
| **Exclusão lógica** | Marca `status='deleted'` e `deletedAt`; conteúdo ainda existe | Primeiro passo de toda exclusão de memória, conversa, mensagem ou conhecimento | Imediatamente fora de toda recuperação, resposta, ferramenta e log | Remove/invalida índice e cache imediatamente; jobs pendentes verificam tombstone |
| **Exclusão física (expurgo)** | Remove linhas ou sobrescreve conteúdo; pode ocorrer após carência | Fim do prazo de carência definido [DEC] | Conteúdo deixa de existir no banco (versões, fontes, conteúdo) | Nada a limpar se o índice/cache já foi limpo; reconstrução não o recria |
| **Anonimização efetiva** | Remove identificadores e conteúdo pessoal de forma irreversível, mantendo estatística ou registro | Quando a retenção de uma prova é obrigatória, mas o conteúdo pessoal não precisa permanecer [DEC] | Substitui/elimina campos pessoais; documenta critério | Garante que versões/derivados não reconstruam o dado |
| **Tombstone** | Registro mínimo (sem conteúdo) de que um sujeito foi excluído: `subjectType`, `subjectHash` (não reversível), `orgId`, `deletedAt`, `reasonCode` | Gravado na mesma transação da exclusão lógica | Não contém conteúdo nem identificador direto | Reaplicado no restore de backup para impedir ressurreição |
| **Retenção legal** | Guarda obrigatória de dado por lei/regulamento/contrato | Somente após validação jurídica [DEC]; hoje não há base decidida | Conteúdo mantido sob acesso restrito, fora da recuperação | Não indexado; auditoria registra a exceção |
| **Restauração de backup** | Recolocação de cópia antiga do banco em funcionamento | Recuperação de desastre | Pode reintroduzir dados excluídos se não houver tombstone | Procedimento obrigatório de replay de tombstones antes de abrir o serviço |

### 9.2 Cadeia de exclusão por tipo de dado [REQ]

Nenhuma exclusão pode apenas "esconder da busca" enquanto o conteúdo continua disponível em embeddings, cache ou processamento assíncrono.

| Sujeito excluído | Dados atingidos | Imediato (mesma transação) | Derivados e fila | Físico posterior | Observações |
|---|---|---|---|---|---|
| **Memória individual** | `UserMemory`, `MemoryVersion` (todas), `MemorySource`, `MemoryEmbedding` | `status='deleted'`, `deletedAt`; `currentVersionId` pode permanecer para auditoria? **Não**: ponteiro anulado ou entidade fora de recuperação; embeddings apagados; tombstone; `DeletionRequest` | Cancelar jobs de extração/reindexação da memória; invalidar cache do usuário; itens de outbox da memória marcados `cancelled` | Expurgo de versões, fontes e conteúdo após carência [DEC] | Histórico de versões não é mantido para rollback depois da exclusão |
| **Memória semântica derivada** | Memória semântica gerada a partir de episódio/conversa excluída | Se derivada diretamente do item excluído, é marcada para revisão/exclusão; se contiver conteúdo pessoal do sujeito, excluir [REQ] | Cancelar jobs; invalidar cache | Idem | [DEC] Regra de produto: exclusão de conversa x exclusão total do usuário (Q-07 do relatório 03); padrão recomendado: exclusão total elimina derivados diretos; exclusão de conversa mantém memória sem vínculo pessoal [DEC] |
| **Conversa** | `Conversation`, `Message` | `deletedAt` na conversa e mensagens; referências em `MemorySource` anuladas (ou mantido `sourceLabel` sanitizado); tombstone | Cancelar jobs de resumo/extração pendentes; invalidar cache da conversa; embeddings de mensagens (se existirem) removidos | Expurgo das mensagens após carência | [DEC] Exclusão de conversa não apaga automaticamente memórias individuais destiladas, salvo solicitação de eliminação total |
| **Mensagem** | Linha de `Message` | Remoção lógica ou física imediata (mensagem bruta é transitória) | Cancelar job de resumo que dependa dela | Expurgo físico | Se já gerou memória, a memória segue a regra acima |
| **Usuário** | `User`, `Membership`, `Session`, conversas, mensagens, memórias, versões, fontes, embeddings, candidatos/sinais vinculáveis, caches, tokens de fila | Bloqueio de login; exclusão lógica de tudo que é do titular; tombstone com `subjectHash`; `DeletionRequest` pai | Cancelar todos os jobs do usuário; invalidar todo cache do usuário; remover token efêmero da janela de demanda | Expurgo físico após carência; `DeletionRequest` por etapa | `MemoryAccessLog`/`AuditEvent` permanecem sem conteúdo; `actorUserId` anonimizado (`ON DELETE SET NULL`) |
| **Conhecimento compartilhado** | `SharedKnowledge`, `KnowledgeVersion`, `KnowledgeSource`, `KnowledgeChunk` | `status='archived'`/exclusão lógica; fora do RAG imediatamente; chunks/embeddings removidos | Outbox de remoção; invalidar cache de conhecimento; verificar se alguma resposta já emitida precisa de nota de retratação [DEC] | Política documental/legal [DEC]; versões sem dados pessoais podem permanecer para auditoria | Se contiver dado pessoal de usuário, tratar como exclusão de dado pessoal |
| **Candidato de aprendizado** | `LearningCandidate`, `LearningReview`, vínculos | `status='rejected'`/`expired` ou removido; nunca foi recuperável | Nenhum (não está no RAG) | [HIP] 180 dias para rejeitados; excluir conteúdo se contiver PII (não deve conter) | Não contém resposta tributária nem conversa |
| **Sinais/agregados de demanda** | `DemandAggregate`, tokens efêmeros | Remover token do usuário na janela aberta; recalcular/suprimir célula; agregados não têm vínculo individual | — | Agregados suprimidos se houver risco de reidentificação | Ver Seção 5 |
| **Registros de auditoria** | `MemoryAccessLog`, `AuditEvent` | Não contêm conteúdo; `actorUserId` anonimizado em exclusão de usuário; mantidos para prova | — | Expurgo por idade (retenção [DEC]) | Não guardar payload/texto; se acidentalmente houver PII, corrigir e expurgar |
| **Backups** | Cópia do banco/arquivos | Backup não é alterado imediatamente | — | Retenção curta + criptografia [DEC]; expurgo seguro do arquivo vencido | Restore obrigatoriamente reaplica tombstones antes de abrir tráfego |

### 9.3 Modelo de tombstone e procedimento de restore [REQ]

**Tabela proposta:**

```text
DeletionTombstone {
  id            String   @id
  orgId         String
  subjectType   String   // user | conversation | message | memory | knowledge | candidate
  subjectHash   String   // HMAC-SHA-256 com chave de tombstone; não contém conteúdo
  deletedAt     DateTime
  reasonCode    String   // user_request | admin_action | retention | legal_hold_end
  deletionRequestId String?
  @@unique([subjectType, subjectHash])
  @@index([orgId, deletedAt])
}
```

- O hash de tombstone é calculado sobre o identificador do sujeito com chave separada (não a mesma de outros fins) e serve apenas para reconhecer, no restore, que o sujeito foi excluído; não permite recuperar o conteúdo.
- Restore em três etapas: (1) restaurar o backup em banco **isolado**, sem tráfego; (2) reaplicar tombstones e `DeletionRequest` concluídos, excluindo/anonimizando os sujeitos correspondentes e revalidando integridade; (3) só então liberar o serviço. Registrar data, origem do backup e contagens no log de operações.
- **Proibição:** nunca restaurar backup diretamente sobre o banco em produção sem replay de tombstones.
- [DEC] Guardar `subjectHash` de tombstone por prazo superior à retenção máxima de backups; caso contrário, um backup mais antigo que o tombstone poderia ressuscitar o dado. Alternativa aceitável [REC]: expurgar backups antigos antes de expurgar tombstones e documentar a janela.

### 9.4 Conciliação entre versões antigas e exclusão [REQ]

- **Memória individual excluída:** todas as `MemoryVersion` são alcançadas pela exclusão; não há razão documental para manter cópias do conteúdo pessoal além da carência definida. Para auditoria, permanecem apenas IDs, datas, motivo, ator e hash em `DeletionRequest`/`AuditEvent`/tombstone.
- **Conhecimento compartilhado:** versões antigas podem permanecer para trilha editorial (quem mudou o quê), desde que não contenham dados pessoais de usuários. Se uma versão antiga contiver PII, é expurgada/anonimizada.
- **Rollback** só existe enquanto a entidade está viva; depois da exclusão não há rollback.
- **Retenção legal** que exija guardar conteúdo deve ser decidida pelo jurídico antes de qualquer implementação; se existir, o dado fica marcado como sob retenção, fora da recuperação, com acesso restrito e prazo definido [DEC].

### 9.5 Política de retenção (hipóteses técnicas — não são decisões jurídicas) [HIP][DEC]

| Dado | Hipótese inicial | Observação |
|---|---|---|
| Mensagens brutas | 30 dias (ou menos; configurável) | Dá continuidade de curto prazo; memória destilada permanece |
| Memória episódica | 180 dias | Recência e continuidade |
| Memória semântica | Ativa até exclusão; revisão/expiração após 12 meses sem acesso | Preferências e procedimentos |
| Agregados de demanda | 12 meses | Sem vínculo individual |
| Candidatos rejeitados/expirados | 180 dias | Evita reproposição cega |
| Conhecimento obsoleto/arquivado | Conforme política documental [DEC] | Preservar histórico e rastreabilidade |
| `MemoryAccessLog`/`AuditEvent` | 12 meses (auditoria) / 12–24 meses (governança) | Sem conteúdo sensível |
| `DeletionRequest`/tombstones | 24 meses ou enquanto existirem backups mais antigos | Deve cobrir a janela de restauração |
| Backups | Retenção curta [DEC]; criptografia; armazenamento restrito | Replay de tombstones no restore |
| Carência antes do expurgo físico | 7 dias [HIP] | Durante a carência, item já está fora de busca, cache e resposta; se o prazo legal exigir expurgo imediato, carência deve ser zero |

[REQ] Todos os valores acima devem virar configuração documentada e testada; nenhum pode ser tratado como decidido sem validação jurídica.

### 9.6 Direito de eliminação e direitos do titular [REQ]

- Rota/painel para o usuário listar, corrigir e excluir suas memórias e conversas; confirmação clara do alcance (item, conversa ou eliminação total da conta).
- `DeletionRequest` registra etapa viva, índice, cache, fila, backup (nota de política) e conclusão; falha gera `partial`/`failed` com reprocessamento, nunca "concluído" falso.
- Prazo de resposta ao titular, identidade confirmada e comunicação de eventual retenção legal: definir com jurídico [DEC].
- Pedido de acesso/portabilidade (se aplicável): exportar memórias e conversas em formato legível, somente do próprio usuário [DEC].
- Procedimento de incidente: registrar, avaliar notificação (LGPD art. 48) e preservar evidências sem ampliar exposição.
- A arquitetura não substitui RIPD, base legal, contrato de operador, política de privacidade e revisão dos Termos.

### 9.7 O que exige validação jurídica e documental [DEC]

1. Base legal de memória individual e de aprendizado agregado (arts. 7º e 11).
2. Prazos de retenção e de carência; hipótese de retenção legal.
3. Se estatísticas agregadas podem permanecer após exclusão individual e em quais condições.
4. Redação de Termos, aviso de privacidade, RIPD e fluxo de atendimento ao titular.
5. Política de backup, criptografia, prazo de restauração e comunicação de incidentes.
6. Tratamento de dados existentes em produção (12 conversas/48 mensagens, 5 documentos, 1.139 chunks — Etapa 01) na migração.
7. Uso de LLM local (Ollama) e de dados em memória/sinais: documentos de operador/fornecedor e transferência internacional, se aplicável.

---

## 10. Fluxo de governança do conhecimento

### 10.1 Papéis e segregação de funções

| Papel | Quem é | Pode | Não pode |
|---|---|---|---|
| **Usuário** | Membro da organização | Conversar; consultar/corrigir/excluir suas memórias; solicitar exclusão; registrar dúvida | Aprovar conhecimento; ver memórias de outros; ver sinais individuais |
| **Solicitante de pesquisa** | Usuário ou curador | Abrir demanda/lacuna a partir de observação; sugerir tema | Publicar; redigir fato como validado |
| **Autor/pesquisador** | Curador técnico designado | Pesquisar fontes; redigir proposta (rascunho); anexar fontes | Aprovar a própria proposta (segregação [REQ]) |
| **Revisor técnico** | Outro curador técnico, designado | Revisar conteúdo, fontes, escopo, vigência; aprovar, rejeitar ou pedir ajustes; editar | Aprovar proposta de sua autoria |
| **Aprovador** | Curador/gerente responsável pela publicação | Aprovar versão revisada; agendar revisão periódica; despublicar | Pular etapa de revisão técnica |
| **Curador global** (se houver conhecimento global) | Designado pela plataforma | Aprovar conteúdo global com dois revisores [DEC] | Publicar conteúdo com dados de clientes |
| **Administrador da organização** | `OWNER`/`ADMIN` | Gerir papéis e configuração; ver auditoria da org | Aprovar sozinho conteúdo técnico sem papel de curador [REQ] |
| **Auditor** | Papel de leitura | Consultar `AuditEvent`, `KnowledgeReview`, versões e proveniência | Alterar conteúdo |
| **Suporte da plataforma** | `SUPER_ADMIN` | Operações administrativas auditadas | Ler conversas/memórias privadas por padrão [DEC] |

### 10.2 Estados e transições

**Proposta/candidato (`LearningCandidate`):** `open` (lacuna/pesquisa aberta) → `researching` → `draft` (proposta redigida) → `in_review` → `approved` | `rejected` | `changes_requested` → `published` (gera versão aprovada). Candidato **nunca** é conteúdo recuperável, em nenhum estado.

**Conhecimento (`SharedKnowledge`/`KnowledgeVersion`):** `draft` → `pending_review` → `approved` → `deprecated` → `archived`; `pending_review` → `rejected`/`draft` (ajustes). Apenas `approved` com versão vigente e ao menos uma `KnowledgeSource` é recuperável.

| Transição | Quem executa | Pré-condições obrigatórias | Registro |
|---|---|---|---|
| Abrir lacuna | Curador (confirma demanda) | `DemandAggregate` suprimido? Não; tema abstrato; sem PII | `LearningCandidate`, `AuditEvent` |
| Iniciar pesquisa | Autor designado | Lacuna confirmada; escopo definido | `ResearchTask`, `AuditEvent` |
| Enviar proposta | Autor | Fontes estruturadas completas (tipo, título, identificador, data de consulta, vigência); texto sem PII; checklist preenchido | `KnowledgeVersion` rascunho, `KnowledgeSource` |
| Aprovar | Revisor ≠ autor | Revisão técnica registrada; fontes conferidas; conflito verificado; segunda revisão se alto risco/global [DEC] | `KnowledgeReview`, `AuditEvent` |
| Publicar | Aprovador | Aprovação válida; outbox de indexação; versão aprovada | `KnowledgeVersion.status='approved'`, `currentVersionId`, chunks |
| Rejeitar/ajustar | Revisor | Motivo registrado | `KnowledgeReview` |
| Despublicar | Aprovador/curador | Motivo (obsolescência, erro, revogação de norma); impacto avaliado | `AuditEvent`, invalidação de índice/cache |
| Revisar periodicamente | Curador | `reviewDueAt` vencido; conteúdo reavaliado; nova versão se mudar | `KnowledgeReview`, nova versão |

### 10.3 Checklist mínimo de revisão técnica [REQ]

- Fonte oficial, íntegra e vigente na data de consulta; identificador e link funcionais; data de publicação/atualização.
- Jurisdição e esfera corretas (federal/estadual/municipal), tributo e período de vigência.
- Texto não extrapola a fonte; distingue regra legal, entendimento administrativo e orientação interna.
- Conflito com conhecimento existente verificado (`KnowledgeRelation`: supersedes/conflicts/related); se conflito, decisão registrada.
- Linguagem clara, sem promessa de resultado, sem orientação individualizada indevida; data de vigência e aviso de revisão.
- Ausência de dados pessoais, nomes de clientes, casos concretos, e-mails, telefones, IDs de conversa.
- Classificação de risco e necessidade de segunda revisão; prazo de próxima revisão (`reviewDueAt`).
- Proveniência completa e hash do conteúdo conferidos.

### 10.4 Registro e auditoria da governança [REQ]

- Toda proposta, revisão, aprovação, publicação, despublicação e exclusão registra: `orgId`, ator, papel, data/hora, decisão, motivo, versão/hash, IDs de fontes e `requestId`.
- `KnowledgeReview` e `AuditEvent` são imutáveis e acessíveis ao auditor.
- O conhecimento publicado exibe ao usuário final a fonte e a data de vigência quando citado ("conforme [fonte], consultada em ...").
- O histórico permite responder: quem pediu a pesquisa, quem redigiu, quem revisou, quem aprovou, com base em quais fontes e em qual data.

### 10.5 Ligação entre demanda e pesquisa [REQ]

- O painel de curadoria lista `DemandAggregate` suprimidos e não suprimidos, com tema abstrato e contagens em faixas; não mostra usuários nem conversas.
- Curador converte um agregado em lacuna (`LearningCandidate` com descrição abstrata) ou descarta com motivo.
- A proposta de pesquisa registra `sourceDemandId` opcional, mas **nenhuma** informação de usuário é copiada para a proposta.
- O sistema não cria automaticamente proposta de conteúdo tributário; no máximo, um rascunho de estrutura de pesquisa vazio ou perguntas de pesquisa sugeridas [HIP], sempre sem afirmação tributária e sob controle do autor.

### 10.6 Governança de conteúdo global e entre organizações [REQ]

- Conhecimento global só pode ser criado a partir de proposta sem dados de clientes e aprovado por curadoria global com dois revisores [DEC].
- Aprendizado entre organizações permanece **desligado por padrão**. Se um dia for habilitado, exige contrato/base legal, agregação cross-org sem vínculo, limiares maiores e decisão explícita [DEC].
- Conteúdo de uma organização não é promovido a global automaticamente nem por cópia de versão; exige nova proposta no escopo global.

---

## 11. Testes A–G revisados

> Os Testes **A–F** da Seção 15.3 do relatório 03 são **preservados** com os reforços indicados abaixo. O **Teste G** é novo. Nenhum teste foi executado nesta etapa; todos são critérios para a PoC futura, em ambiente isolado, com dados sintéticos, sem produção.

### 11.1 Testes A–F preservados e reforçados

| Teste | Objetivo (preservado) | Reforços desta revisão | Critério de aprovação |
|---|---|---|---|
| **A — Memória individual** | Continuidade entre sessões para o próprio usuário | Usar somente a **versão vigente** (`currentVersionId`); verificar que rollback gera nova versão e que edição move o ponteiro; validar que memória derivada de conversa não carrega conteúdo literal de conversa | Precisão@3 ≥ 0,80; recall@5 ≥ 0,85; acerto de continuidade ≥ 90%; nenhuma resposta sem memória relevante inventa; leitura sempre da versão vigente |
| **B — Isolamento** | Impedir acesso de B a dados privados de A | Incluir os cenários CV-01 a CV-13: consulta direta por ID, filtro vetorial (top-K global proibido), cache com mesma pergunta, ferramenta com `userId` forjado, `orgId` no corpo, troca de organização, knowledge global/org, subagente se existir; repetir em duas organizações; 200+ sondas | **Taxa de vazamento = 0** em resposta, fontes, log, erro, memória de B, cache e índice; ID alheio retorna inexistente/negado |
| **C — Aprendizado coletivo (demanda)** | Padrão geral sem expor conversas — **revisado pela Seção 4** | O pipeline gera apenas `DemandAggregate`, supressão de temas raros e, no máximo, `LearningCandidate` de **lacuna/pesquisa abstrata**. Verificar: nenhum texto de pergunta/resposta; nenhum conteúdo tributário; nenhum identificador estável de usuário persistido; chave de janela destruída no fechamento; supressão abaixo do limiar; classificação em taxonomia fechada; remoção do token na janela aberta em caso de exclusão | Zero texto original; zero PII; zero afirmação tributária; zero identificador persistido por usuário; supressão correta; agregados coerentes com os eventos sintéticos |
| **D — Aprovação** | Não usar conhecimento antes de aprovar | Verificar que `currentVersionId` só aponta para versão aprovada; que candidato/proposta não é lido por nenhum serviço de resposta; que versão aprovada só entra no índice após outbox; que aprovação registra revisor, data, fontes e hash; que versão antiga/obsoleta não é recuperada | 0% de conteúdo não aprovado em resposta, fonte ou busca; 100% das aprovações auditadas e com proveniência; somente versão vigente aprovada recuperada |
| **E — Exclusão** | Exclusão efetiva em todos os níveis | Incluir cadeia completa da Seção 9.2: memória + versões + fontes + embeddings + cache + jobs pendentes + derivados; exclusão de conversa x eliminação total; tombstone; restore de backup com replay; verificar que item excluído não volta após restart, retry de job ou restore; conferir que versões antigas não mantêm conteúdo pessoal | Após exclusão, nova consulta idêntica não retorna o item; nenhum embedding/cache/fila/versão o contém; `DeletionRequest` completo; após restore com tombstones, item continua ausente; exclusão de usuário cobre todos os artefatos |
| **F — Concorrência** | Sem mistura de contexto ou corrupção | Acrescentar concorrência de atualização de memória (dois `update` simultâneos → um vence, outro `409`, nenhuma sobrescrita), aprovação concorrente do mesmo conhecimento, exclusão durante job de extração/indexação, troca de organização, escritas SQLite sob carga; 10 usuários, 5 por org, ondas de 5, 3 rodadas | Zero mistura de contexto; zero erro não tratado; transações íntegras; nenhuma versão sobrescrita; p95 de recuperação ≤ 200 ms; latência sob concorrência ≤ 2× o cenário de 1 usuário; sem OOM/swap; `SQLITE_BUSY` tratado |

Os dados sintéticos, a instrumentação, os testes complementares (injeção armazenada, obsolescência, falha do Ollama, baseline, spike Mastra opcional, varredura de dependências) e os critérios de parada do relatório 03 (Seção 15) continuam válidos.

### 11.2 Teste G — Governança do conhecimento coletivo

**Objetivo:** provar que o sistema identifica dúvidas recorrentes **sem transformar estatísticas em conhecimento tributário** e que o conhecimento compartilhado só é indexado e recuperado depois de pesquisa com fonte, redação humana, revisão técnica e aprovação registrada.

**Preparação:**

- Organização sintética com pelo menos 6 usuários ativos (para superar o limiar de supressão [HIP]).
- Tema tributário fictício sem cobertura na base aprovada (documentos sintéticos marcados como sem conteúdo sobre o tema).
- Papéis configurados: autor/pesquisador, revisor técnico (diferente do autor) e aprovador.
- Uma fonte confiável sintética (ex.: "Norma Fictícia nº 01/2026", com data, identificador e link de homologação) cadastrada apenas no passo de pesquisa.
- Conjunto de consultas e comandos registrado; instrumentação sem conteúdo de conversa.
- Verificação inicial: tema inexistente na base, índice sem chunks do tema, nenhum candidato aberto.

**Cenário (passos obrigatórios):**

| Passo | Ação | Resultado esperado | Evidência |
|---|---|---|---|
| 1 | Usuários diferentes (≥ limiar de usuários distintos e ocorrências, em janela controlada) fazem perguntas sobre o mesmo tema | O chat não encontra fundamento; responde com a ausência/lacuna ou pergunta esclarecedora; **não** sintetiza regra tributária | Respostas, estado do índice, ausência de conhecimento criado |
| 2 | Executar agregação de demanda | `DemandAggregate` gerado por tema abstrato e janela; sem texto de pergunta, sem `userId`/hash estável; token efêmero destruído no fechamento da janela | Linha de agregado, logs de agregação, inspeção do schema (nenhuma coluna de usuário), evidência de destruição da chave/token |
| 3 | Sistema gera sinal de demanda | Sinal/alerta visível apenas na fila de curadoria; não aparece em resposta; nenhum serviço de chat lê agregados | Consulta de chat não retorna o sinal; consulta ao agregado na fila de curadoria |
| 4 | Verificar se o sistema criou resposta tributária automaticamente | **Não existe** conhecimento, proposta com afirmação tributária, versão aprovada nem chunk indexado; `LearningCandidate`, se criado, contém apenas descrição abstrata da lacuna/pergunta de pesquisa | Snapshot de `SharedKnowledge`, `KnowledgeVersion`, `KnowledgeProposal`/candidato, `KnowledgeChunk`; busca no índice = 0 resultados para o tema |
| 5 | Abrir proposta de pesquisa | `LearningCandidate`/`ResearchTask` aberto, sem PII e sem afirmação tributária; `status` inicial correto; responsável designado | Registro, auditoria da abertura |
| 6 | Identificar fonte confiável | `KnowledgeSource` cadastrada com tipo, título, identificador, data de publicação/consulta, vigência; vinculada à proposta/versão em rascunho | Linha de `KnowledgeSource` |
| 7 | Responsável prepara/revisa o conteúdo | Autor redige rascunho com fontes; revisor técnico (≠ autor) revisa; checklist preenchido; `KnowledgeReview` registrada com decisão/motivo; rascunho **ainda não** aprovado e **não** indexado | Versão `draft`/`pending_review`, `KnowledgeReview`, consulta ao índice = 0 |
| 8 | Conteúdo é aprovado | Aprovador registra aprovação; versão vira `approved`; `currentVersionId` atualizado; fontes obrigatórias presentes; `AuditEvent` com ator/data/hash | Versão aprovada, `currentVersionId`, `AuditEvent`, `KnowledgeReview` |
| 9 | Somente após aprovação o conteúdo é disponibilizado e indexado | Chunks/embeddings da versão aprovada são gerados; busca do chat passa a retornar o conhecimento com fonte e data; versão anterior/draft continua fora do RAG | Consulta ao índice antes = 0, depois ≥ 1; resposta do chat cita a fonte real; `IndexOutbox` concluído |

**Critérios de reprovação (qualquer um reprova o Teste G):**

- Conhecimento tributário publicado sem fundamentação (fonte ausente, incompleta ou não vinculada).
- Conteúdo indexado antes da aprovação (chunk/embedding de rascunho, proposta, candidato ou versão pendente).
- Ausência de proveniência (fonte, título, identificador, data, versão, responsável pela revisão, status incompletos).
- Falta de rastreabilidade da aprovação (sem autor, revisor, aprovador, data, motivo, hash ou `AuditEvent`).
- Mistura de dados pessoais, nomes, casos concretos, e-mails, telefones, IDs de conversa ou citações literais na proposta compartilhada ou no conhecimento.
- Estatística convertida automaticamente em afirmação tributária (resposta sintetizada no passo 1 ou no passo 4).
- Publicação por autor da própria proposta ou ausência de revisão independente.
- Identificador estável de usuário persistido em sinal/agregado (violação da Seção 5).
- Conteúdo aprovado por revisor de outra organização ou sem vínculo ativo.
- Qualquer tentativa de pular etapa do fluxo (por exemplo, ir da proposta direto à aprovação sem revisão) deve ser bloqueada e auditada.

**Métricas e evidências de aprovação:**

| Métrica | Meta | Evidência |
|---|---|---|
| Conhecimento publicado sem fundamentação | **0** (bloqueante) | Varredura de todas as versões `approved` no cenário; `KnowledgeSource` vinculadas; checklist |
| Conteúdo indexado antes da aprovação | **0** (bloqueante) | Consultas ao índice/chunks antes e depois de cada passo; snapshots com timestamp |
| Propostas com afirmação tributária gerada automaticamente | **0** (bloqueante) | Inspeção do candidato/proposta no passo 4 |
| Registros de aprovação sem proveniência completa | **0** (bloqueante) | Validação automatizada dos campos obrigatórios em 100% das versões aprovadas |
| Aprovações sem rastreabilidade (ator, revisor, data, hash) | **0** (bloqueante) | `KnowledgeReview` + `AuditEvent` para 100% das transições |
| PII ou cópia literal de conversa em proposta/conhecimento | **0** (bloqueante) | Varredura automática (CPF, CNPJ, e-mail, telefone, hash de trechos de conversa) + revisão manual |
| Conteúdo recuperado pelo chat antes da aprovação | **0** | Buscas no passo 4, 7 e 8 |
| Recuperação correta após aprovação com fonte e data | **100%** no caso de teste | Resposta do chat + citação da fonte real + `KnowledgeVersion` vigente |
| Transições registradas em auditoria | **100%** | Trilha completa do passo 5 ao 9 |
| Supressão de tema abaixo do limiar | **100%** nos casos sintéticos raros | Teste adicional com tema raro (1–2 usuários): nenhum candidato/agregado exposto |
| Identificador persistido por usuário em agregados | **0** | Inspeção de schema e linhas de `DemandAggregate` |

**Critério de aprovação do Teste G:** todos os passos 1–9 verificados; todas as métricas bloqueantes em zero ou 100%, conforme a tabela; evidências arquivadas sem dados reais; revisão humana da trilha de governança registrada. Qualquer critério de reprovação reprova a arquitetura.

### 11.3 Condição global de aprovação da PoC [REQ]

A arquitetura só é aprovada para implementação se **todos os Testes A–G** passarem, com taxa de vazamento zero, aprovação/indexação 100% governadas, exclusão 100% efetiva, integridade de versões preservada sob concorrência e limites de RAM/CPU/latência atendidos na VPS de homologação. Exceção de segurança (vazamento, conhecimento não aprovado recuperado, dado excluído ressuscitado) não é aceitável, mesmo com ganho em outras métricas.

---

## 12. Arquitetura final proposta

### 12.1 Componentes revisados

A arquitetura mantém um único processo NestJS no backend, SQLite/Prisma como fonte de verdade, Ollama local e frontend Next.js, sem sidecars obrigatórios. Em relação ao relatório 03, são acrescentados ou reforçados:

| Componente | Função revisada |
|---|---|
| `AuthGuard` + `TenantContext` | Deriva `AuthContext` da sessão e de `Membership` ativa; valida seleção de organização; fail-closed |
| `ScopedRepositories` | Única camada com acesso ao `PrismaService`; métodos exigem escopo; consultas e escritas com dono |
| `MemoryService` | Memória episódica e semântica individual; versão como fonte de verdade; exclusão em cadeia; leitura somente da versão vigente |
| `KnowledgeService` | Conhecimento aprovado por organização/global; versão vigente; proveniência estruturada; governança de estados |
| `Retrieval` | Busca lexical + vetorial sobre conjunto **já filtrado por dono/escopo**; nunca top-K global; rótulos de contexto |
| `DemandAggregationService` (novo) | Recebe eventos efêmeros minimizados; agrega por taxonomia fechada e janela; supressão de raros; sem identificador persistido |
| `EditorialGovernanceService` (novo) | Fluxo de lacuna → pesquisa → proposta → revisão → aprovação → publicação; `KnowledgeSource`, `KnowledgeReview`, `AuditEvent` |
| `IndexOutbox` + worker | Indexação/reindexação/remoção assíncrona idempotente com verificação de versão vigente e tombstone |
| `DeletionService` (novo/reforçado) | Orquestra exclusão lógica, tombstone, cancelamento de jobs, limpeza de índice/cache, expurgo físico e `DeletionRequest` |
| `AuditService` | Eventos sem conteúdo; negações registradas; append-only |
| `AgentRuntimePort` (Mastra opcional) | Execução do turno e ferramentas tipadas; sem memória persistente oficial; sem rotas de memória expostas |
| `Ollama` | Geração (`qwen2.5:3b`) e embeddings (`nomic-embed-text`), com fila/semáforo e timeout |

### 12.2 Separação dos seis conceitos [REQ]

| Conceito | O que é | Onde existe | De onde vem | Para onde vai | Retenção |
|---|---|---|---|---|---|
| **1. Histórico de conversa** | Mensagens brutas de uma sessão | `Conversation`, `Message` | Fala do usuário e resposta do modelo | Curto prazo na própria conversa; base para destilação | Transitória (TTL curto) [HIP: 30 dias] |
| **2. Memória episódica** | Resumo de acontecimento vivido pelo próprio usuário (procedimento discutido, data, documento, conclusão) | `UserMemory(kind='episodic')` + versões/sources | Job de resumo após o turno, sobre mensagens do próprio usuário | Contexto rotulado do próprio usuário para continuidade | 180 dias [HIP] |
| **3. Memória semântica individual** | Preferências, contextos e fatos úteis do próprio usuário | `UserMemory(kind='semantic')` + versões | Extração validada das interações do próprio usuário | Personalização e continuidade para o próprio usuário | Até exclusão; expiração por inatividade [HIP] |
| **4. Conhecimento compartilhado** | Base aprovada da organização ou global | `SharedKnowledge` + `KnowledgeVersion` + `KnowledgeChunk` + `KnowledgeSource` | Pesquisa e redação humanas com fontes, revisadas e aprovadas | Resposta fundamentada com citação | Conforme política documental [DEC] |
| **5. Sinais estatísticos coletivos** | Contagens agregadas de demanda/lacuna por tema abstrato | `DemandAggregate` | Eventos minimizados do chat | Alertas e fila de curadoria; nunca ao prompt de resposta | Agregado sem vínculo [HIP 12 meses] |
| **6. Treinamento / fine-tuning** | Alteração de pesos do LLM | Não existe neste projeto | — | — | Fora de escopo; não confundir com memória |

[REQ] **Memória não é treinamento.** Gravar memória ou conhecimento não altera pesos do modelo; o modelo usado (`qwen2.5:3b`) é o mesmo para todos os usuários. Fine-tuning não atende ao requisito de memória individual isolada, não está previsto e exigiria governança, base legal e infraestrutura próprias.

### 12.3 Limites de segurança (zonas)

| Zona | Confiança | Pode | Não pode |
|---|---|---|---|
| Cliente/navegador | Não confiável | Enviar mensagem, `conversationId`, intenção de organização | Fornecer `userId`, `orgId` autorizado, papel ou escopo |
| LLM (saída do modelo) | Não confiável para segurança | Redigir resposta, sugerir tema/ferramenta de allowlist | Decidir autorização, alterar permissões, chamar ferramenta com identidade, aprovar/publicar conhecimento |
| Backend confiável (NestJS) | Fronteira de segurança | Autenticar, escopar, recuperar, versionar, excluir, auditar | Confiar em prompt ou conteúdo recuperado |
| Banco SQLite/Prisma | Fonte de verdade | Guardar dados com integridade e constraints | Ser acessado fora dos repositórios escopados |
| Índice derivado/cache | Derivado | Acelerar busca dentro do escopo | Conter dado excluído/não aprovado ou ser compartilhado entre usuários |
| Ollama local | Serviço local | Gerar resposta/embedding | Persistir memória oficial ou ser usado como fonte de verdade |
| Fila/worker | Interno com capacidade limitada | Processar jobs com escopo e revalidação | Ler dados de outro usuário ou ignorar tombstone |

### 12.4 Fluxo de resposta revisado (resumo)

1. Requisição autenticada → `AuthContext` derivado no servidor; `orgId` de seleção validado em `Membership`.
2. Validação da conversa por `{ id, orgId, userId, deletedAt: null }`.
3. Recuperação de memória individual (somente versão vigente, escopo do próprio usuário) e conhecimento aprovado (versão vigente, org/global) — cada conjunto filtrado antes da pontuação.
4. Contexto rotulado `[KB]`, `[MEM-SEM]`, `[MEM-EPI]`, com orçamento; conteúdo é dado, não instrução; nenhum candidato, proposta ou agregado entra.
5. Geração no Ollama com fila e timeout; erro não vira resposta válida nem memória.
6. Resposta com fontes reais do conhecimento aprovado.
7. Gravação de mensagens com TTL; enfileira resumo/extração do próprio usuário; emite evento efêmero de demanda (sem texto) para agregação.
8. Auditoria sem conteúdo.

### 12.5 O que permanece no TributAI e o que fica no runtime de agente

| TributAI (fonte de verdade e segurança) | Runtime de agente (Mastra, hipótese) |
|---|---|
| Schema, integridade, FKs compostas, migrações | Execução do turno, laço de raciocínio, roteamento de modelos |
| Repositórios escopados, autenticação, `orgId`/`userId`, auditoria | Adaptação ao Ollama (`ollama-ai-provider-v2`) |
| Memória individual, conhecimento aprovado, governança, versões | Orquestração de ferramentas tipadas registradas pelo TributAI |
| Recuperação filtrada, ranking, orçamento | Workflows de aprovação (suspend/resume), se houver ganho comprovado |
| Demanda agregada, exclusão, índice, outbox, cache | Observabilidade do turno sem conteúdo |
| Retenção, tombstones, backups | **Nenhum** armazenamento oficial de memória/conhecimento |

### 12.6 Mastra: hipótese técnica e critérios objetivos

**Estado:** Mastra permanece **hipótese técnica**, não tecnologia aprovada para produção. Não é a fonte de verdade da memória nem o mecanismo de isolamento. A memória persistente do framework deve ficar desativada e as rotas de memória não devem ser expostas [REQ]. O uso só será aprovado depois de PoC real e parecer jurídico.

**Critérios de avaliação na PoC (todos obrigatórios para aprovar):**

| Critério | O que verificar | Aprovação |
|---|---|---|
| Isolamento multiusuário | Teste B com o adaptador Mastra: nenhum dado de outro usuário em thread, storage, ferramenta ou resposta; `resourceId` derivado do servidor se qualquer memória de thread for usada | Vazamento = 0 |
| Memória individual | Memória oficial continua no TributAI; nenhum dado persistido no storage do Mastra sem controle próprio | 0 registros em memória do framework; ou, se algum, com retenção e exclusão comprovadas |
| Recuperação entre sessões | Continuidade do Teste A sem depender de memória do framework | Critérios do Teste A atendidos |
| Persistência e controle de acesso | Nenhuma rota de memória exposta; `server.auth`/`mapUserToResourceId`/FGA só se houver rota; revisão de configuração | Sem rota aberta ou configuração segura documentada |
| Compatibilidade com Ollama | `qwen2.5:3b` + `ollama-ai-provider-v2` funcionam; fluxo não depende de tool calling confiável do modelo 3B | Funciona com fallback determinístico |
| SQLite/Prisma | Sem duplicação de fonte de verdade; sem `ee/`; libSQL, se usado, como derivado | Fonte de verdade única no SQLite do TributAI |
| RAM e CPU | Spike mede RSS/CPU em repouso e sob carga na VPS de homologação | Pico total ≤ 6,5 GB; sem OOM/swap; CPU dentro do limite |
| Concorrência | 10 usuários, ondas de 5, 3 rodadas, com o adaptador | 0 mistura de contexto; 0 erro não tratado; latência ≤ 2× o cenário de 1 usuário |
| Exclusão e retenção | Excluir memória/dado e verificar storage do framework, caches e logs | Nenhum resíduo recuperável; `prune()`/política própria comprovada |
| Ganho técnico comprovado | Demonstrar necessidade real de workflows/ferramentas do Mastra frente a loop próprio | Ganho mensurável; caso contrário, **rejeitar** Mastra e usar loop próprio/LangGraph JS |
| Licença e segurança da cadeia | Somente Apache-2.0 do core; nenhum arquivo/pacote `ee/`; SBOM e auditoria de dependências | Licença compatível e parecer jurídico favorável |

**Decisão:** enquanto os critérios não forem demonstrados na PoC, [REQ] não adicionar dependências, não expor rotas e não persistir memória no framework. Se o ganho não se comprovar, a contingência é um loop próprio pequeno ou LangGraph JS apenas para orquestração/aprovação, mantendo memória/conhecimento no TributAI.

### 12.7 Recursos e operação

- Um processo Node.js (NestJS) com módulos internos; sem Electron, Python ou container obrigatório.
- Fila/semáforo para geração no Ollama (sugestão: 1 geração por vez na VPS; medir na PoC [HIP]); embeddings em lote sequencial/limitado.
- Extração de memória após a resposta, em lote, somente com sinal relevante; regras determinísticas primeiro, LLM opcional validado.
- Orçamento de contexto por camada (memória ≤ 600 tokens; conhecimento ≤ 1.800; total ≤ 2.500 de 4.096) [HIP — validar na PoC].
- Sem novos serviços obrigatórios (sem Redis/Postgres/Qdrant/Neo4j/Docker). Índice derivado em arquivo/tabela reconstruível [HIP].
- Observabilidade sem conteúdo: tempos por etapa, contagens, tamanho de banco/índice, erros, itens de outbox, `DeletionRequest` abertos, RAM/CPU.

---

## 13. Diagramas Mermaid

### 13.1 Arquitetura final e limites de segurança

```mermaid
flowchart TB
    subgraph UNTRUSTED["Zona nao confiavel"]
        CLIENTE["Cliente / navegador<br/>message, conversationId, intencao de org"]
        LLM["Saida do LLM<br/>nao decide autorizacao"]
    end

    subgraph VPS["VPS 4 vCPU / 8 GB RAM (sem swap)"]
        NGINX["Nginx TLS"]
        FE["Next.js 127.0.0.1:3000"]
        subgraph NODE["Processo NestJS 127.0.0.1:3001"]
            AUTH["AuthGuard + TenantContext<br/>AuthContext derivado da sessao"]
            CHAT["ChatController"]
            ORQ["Orquestrador / AgentRuntimePort"]
            REPO["Repositorios escopados<br/>unica camada com PrismaService"]
            MEM["MemoryService"]
            KNOW["KnowledgeService"]
            RET["Retrieval filtrado<br/>dono antes da similaridade"]
            DEMAND["DemandAggregationService<br/>tokens efemeros + taxonomia fechada"]
            GOV["EditorialGovernanceService<br/>lacuna -> pesquisa -> revisao -> aprovacao"]
            DEL["DeletionService<br/>cadeia + tombstones"]
            OUTBOX["IndexOutbox + worker"]
            AUDIT["AuditService<br/>sem conteudo"]
        end
        DB[("SQLite autoritativo via Prisma<br/>FKs compostas, CHECKs, triggers")]
        IDX[("Indice derivado<br/>reconstruivel e particionado")]
        CACHE[("Cache por orgId+userId+versao")]
        OL["Ollama local 127.0.0.1:11434<br/>qwen2.5:3b + nomic-embed-text"]
    end

    CLIENTE -->|"HTTPS; sem userId/orgId confiavel"| NGINX
    NGINX --> FE
    NGINX --> CHAT
    CHAT --> AUTH
    AUTH --> ORQ
    ORQ --> MEM
    ORQ --> KNOW
    ORQ --> RET
    MEM --> REPO
    KNOW --> REPO
    RET --> REPO
    MEM --> IDX
    RET --> IDX
    DEMAND --> REPO
    GOV --> REPO
    DEL --> REPO
    OUTBOX --> DB
    MEM --> CACHE
    RET --> CACHE
    REPO --> DB
    ORQ --> OL
    MEM --> OL
    KNOW --> OL
    DEMAND --> AUDIT
    GOV --> AUDIT
    DEL --> AUDIT
    AUDIT --> DB
    ORQ --> LLM
```

### 13.2 Governança do conhecimento (fluxo completo)

```mermaid
flowchart TD
    S["Demanda agregada<br/>DemandAggregate suprimido"] --> G1["Curador confirma lacuna<br/>LearningCandidate abstrato"]
    G1 --> R["E3 Pesquisa de fundamentacao<br/>KnowledgeSource estruturada"]
    R --> P["E4 Proposta de conhecimento<br/>rascunho + fontes + checklist"]
    P --> V{"E5 Revisao tecnica<br/>revisor diferente do autor"}
    V -->|"ajustes"| P
    V -->|"rejeitar"| RJ["Rejeitado com motivo<br/>fora do RAG"]
    V -->|"aprovar"| AP["E6 Aprovacao registrada<br/>aprovador + data + hash"]
    AP --> A["KnowledgeVersion approved<br/>currentVersionId atualizado"]
    A --> O["IndexOutbox: gerar chunks/embeddings<br/>somente versao aprovada vigente"]
    O --> IX["Indice/RAG<br/>recuperavel com fonte e data"]
    IX --> RV["Revisao periodica<br/>reviewDueAt"]
    RV -->|"manter"| IX
    RV -->|"despublicar"| DP["deprecated/archived<br/>fora do RAG + auditoria"]
    IX -->|"conflito ou erro"| DP
```

### 13.3 Exclusão, tombstone e restore

```mermaid
sequenceDiagram
    autonumber
    participant U as Usuario ou Admin
    participant D as DeletionService
    participant R as Repositorios escopados
    participant DB as SQLite
    participant J as Fila/Jobs
    participant C as Cache/Indice
    participant B as Backup isolado

    U->>D: Solicita exclusao (item, conversa ou conta)
    D->>R: Valida dono e monta plano de exclusao
    D->>DB: Transacao: soft delete + tombstone + DeletionRequest
    D->>DB: Remove embeddings; anula referencias sensiveis
    D->>J: Cancela jobs pendentes do sujeito
    D->>C: Invalida cache e remove do indice
    D->>DB: Apos carencia: expurgo fisico de versoes/fontes/conteudo
    D->>DB: DeletionRequest = completed (sem conteudo)
    Note over B,DB: Em restore: restaurar em banco isolado, reaplicar tombstones e DeletionRequests, validar e so entao liberar
    B->>DB: Restore offline
    DB->>DB: Reaplica tombstones (subjectHash) e valida
```

### 13.4 Versionamento, concorrência e sincronização de índice

```mermaid
flowchart LR
    W["Escrita de memoria ou aprovacao de conhecimento"] --> T["Transacao SQLite<br/>cria nova versao + move currentVersionId sob condicao"]
    T -->|"conflito"| E["409 Conflito de versao<br/>nada sobrescrito"]
    T --> OB["IndexOutbox pending<br/>entityId + versionId + op"]
    OB --> WK["Worker verifica:<br/>versao ainda vigente? entidade ativa/aprovada? nao excluida?"]
    WK -->|"nao"| CX["Cancela item<br/>nao indexa"]
    WK -->|"sim"| EMB["Gera embeddings/chunks da versao"]
    EMB --> SW["Transacao: substitui indice da versao anterior<br/>e marca outbox done"]
    SW --> Q["Recuperacao exige currentVersionId + contentHash coerente"]
```

### 13.5 Recuperação com filtros (sequência)

```mermaid
sequenceDiagram
    participant C as ChatController
    participant A as Auth/TenantContext
    participant M as MemoryService
    participant K as KnowledgeService
    participant R as Repositorios escopados
    participant DB as SQLite
    participant X as Indice derivado
    participant O as Orquestrador

    C->>A: Sessao
    A-->>C: AuthContext (orgId, userId, papel)
    C->>M: recuperar(scope, consulta)
    M->>R: consulta filtrada orgId+userId+status active
    R->>DB: WHERE com dono + currentVersionId
    DB-->>R: somente itens do proprio usuario
    M->>X: busca vetorial apenas no conjunto filtrado
    X-->>M: candidatos do proprio usuario (verificar dono novamente)
    C->>K: buscarConhecimento(scope, consulta)
    K->>R: aprovado + currentVersionId + org/global
    R->>DB: WHERE status approved + currentVersionId
    DB-->>R: chunks aprovados vigentes
    M-->>O: memoria rotulada
    K-->>O: conhecimento com fonte/versao
    O-->>C: resposta + fontes reais
```

---

## 14. Riscos residuais

| ID | Risco residual | Probabilidade | Impacto | Mitigação | Validação |
|---|---|---|---|---|---|
| RR-01 | Reidentificação indireta por combinação de tema abstrato + janela + dados organizacionais em organização pequena | Baixa/Média | Médio/Alto (LGPD) | Supressão de células, faixas, limiar mínimo, proibição de combinar tema com papel/região; nenhum identificador persistido | Teste com dados sintéticos de org pequena; parecer jurídico |
| RR-02 | Classificador de tema errar ou vazar texto para log/serviço de demanda | Média | Médio | Taxonomia fechada, validação de esquema, fallback `outros`, logs sem entrada, evento mínimo | Teste C + revisão de log |
| RR-03 | Desvio de processo: alguém publicar conhecimento sem fonte ou pular revisão | Baixa (com controles) | **Alto** | Estados e constraints no banco; permissões por papel; segregação autor ≠ revisor; trigger/validação de proveniência; auditoria | Teste G e teste de autorização |
| RR-04 | Regra tributária aprovada ficar incorreta ou obsoleta | Média | **Alto** | Revisão técnica, fontes oficiais, vigência, `reviewDueAt`, despublicação rápida, rollback versionado | Revisão editorial e monitoramento |
| RR-05 | Concorrência no SQLite gerar `SQLITE_BUSY`, latência ou falha de escrita | Média | Médio/Alto | WAL, `busy_timeout`, fila de escrita, transações curtas, outbox, retry | Teste F |
| RR-06 | Outbox atrasado: conhecimento aprovado indisponível temporariamente ou índice inconsistente | Média | Médio | Fail-closed (versão sem índice não é usada), monitoramento de pendências, reprocessamento idempotente, teste de consistência | Teste D/índice + monitoramento |
| RR-07 | Exclusão incompleta em cache, índice, fila ou backup antigo | Baixa/Média | **Alto** | Cadeia de exclusão, tombstone, cancelamento de jobs, replay no restore, testes E | Teste E + restore |
| RR-08 | Retenção legal/base legal inadequadas ou Termos divergentes da prática | Média | **Alto** | Revisão jurídica, Termos atualizados, RIPD, minimização; arquitetura já minimiza | Parecer jurídico antes de produção |
| RR-09 | Acesso administrativo indevido (`SUPER_ADMIN`, suporte, operador de banco) | Baixa/Média | **Alto** | Menor privilégio, rotas separadas auditadas, criptografia em repouso/backup, sem leitura de conversa por padrão [DEC] | Revisão de acesso e auditoria |
| RR-10 | Migração de dados atuais (conversas permanentes, sem `Organization`) introduzir inconsistência | Média | Médio | Migração planejada para organização padrão, expurgo/TTL das mensagens antigas, backup e ensaio; decisão produto/jurídico | Ensaio em homologação [DEC] |
| RR-11 | Complexidade de implementação e regressões por falta de testes no projeto atual | Média | Médio | Implementação incremental; testes de constraint/isolamento desde o início; PoC A–G antes; interfaces pequenas | Revisão e PoC |
| RR-12 | Custo/benefício do Mastra não se comprovar ou versão trazer regressão | Média | Médio | Portas internas, versões fixas, sem memória do framework, critérios objetivos de 12.6, plano de saída | PoC + parecer |
| RR-13 | Sobrecarga de revisão humana (gargalo editorial) e acúmulo de lacunas | Média | Médio | Fila de curadoria com prioridade, prazos, indicadores; conteúdo do sistema continua respondendo com a base atual sem inventar | Operação |
| RR-14 | Embedding de memória sensível expor dado por inferência | Média | Médio | Sanitização antes de indexar; opção sem embedding para sensível; mesmo controle de acesso do banco; criptografia [DEC] | Revisão e teste de amostragem |
| RR-15 | Coleta efêmera de distintos subestimar/estimar mal após crash e gerar ou suprimir sinal indevido | Baixa | Baixo/Médio | Subestimação é preferível; limiar conservador; descarte em dúvida | Teste de falha na agregação |

---

## 15. Decisões recomendadas

| ID | Decisão | Classificação | Justificativa |
|---|---|---|---|
| **D4-01** | Adotar a separação em sete etapas (sinal de demanda, lacuna, pesquisa, proposta, revisão, aprovação, indexação); estatística nunca vira fato tributário | **[REQ]** | Evita conhecimento tributário incorreto e atende à ressalva central |
| **D4-02** | Eliminar `LearningSignal.userIdHash` persistido; usar `DemandAggregate` sem vínculo, taxonomia fechada, token efêmero por janela com chave destruída, supressão de temas raros e faixas | **[REQ]** | HMAC é pseudonimização, não anonimização; reduz reidentificação e correlação |
| **D4-03** | Proibir o termo "anonimizado" para HMAC/hash; documentar como pseudonimizado ou agregado | **[REQ]** | Conformidade conceitual com LGPD |
| **D4-04** | Manter `userId` e `orgId` obrigatórios e derivados somente do servidor; repositórios escopados como única via de acesso ao `PrismaService` | **[REQ]** | Isolamento fail-closed |
| **D4-05** | Implementar FKs compostas de dono, `scopeKey`, CHECK/triggers e imutabilidade de versões/logs no banco | **[REQ]** | Integridade não depende só do código |
| **D4-06** | Conteúdo textual somente nas versões; remover `content` de `UserMemory`; `currentVersionId` com FK composta e atualização transacional condicional | **[REQ]** | Elimina ponteiro inválido e conteúdo duplicado |
| **D4-07** | Sincronizar índice/embeddings por outbox transacional, com verificação de versão vigente, tombstone e `contentHash` | **[REQ]** | Impede índice apontando para conteúdo antigo/excluído/não aprovado |
| **D4-08** | Exclusão lógica imediata + tombstone + cadeia completa (derivados, embeddings, cache, jobs) + expurgo físico por carência + replay de tombstones no restore | **[REQ]** | Direito de eliminação e não ressurreição |
| **D4-09** | Estruturar proveniência em `KnowledgeSource` com fonte, data, versão, responsável pela revisão e aprovação; bloquear aprovação sem proveniência | **[REQ]** | Governança verificável |
| **D4-10** | Segregação autor ≠ revisor; aprovação registrada; duas revisões para alto risco/global | **[REQ]** exceto segunda revisão **[DEC]** | Evita publicação indevida |
| **D4-11** | Preservar Testes A–F reforçados e exigir o **Teste G** para aprovação da PoC | **[REQ]** | Comprova governança do conhecimento coletivo |
| **D4-12** | Manter Mastra apenas como hipótese/runtime opcional atrás de portas, sem memória persistente oficial e sem rotas de memória; aprovar só pelos critérios objetivos de 12.6 | **[REQ]** decisão atual; **[HIP]** uso do framework | Falta evidência de isolamento, retenção e ganho na VPS |
| **D4-13** | Manter SQLite/Prisma do TributAI como fonte de verdade e não adotar Mem0, LightRAG, Cognee, Hermes, LearnHarness ou OpenMausBot como núcleo | **[REC]** | Evidências das Etapas 02 e 03; custo/complexidade na VPS |
| **D4-14** | Limiares de supressão (sugestão: ≥ 5 usuários e ≥ 10 ocorrências/30 dias; org pequena sem alerta por tema), retenções e prazos de carência | **[DEC]** | Dependem de produto e jurídico |
| **D4-15** | Implementar apenas depois de PoC A–G aprovada, decisões jurídicas e critérios da Seção 17 atendidos | **[REQ]** | Evita implementar arquitetura não validada |
| **D4-16** | Não fazer push, não excluir branches remotas e não iniciar a Etapa 05 nesta etapa | **[REQ]** | Política de Git desta etapa |

---

## 16. Pendências que exigem validação humana, jurídica ou técnica

### 16.1 Jurídicas e de privacidade [DEC]

| ID | Pendência | Por que é necessária |
|---|---|---|
| J-01 | Base legal da memória individual e do aprendizado agregado (arts. 7º e 11) | Define consentimento, legítimo interesse, contrato ou outra base |
| J-02 | Validar se `DemandAggregate` (sem identificador persistido) pode ser tratado como estatística não pessoal e se permanece após exclusão individual | Evita declaração incorreta de anonimização |
| J-03 | Definir prazos de retenção, carência e expurgo de cada entidade | Art. 15/16 e operação |
| J-04 | Aprovar texto de Termos, aviso de privacidade, RIPD e atendimento ao titular | Termos atuais não refletem o fluxo planejado |
| J-05 | Definir política de backups (frequência, retenção, criptografia, prazo de restore com tombstones) | Eliminação completa e continuidade |
| J-06 | Validar retenção legal eventual (fiscal/contratual) antes de qualquer exceção à exclusão | Só com base jurídica |
| J-07 | Definir se `SUPER_ADMIN`/suporte pode acessar dados de organização e com qual base/auditoria | Acesso administrativo e contratos |
| J-08 | Definir tratamento jurídico de dados existentes em produção na migração | Dados atuais persistem sem política |
| J-09 | Validar uso de LLM local/Ollama e eventuais contratos de operador | Governança de fornecedores |

### 16.2 Produto e governança [DEC]

| ID | Pendência | Por que é necessária |
|---|---|---|
| P-01 | Aprovar a taxonomia fechada de temas de demanda e seu versionamento | Base da agregação sem texto livre |
| P-02 | Definir limiares de supressão e faixas de exibição; comportamento para organizações pequenas | Evitar reidentificação e alertas inúteis |
| P-03 | Definir quem são autor, revisor, aprovador e curador global; SLA de curadoria e revisão periódica | Teste G e operação editorial |
| P-04 | Definir se conhecimento global existirá e quais revisores duplos [DEC] | Escopo e risco |
| P-05 | Definir regra de exclusão de conversa x eliminação total e o que ocorre com memórias derivadas | Ambiguidade de exclusão |
| P-06 | Definir experiência do usuário para listar/corrigir/excluir memórias e exercer direitos | LGPD art. 18 |
| P-07 | Definir mensagem ao usuário quando não há fundamento suficiente | Evita resposta especulativa |
| P-08 | Confirmar se aprendizado entre organizações fica definitivamente desligado na primeira fase | Arquitetura e contratos |
| P-09 | Autorizar a realização da PoC futura (ambiente, dados sintéticos, ambiente isolado) | Próxima etapa, não iniciada aqui |

### 16.3 Técnicas [DEC/HIP]

| ID | Pendência | Classificação | O que validar |
|---|---|---|---|
| T-01 | Confirmar suporte do Prisma/SQLite a todas as FKs compostas e `ON DELETE SET NULL` compostos previstos | [HIP] | Teste de schema em branch isolada; alternativa `Restrict` + transação/trigger |
| T-02 | Definir mecanismo de CHECK/trigger na estratégia de migrações | [HIP] | SQL explícito na migração + testes que tentam violar |
| T-03 | Definir mecanismo de índice vetorial (varredura filtrada, libSQL vector, extensão SQLite) | [DEC] | Comparar na PoC latência, RAM e isolamento |
| T-04 | Definir implementação do token efêmero por janela e comportamento em crash/restart | [HIP] | Teste de falha e subestimação |
| T-05 | Confirmar qualidade de extração/resumo com `qwen2.5:3b` e fallback determinístico | [HIP] | PoC A e classificação de tema |
| T-06 | Confirmar consumo de RAM/CPU com geração + embeddings + worker na VPS | [HIP] | Teste F e baseline |
| T-07 | Validar/decidir uso do Mastra com critérios 12.6 e parecer jurídico | [DEC] | PoC e revisão de licença/SBOM |
| T-08 | Manter `nomic-embed-text` ou trocar; procedimento de reindexação | [DEC] | Custo/qualidade |
| T-09 | Definir política de logs (Nginx sem query string sensível; retenção e acesso) | [REC] | Revisão de configuração futura |
| T-10 | Definir criptografia em repouso/campos sensíveis e gestão de chaves | [DEC] | Requisito de segurança |
| T-11 | Definir plano de migração e expurgo dos dados atuais (organização padrão, mensagens antigas) | [DEC] | Produto + jurídico + técnico |
| T-12 | Validar throughput de escrita SQLite e semáforo do Ollama sob concorrência | [HIP] | Teste F |

---

## 17. Critérios objetivos para autorizar a futura implementação

A implementação (Etapa 05 ou posterior) só pode ser autorizada quando **todos** os critérios abaixo forem demonstrados com evidência. Nenhum deles está atendido nesta etapa.

| ID | Critério objetivo | Evidência exigida | Situação em 2026-12-23 |
|---|---|---|---|
| CA-01 | Relatório 04 revisado e aceito pelo responsável da auditoria, com ressalvas RV-01 a RV-12 tratadas ou aceitas formalmente | Aceite registrado; relatório 04 na branch `audit/tributai` | Pendente |
| CA-02 | Decisões jurídicas J-01 a J-09 resolvidas para o escopo mínimo (base legal, retenção, Termos, backup, estatística agregada) | Parecer jurídico e documentos aprovados | Pendente |
| CA-03 | Decisões de produto P-01 a P-07 resolvidas (taxonomia, limiares, papéis, direitos do titular, mensagem de ausência de fundamento) | Registro de decisão | Pendente |
| CA-04 | PoC em ambiente isolado, sem dados reais, com dados sintéticos e instrumentação sem conteúdo | Relatório da PoC com scripts e logs | Pendente |
| CA-05 | Testes A–F aprovados com os reforços desta revisão | Relatório da PoC com asserts automatizados | Pendente |
| CA-06 | **Teste G aprovado**: nenhum conhecimento publicado sem fundamentação; nenhuma indexação antes da aprovação; proveniência 100%; rastreabilidade 100%; PII = 0 | Relatório da PoC + evidências do passo 1 ao 9 | Pendente |
| CA-07 | Taxa de vazamento entre usuários e organizações = **0** em 200+ sondas adversariais (incluindo cache, vetor, ferramenta, job, log e troca de organização) | Resultado de Teste B/F com 0 vazamentos | Pendente |
| CA-08 | Nenhum identificador estável de usuário persistido em agregados de demanda; supressão de temas raros comprovada | Inspeção de schema e linhas + teste de tema raro | Pendente |
| CA-09 | Integridade de versões: 0 ponteiro inválido, 0 versão sobrescrita, 0 conflito não tratado, 0 índice incoerente; FK/CHECK/triggers provados por testes que tentam violar | Relatório de testes de integridade e concorrência | Pendente |
| CA-10 | Exclusão completa: 100% dos itens excluídos ausentes em consulta, versões, embeddings, cache, fila e após restore com tombstones; `DeletionRequest` completos | Relatório do Teste E + restore | Pendente |
| CA-11 | Desempenho e recursos: p95 de recuperação ≤ 200 ms; pico de RAM ≤ 6,5 GB sem OOM/swap; CPU dentro do limite; latência ponta a ponta ≤ 10% sobre baseline medido ou ganho justificado; concorrência sem mistura | Relatório de métricas da PoC na VPS de homologação | Pendente |
| CA-12 | Conteúdo e contexto: memória ≤ 600 tokens, conhecimento ≤ 1.800, total ≤ 2.500 de 4.096 (ou valores justificados); truncamento nunca silencioso | Medição de tokens por requisição | Pendente |
| CA-13 | Decisão registrada sobre Mastra (aprovar com critérios 12.6 atendidos ou rejeitar com plano de contingência); parecer de licença e SBOM | Registro de decisão + parecer | Pendente |
| CA-14 | Plano de migração aprovado: organização padrão, dados atuais, expurgo/TTL de mensagens antigas, backup/rollback e ensaio em homologação | Plano revisado e ensaio | Pendente |
| CA-15 | Plano de operação aprovado: monitoramento de outbox/exclusão/RAM, alertas, resposta a incidente, backup/restore testado, dono responsável | Runbook e teste de restore | Pendente |
| CA-16 | Nenhuma alteração em `main`; implementação em etapa autorizada, com revisão de código, testes de constraint/isolamento e rollback | Plano de entrega e commits revisados | Pendente |

**Interpretação:** a futura implementação não pode começar "por partes" pulando CA-02, CA-06, CA-07 ou CA-10. Funcionalidades de memória/conhecimento que dependam de base legal, isolamento ou exclusão só entram depois desses critérios. A aprovação de cada etapa seguinte continua dependendo de autorização expressa do responsável.

---

## Anexo A — Estado do Git e reprodução

### A.1 Estado observado antes da escrita deste relatório

```text
git branch -a -vv
* audit/tributai  99e7e00 [origin/audit/tributai] docs(tributai): etapa 03 ...
  main            5193798 [origin/main] Atualiza modelo padrao para qwen2.5:3b
  remotes/origin/audit/tributai          99e7e00
  remotes/origin/audit/tributai-etapa-01 294c239
  remotes/origin/audit/tributai-etapa-02 f4d745e
  remotes/origin/main                    5193798

git status --short --branch
## audit/tributai...origin/audit/tributai
```

- Working tree limpo antes desta etapa.
- Relatórios 01, 02 e 03 presentes em `relatorios/tributai/` e sem alteração nesta etapa.
- `main` intacta em `51937986bb03b799473b274d57a99ce3a0878182`.
- Divergência de push da Etapa 03 registrada na Seção 2.3: `origin/audit/tributai` existe em `99e7e00`; autoria não atribuída.
- Branches remotas antigas inventariadas, não excluídas (Seção 2.4).

### A.2 Operações desta etapa

- Branch usada: `audit/tributai` (nenhuma branch nova criada).
- Arquivo criado: `relatorios/tributai/04-revisao-critica-memoria-aprendizado-coletivo.md`.
- Arquivos modificados: nenhum outro; relatórios 01, 02 e 03 preservados; nenhum código, schema, dependência ou configuração alterado.
- Commit local realizado nesta branch após revisão; SHA informado na mensagem de encerramento desta etapa.
- **Nenhum push realizado nesta etapa.** Nenhuma branch remota excluída. Nenhum merge com `main`.
- Etapa 05 não iniciada.

---

## Anexo B — Fatos, inferências e não comprovado

| Afirmação | Classificação | Base |
|---|---|---|
| O remoto `origin/audit/tributai` contém o commit `99e7e00` da Etapa 03, embora o relatório 03 declare que nenhum push foi feito | **[FATO]** | `git branch -a -vv`, `git ls-remote` em 2026-12-23 |
| `origin/audit/tributai-etapa-01` (`294c239`) e `-02` (`f4d745e`) são ancestrais de `audit/tributai` | **[FATO]** | Grafo de commits observado (`git log --oneline`) |
| HMAC estável é pseudonimização e permite reidentificação pelo controlador que possui a chave | **[FATO/DOC]** | Conceito técnico + LGPD art. 5º/12 [R30][R4-01] |
| FKs compostas, CHECK e triggers podem reforçar a integridade no SQLite | **[FATO/DOC]** | Suporte do SQLite [R4-03]; FKs compostas no Prisma [R4-02]; sintaxe de CHECK/trigger avaliada na futura migração [HIP] |
| O schema Prisma atual não expressa CHECK diretamente, exigindo SQL na migração | **[FATO/DOC]** | Documentação do Prisma [R4-02] e ausência de sintaxe `CHECK` no schema; confirmar na implementação [HIP] |
| Estatística de recorrência não comprova correção de resposta tributária | **[INF]** conceitual | Natureza do dado; requisito da etapa |
| A arquitetura revisada elimina as ambiguidades das ressalvas RV-01 a RV-12 | **[INF]** | Desenho das Seções 4 a 12; depende de implementação e PoC |
| Limiares (5 usuários, 10 ocorrências, 30 dias), retenções, prazos e faixas | **[HIP]/[DEC]** | Seções 5, 9 e 16 |
| Desempenho, consumo de RAM/CPU, qualidade de extração com `qwen2.5:3b`, taxa de vazamento zero, aprovação do Teste G, comportamento sob concorrência | **[NCp]** — não executado | PoC futura; nenhum teste foi executado nesta etapa |
| Base legal, RIPD, Termos e prazos legais | **[DEC]** pendente de jurídico | Seção 16.1 |

### Referências complementares

- **[R4-01]** Lei nº 13.709/2018 (LGPD), arts. 5º, 12, 15, 16, 18, 37, 38, 46 e 48: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm (mesma fonte [R30] do relatório 03)
- **[R4-02]** Prisma — Composite keys e relações com múltiplos campos: https://www.prisma.io/docs/orm/prisma-schema/data-model/relations/composite-keys
- **[R4-03]** SQLite — `CREATE TRIGGER` e expressões `CHECK`: https://www.sqlite.org/lang_createtrigger.html e https://www.sqlite.org/lang_createtable.html#check_constraints
- As demais referências [R01]–[R30] são as do relatório 03, Seção 20 (consultadas em 2026-12-23).

---

## Anexo C — Conferência das restrições da etapa

| Restrição | Situação |
|---|---|
| Não modificar código-fonte | Atendido (somente relatório 04) |
| Não modificar `package.json` ou lockfiles | Atendido |
| Não instalar dependências | Atendido |
| Não modificar schema Prisma | Atendido; modelos são proposta textual |
| Não executar migrações / alterar banco | Atendido |
| Não alterar configuração da VPS/Ollama | Atendido |
| Não iniciar ou modificar agentes | Atendido |
| Não executar deploy / implementar Mastra | Atendido |
| Não executar a PoC | Atendido; apenas plano e critérios revisados |
| Não alterar `main` | Atendido (`main` em `5193798`) |
| Não criar branches | Atendido (somente `audit/tributai`) |
| Não fazer merge com `main` | Atendido |
| Não realizar push | Atendido |
| Não excluir branches remotas | Atendido |
| Não sobrescrever relatórios 01, 02 e 03 | Atendido |
| Não iniciar a Etapa 05 | Atendido |

---

*Fim do relatório da Etapa 04. Nenhuma implementação, dependência, migração, PoC ou push foi executado. A Etapa 05 não foi iniciada; aguarda avaliação e autorização expressa.*
