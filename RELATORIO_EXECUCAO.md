# RELATÓRIO DE EXECUÇÃO — TributAI

Protocolo de acompanhamento do projeto. Cópia instalada em `/opt/tributai/RELATORIO_EXECUCAO.md`.

- **Data:** 2026-12-21
- **Versão do sistema:** 0.1.0
- **Ambiente de teste:** WSL2 Ubuntu 24.04.5 LTS, amd64 (x86_64), 12 CPUs, 15.945 MB RAM, systemd ativo, sem GPU
- **Fonte dos testes:** `/root/tributai-src` (cópia do repositório do projeto)
- **Modelo usado nos testes:** `qwen2.5:0.5b` (~0,4 GB) — modelo pequeno para validação rápida. Padrão de instalação: `qwen2.5:1.5b`.

## Fase atual

**Fases 1 a 3 da ordem obrigatória concluídas e aprovadas** (instalador, testes no WSL2 e correções/aprovação do instalador).
**Próxima etapa:** autenticação e segurança (seção 6 do plano; Fase 4 da ordem obrigatória).

## Fases concluídas

| Fase | Escopo | Situação |
|---|---|---|
| 1 | Instalador autônomo `install.sh`, estrutura `/opt/tributai`, backend/frontend mínimos, systemd, Nginx, Ollama, SQLite/Prisma, backup/restauração, scripts auxiliares | Concluída |
| 2 | Testes reais do instalador em WSL2 Ubuntu 24.04 | Concluída |
| 3 | Correção das falhas encontradas, reteste e aprovação do instalador | Concluída |

## Arquivos criados

- `install.sh` — instalador autônomo e idempotente (`--check`, `--restore`, `--update`, `--uninstall`, `--purge`, `--clean`, `--yes`, `--model`, `--skip-model`, `--domain`, `--email`, `--admin-phone`).
- `VERSION`, `.gitignore`, `README.md`, `RELATORIO_EXECUCAO.md`, `docs/INSTALACAO.md`.
- `backend/` — NestJS 11 + Prisma 6 + SQLite: `package.json`, `package-lock.json`, `tsconfig.json`, `src/main.ts`, `src/app.module.ts`, `src/prisma/prisma.service.ts`, `src/health/health.controller.ts`, `prisma/schema.prisma`, `prisma/migrations/0001_init/migration.sql`, `prisma/migrations/migration_lock.toml`, `prisma/seed.js`.
- `frontend/` — Next.js 14.2.35 + React 18 + TypeScript: `package.json`, `package-lock.json`, `next.config.mjs`, `tsconfig.json`, `next-env.d.ts`, `app/layout.tsx`, `app/page.tsx`, `app/globals.css`.
- `deploy/systemd/tributai-backend.service.tpl`, `deploy/systemd/tributai-frontend.service.tpl`, `deploy/nginx/tributai.conf.tpl`.
- `scripts/backup.sh`, `scripts/restore.sh`, `scripts/update.sh`, `scripts/diagnose.sh`.

Arquivos instalados em `/opt/tributai/`: `app/backend`, `app/frontend`, `data/{database,knowledge,documents,embeddings,feedback}`, `models/ollama`, `backups`, `logs`, `config` (`backend.env`, `frontend.env`, `install.json`, `initial-admin.txt` root 600), `scripts` (instalador, scripts e templates).

## O que o instalador entrega (Fase 1)

1. Identificação de distribuição/versão e arquitetura (amd64/arm64).
2. Verificação de RAM, CPU, disco, root e systemd.
3. Dependências do sistema via apt (inclui `zstd`, exigido pelo instalador oficial do Ollama).
4. Node.js 22 LTS oficial com verificação SHA-256 quando o Node do sistema é < 20 (no WSL havia v18).
5. Ollama em modo CPU com `OLLAMA_MODELS=/opt/tributai/models/ollama` e `OLLAMA_HOST=127.0.0.1:11434`.
6. Estrutura de diretórios com permissões restritas e usuário de sistema `tributai`.
7. Segredos gerados aleatoriamente (`JWT_SECRET`), arquivos de ambiente 640 `root:tributai`.
8. SQLite em `/opt/tributai/data/database/tributai.db` com migrations Prisma e seed do `SUPER_ADMIN` (telefone + senha temporária aleatória de 24 caracteres hex).
9. Serviços systemd endurecidos (`NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `ReadWritePaths` restritos).
10. Nginx como proxy reverso (frontend 127.0.0.1:3000, `/api/` → 127.0.0.1:3001), desativando apenas o site padrão do Nginx; HTTPS via Certbot quando `--domain` + `--email`.
11. Backup automático obrigatório antes de atualizar/restaurar instalação existente; restauração automática oferecida em instalação limpa quando há backup válido; validação de hash/manifesto antes de qualquer alteração.
12. Testes de funcionamento embutidos (14 verificações) ao final de toda instalação/atualização/restauração.

## Acesso pela rede local (ambiente WSL2 de teste)

O WSL2 deste ambiente foi configurado com `networkingMode=mirrored` (`C:\Users\<usuário>\.wslconfig`), para o serviço ficar acessível pelo IP da máquina Windows na rede local, `http://10.0.0.188` (porta 80).

- Interface `Ethernet` do Windows com IP estático `10.0.0.188/24`, gateway `10.0.0.1` e DNS `8.8.8.8`/`8.8.4.4`.
- `portproxy` do Windows: `10.0.0.188:80` → `127.0.0.1:8080`; regras de firewall de entrada TCP 80/443 para `10.0.0.0/24` (Windows e firewall do Hyper-V/WSL).
- No modo espelhado, o loopback `127.0.0.1` é compartilhado com o Windows. Por isso o instalador detecta o WSL2 espelhado (endereço `10.255.255.254` na interface `lo`) e usa: Ollama em `127.0.0.1:11435` (o Ollama do Windows ocupa a 11434) e Nginx em `0.0.0.0:8080` (o portproxy do Windows ocupa a 80). O backend continua em `127.0.0.1:3001` e o frontend em `127.0.0.1:3000`.
- Em Ubuntu nativo/VPS (sem WSL2 espelhado) nada muda: Ollama em `127.0.0.1:11434` e Nginx na porta 80. As portas podem ser sobrepostas por `TRIBUTAI_OLLAMA_PORT` e `TRIBUTAI_NGINX_PORT`.
- Serviços (`tributai-backend`, `tributai-frontend`, `ollama`, `nginx`) sobem automaticamente com o WSL. A configuração de IP/firewall/portproxy do Windows permanece após reiniciar o Windows.

## Testes executados e resultados

| # | Teste | Resultado | Evidência resumida |
|---|---|---|---|
| 1 | `install.sh --check` antes de instalar | PASSOU | Ubuntu 24.04.5, amd64, 15.945 MB, 12 CPUs, 922 GB livres; detectou nginx/sqlite3 ausentes, node v18 antigo, Ollama/instalação/backups ausentes |
| 2 | Instalação limpa inicial | FALHOU parcial (12/14) | Serviços, API, banco, migrations, seed, Ollama, modelo e inferência OK; 2 testes do Nginx falharam (site padrão não detectado). Corrigido e retestado |
| 3 | Segunda execução do instalador | PASSOU (14/14) | Detectou instalação existente, criou backup `pre-update` validado, recompilou, banco/migrations/seed preservados; usuário e `Setting teste.persistencia` mantidos |
| 4 | Serviços, API, frontend, Nginx, Ollama, banco | PASSOU | 4 serviços ativos e habilitados; `/api/health` = `status ok`, `database ok`, Ollama acessível e modelo disponível; Nginx responde frontend e `/api`; `diagnose.sh` sem falhas |
| 5 | Comunicação real com o modelo | PASSOU | `POST /api/generate` com `qwen2.5:0.5b` retornou `response="OK."` |
| 6 | Banco SQLite | PASSOU | `PRAGMA integrity_check` = ok; 1 migration aplicada; 1 usuário `SUPER_ADMIN` com `mustChangePassword=1` e hash bcrypt |
| 7 | Inicialização após reinicialização | PASSOU | `wsl --terminate` + novo início: ollama, nginx, backend e frontend `active`/`enabled`; health OK com uptime ~21 s; dados intactos |
| 8 | Consumo de RAM | MEDIDO | Com modelo carregado: llama-server ~504 MB, backend ~100 MB, Next ~98 MB, `ollama serve` ~49 MB, nginx ~20 MB; sistema em ~764 MB de uso |
| 9 | Backup manual | PASSOU | `20261221-163448-manual-test`, 2351 bytes, SHA-256 conferido, tar com 13 entradas; manifesto com id, data, versão, tamanho, hash, conteúdo e aviso de segredos |
| 10 | Desinstalação preservando backups | PASSOU | Removeu unidades, site Nginx (restaurou `sites-enabled/default`), app, dados, config e modelos; backups intactos; `--check` reconheceu o backup |
| 11 | Backup adulterado | PASSOU | Restauração recusada (`RC=1`) antes de qualquer alteração; nenhum diretório/arquivo criado; `--check` ignorou o backup inválido |
| 12 | Restauração em instalação limpa (`--restore`) | PASSOU (14/14) | Dados restaurados: hash do admin idêntico ao anterior, `installation.initializedAt`, `teste.persistencia` e `teste.restore` restaurados; SQLite íntegro; JWT/modelo restaurados; modelo rebaixado do backup e rebaixado via Ollama pull |
| 13 | Restauração automática em instalação limpa (`./install.sh --yes`) | PASSOU (14/14) | Detectou backup válido, selecionou `20261221-163448-manual-test`, restaurou e passou nos 14 testes; dados idênticos |
| 14 | `update.sh` instalado (`/opt/tributai/scripts/update.sh --yes`) | PASSOU (14/14) | Backup `pre-update` validado, recompilação a partir de `/opt/tributai/app`, serviços reiniciados, dados preservados |
| 15 | Instalação limpa final (`--clean`) com código corrigido | PASSOU (14/14) | Novo `SUPER_ADMIN` com nova senha temporária, banco limpo sem dados de teste, 4 serviços ativos, health OK |
| 16 | Detecção ARM64 | PARCIAL (simulada) | Com `uname` simulado: `Arquitetura: arm64 (detectada: aarch64)`. Código mapeia Node `linux-arm64` e Ollama oficial multiarquitetura. Instalação real ARM64 não executada (host amd64) |

## Falhas encontradas e correções realizadas

1. **Ordem de inicialização do instalador** — `ensure_packages`/`ensure_node` rodavam antes de `ensure_dirs`; `LOG_FILE` vazio causava erro no `apt-get`. Corrigido: diretórios e log criados primeiro.
2. **Arquitetura do Node.js** — pacote oficial usa `x64`, não `amd64`. Corrigido mapeamento `amd64 → x64` / `arm64 → arm64`.
3. **Dependência do Ollama** — instalador oficial exige `zstd`. Adicionado às dependências e ao `--check`.
4. **Site padrão do Nginx** — detecção procurava texto no arquivo errado; o site padrão do Ubuntu aponta para `/var/www/html`. Detecção passou a usar `root /var/www/html|index.nginx-debian|Welcome to nginx`; remoção só do symlink, preservando o arquivo original; restauração do symlink na desinstalação.
5. **Código de saída do `backup.sh`** — função de limpeza do trap `EXIT` terminava com teste falso e retornava 1 mesmo com backup válido. Corrigido preservando o código de saída original.
6. **Manifesto de backup (campo numérico `format`)** — validação procurava `"format":"1"` (texto). Corrigido para ler número.
7. **Leitura de campos booleanos/numéricos do `install.json`** — `disabled_default_site` e `size_bytes` vinham vazios. Corrigido com leitor de metadados para texto, booleano e número.
8. **Validação de backup antes de alterações** — a restauração criava diretórios vazios antes de validar o backup. Corrigido: hash/leitura/caminhos validados antes de qualquer alteração no sistema.
9. **`--check` pós-instalação** — não detectava a instalação existente. Corrigido para consultar diretamente os artefatos instalados.
10. **Endurecimento/limpeza** — `X-Powered-By` removido do NestJS; `app.prev` removido após atualização bem-sucedida; permissões dos templates em `/opt/tributai/scripts/deploy` normalizadas (755/644).

## Pendências e limitações conhecidas

- **ARM64 real:** instalação completa não executada (host de teste é amd64). Validar em VPS ARM64 real na Fase 11.
- **VPS real:** instalação em VPS limpa não executada (Fase 11).
- **VPS com pouca RAM (2 GB):** execução em regime foi validada em 16 GB; consumo em repouso medido ~0,76 GB com o modelo de 0,5 B carregado. O build (npm/Next.js) pode precisar de swap em VPS de 2 GB. Testar em VPS limitada antes de publicar.
- **HTTPS/Certbot:** fluxo implementado, mas não testado (ambiente local sem domínio público). Em falha, o instalador avisa e mantém HTTP.
- **`--uninstall --purge`:** implementado, não executado nos testes por ser destrutivo (exige autorização explícita).
- **Rollback automático de atualização:** implementado (backup pré-operação + `app.prev` + restauração), não exercitado por injeção de falha.
- **Testes de segurança, autenticação, Privacy Guard, painel, RAG, chat, atualização tributária e backup pelo painel:** pertencem às fases seguintes e ainda não existem.

## Recomendação de modelo (provisória)

| Cenário | Modelo |
|---|---|
| VPS muito limitada / testes | `qwen2.5:0.5b` (~0,4 GB) |
| MVP em VPS 4–8 GB (padrão do instalador) | `qwen2.5:1.5b` (~1,0 GB) |
| 8–16 GB, melhor qualidade em português | `qwen2.5:3b` (~2,0 GB) ou `llama3.1:8b` (~4,9 GB) |

A escolha final deve ser confirmada com avaliação de qualidade das respostas com RAG na fase de inteligência artificial.

## Segurança já aplicada (base para as próximas fases)

- Serviços de aplicação e Ollama escutam apenas em `127.0.0.1`; única porta pública é o Nginx (80/443).
- Segredos em `/opt/tributai/config/*.env` com permissão 640 `root:tributai`; senha inicial somente em `initial-admin.txt` (600 root) e exibida no console.
- Backups com permissão 600 e diretório 700; manifesto com aviso de que contêm segredos (tratamento definitivo de chaves na fase de backup).
- Serviços systemd com `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp` e escrita restrita a `data/` e `logs/`.
- Senha do admin armazenada com bcrypt (custo 12); `mustChangePassword=true` para ser exigido no primeiro acesso na fase de autenticação.
- Sem credenciais de produção nos testes; nenhum segredo foi gravado neste relatório.

## Próxima etapa

**Autenticação e segurança** (seção 6 do plano; Fase 4 da ordem obrigatória): perfis `SUPER_ADMIN` e `USER`, login por telefone + senha, hash seguro, bloqueio de conta, proteção contra força bruta, sessão com expiração, cookies seguros, troca obrigatória de senha no primeiro acesso, redefinição de credenciais pelo administrador e ausência de cadastro público. Depois: Privacy Guard, painel administrativo, Ollama+RAG, chat, atualização tributária, backup pelo painel, testes finais e VPS real.
