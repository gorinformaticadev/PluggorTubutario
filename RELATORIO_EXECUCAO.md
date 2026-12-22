# RELATÓRIO DE EXECUÇÃO — TributAI

Protocolo de acompanhamento do projeto. Cópia instalada em `/opt/tributai/RELATORIO_EXECUCAO.md`.

- **Data:** 2026-12-22
- **Versão do sistema:** 0.1.0
- **Ambiente de teste local:** WSL2 Ubuntu 24.04.5 LTS, amd64 (x86_64), 12 CPUs, 15.945 MB RAM, systemd ativo, sem GPU
- **Ambiente de validação real (Fase 11):** VPS Ubuntu 24.04.5 LTS, amd64 (x86_64), 2 vCPU, 7.940 MB RAM, ~387 GB de disco, systemd ativo, sem GPU, endereço público `144.126.158.178`, domínio `crm.pluggor.com.br` (HTTPS com Let's Encrypt/Certbot 2.9.0)
- **Modelo usado nos testes locais:** `qwen2.5:0.5b` (~0,4 GB); **modelo padrão/instalado no VPS:** `qwen2.5:1.5b` (~1,0 GB)
- **Node.js:** 22.24.0 (instalado pelo instalador a partir do pacote oficial)

## Fases concluídas

| Fase | Escopo | Situação |
|---|---|---|
| 1 | Instalador autônomo `install.sh`, estrutura `/opt/tributai`, backend/frontend mínimos, systemd, Nginx, Ollama, SQLite/Prisma, backup/restauração, scripts auxiliares | Concluída |
| 2 | Testes reais do instalador em WSL2 Ubuntu 24.04 | Concluída |
| 3 | Correção das falhas encontradas, reteste e aprovação do instalador | Concluída |
| 4 | Autenticação e segurança: login por telefone/senha, cookie de sessão `HttpOnly`/`SameSite=Lax`/`Secure` em HTTPS, troca obrigatória de senha, bloqueio após 5 falhas (15 min), limite de 20 logins por IP/5 min, gestão de usuários por `SUPER_ADMIN`, cabeçalhos de segurança, verificação de origem | Concluída |
| 5 | Privacy Guard (mascaramento de dados sensíveis), painel administrativo, base documental com RAG (chunks + busca por similaridade), chat com Ollama local | Concluída |
| 6 | Atualização tributária: feed de atualizações (`type=update`) e página `/atualizacoes` | Concluída |
| 7 | Backup pelo painel: `GET/POST /api/backup` e página `/backup` (executa `backup.sh`) | Concluída |
| 8 | Testes finais e script de smoke test (`scripts/test-all.sh`); documentação consolidada | Concluída |
| 11 | Validação em VPS real: instalação limpa, HTTPS/Certbot, login/troca de senha, atualização, backup pelo painel, rollback por falha, desinstalação, purge e testes de segurança | Concluída |

## Fase 11 — validação em VPS real

### Resultados

| # | Teste | Resultado | Evidência resumida |
|---|---|---|---|
| 1 | Instalação limpa em VPS Ubuntu 24.04.5 (x86_64, 7,9 GB) | PASSOU | Pacotes, Node 22.24.0, Ollama 127.0.0.1:11434, modelo `qwen2.5:1.5b`, builds, migrations, admin inicial, 4 serviços ativos (`tributai-backend`, `tributai-frontend`, `nginx`, `ollama`) |
| 2 | HTTPS com Certbot no domínio real | PASSOU | Certificado emitido para `crm.pluggor.com.br`; `/api/health` via HTTPS com `database:ok` e `modelAvailable:true`; `/api/auth/me` = 401; `/` redireciona para login |
| 3 | Login do administrador e troca de senha | PASSOU | Login inicial com senha temporária, troca obrigatória no primeiro acesso e novo login validados no navegador pelo usuário e via API |
| 4 | Atualização com o código corrigido (`install.sh --update --yes`) | PASSOU (17/17) | Domínio recuperado de `install.json`; backup `pre-update` validado; app anterior preservado em `app.prev`; HTTPS reaplicado com o certificado existente; 17 testes PASS, incluindo os 5 testes do Nginx via `https://crm.pluggor.com.br` com `--resolve` para 127.0.0.1 |
| 5 | Diagnóstico no VPS (`diagnose.sh`) | PASSOU | 4 serviços ativos, backend/frontend locais OK, Nginx via HTTPS OK, SQLite íntegro, Ollama e modelo OK, backup válido, "sem falhas" |
| 6 | Backup pelo painel (`POST /api/backup`) | PASSOU | Antes da correção falhava com "Execute o backup como root"; após a correção criou `20261222-130318-manual` (6.139 bytes) e, ao final, `20261222-131328-manual` (6.498 bytes), listados por `GET /api/backup` |
| 7 | Testes de segurança (HTTPS, 48 verificações) | PASSOU (48/48) | Detalhado abaixo |
| 8 | Rollback automático por injeção de falha | PASSOU | Erro TypeScript injetado no backend da cópia de atualização; `tsc` falhou → "Iniciando rollback automático" → banco/config restaurados do backup `20261222-130543-pre-update`, `app.prev` devolvido, serviços reiniciados; pós-rollback: health OK, login do admin OK, `diagnose.sh` sem falhas, código quebrado ausente de `app/` |
| 9 | `--uninstall --yes` (preserva backups) | PASSOU | Serviços e unidades removidos, site do Nginx removido e `sites-enabled/default` restaurado, app/dados/config/modelos/scripts removidos; apenas `/opt/tributai/backups` preservado (4 backups); `--check` reconheceu os backups |
| 10 | Reinstalação após desinstalação (`install.sh --yes`) | PASSOU (17/17) | Detectou backup válido, restaurou `20261222-130543-pre-update`, recuperou domínio, reaplicou HTTPS, 17 testes PASS; login com a senha do usuário e `diagnose.sh` OK |
| 11 | `--uninstall --purge --yes` | PASSOU | `/opt/tributai` removido por completo (inclusive backups), usuário `tributai` removido, unidades systemd e site do Nginx removidos, `default` restaurado; Ollama, Nginx e `/etc/letsencrypt` mantidos (conforme mensagem do instalador) |
| 12 | Recuperação após purge (backup guardado fora de `/opt/tributai`) | PASSOU (17/17) | Backup `20261222-130543-pre-update` devolvido a `/opt/tributai/backups` e restaurado pelo `install.sh --yes --domain ... --email ...`; HTTPS reaplicado, 17 testes PASS, login do usuário OK, `diagnose.sh` OK, backup pelo painel OK |

### Testes de segurança (48/48 PASS)

- **Rotas protegidas sem sessão:** `/api/auth/me`, `/api/admin/users`, `/api/admin/stats`, `/api/admin/settings`, `/api/backup`, `/api/documents`, `/api/chat/conversations`, `/api/updates` → 401.
- **Cabeçalhos de segurança:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; `X-Powered-By` ausente na API e no frontend; `Cache-Control: no-store` em `/api/auth`.
- **Verificação de origem em POST:** `Origin` externa, inválida e de host parecido → 403.
- **Sessão:** cookie `HttpOnly`, `SameSite=Lax` e `Secure`; logout revoga a sessão (requisição seguinte → 401).
- **Troca obrigatória de senha:** usuário novo (`USER`) recebe senha temporária, primeiro login com `mustChangePassword=true`; acesso a rotas comuns bloqueado com 403 `PASSWORD_CHANGE_REQUIRED`; senha fraca → 400; senha válida libera o acesso; `USER` recebe 403 em `/api/admin/users` e `/api/backup`.
- **Bloqueio de conta:** 4 senhas erradas → 401; 5ª falha → 423; senha correta continua bloqueada (423); desbloqueio pelo admin → 200; login volta a funcionar.
- **Limite por IP:** 21 tentativas de login inválidas em 5 min → 429 na tentativa #20/#21.
- **Limpeza:** usuário de teste desativado via API e removido do banco (dados de teste não permanecem).

### Falhas encontradas e correções da Fase 11

1. **Testes do instalador falhavam com HTTPS ativo** — o Certbot reescreve o `tributai.conf` (bloco 443 para o domínio e servidor `default_server` na porta 80 retornando 404), então os testes via `http://127.0.0.1` recebiam 404. Corrigido: `configure_nginx_test_target` passa a usar `https://$DOMAIN` com `curl --resolve "$DOMAIN:443:127.0.0.1"` quando o certificado existe e responde; os testes de Nginx, login, `/api/auth/me` e `/api/admin/users` usam esse alvo. O `diagnose.sh` recebeu a mesma lógica.
2. **`--update` sem `--domain` perderia o domínio e o HTTPS** — `configure_nginx` regerava o site com `server_name _` e `setup_https` retornava sem e-mail. Corrigido: `load_existing_domain` recupera o domínio de `install.json` (ou do `server_name` do Nginx) e `setup_https` reaplica o certificado existente (`certbot install --nginx --redirect`, com fallback para `certbot --nginx` sem exigir e-mail quando o certificado já existe).
3. **Backup pelo painel falhava no VPS** — o backend roda como `tributai` (systemd) e o `backup.sh` exigia root ("Execute o backup como root"), além do diretório `/opt/tributai/backups` ser `root:tributai` 700 e o `ReadWritePaths` do backend não incluir `backups`. Corrigido: `backup.sh` aceita root ou `tributai`, `ensure_dirs` cria `backups` como `tributai:tributai` 700 e a unidade do backend inclui `ReadWritePaths=.../backups`.
4. **`diagnose.sh` com HTTPS** — a verificação do Nginx via `http://127.0.0.1` falhava; passou a usar o domínio com `--resolve` quando o certificado existe.

## Testes locais (Fases 1–3, WSL2) — resumo

| # | Teste | Resultado | Evidência resumida |
|---|---|---|---|
| 1 | `install.sh --check` antes de instalar | PASSOU | Ubuntu 24.04.5, amd64, 15.945 MB, 12 CPUs, 922 GB livres |
| 2 | Instalação limpa inicial | FALHOU parcial (12/14) | 2 testes do Nginx falharam (site padrão); corrigido e retestado |
| 3 | Segunda execução do instalador | PASSOU (14/14) | Backup `pre-update` validado, dados preservados |
| 4 | Serviços, API, frontend, Nginx, Ollama, banco | PASSOU | 4 serviços ativos; health OK; diagnose sem falhas |
| 5 | Comunicação real com o modelo | PASSOU | `POST /api/generate` com `qwen2.5:0.5b` retornou `response="OK."` |
| 6 | Banco SQLite | PASSOU | `integrity_check` = ok; migration aplicada; `SUPER_ADMIN` com bcrypt |
| 7 | Inicialização após reinicialização | PASSOU | Serviços `active`/`enabled`; dados intactos |
| 8 | Consumo de RAM (repouso, modelo 0,5 B) | MEDIDO | ~0,76 GB no total |
| 9 | Backup manual | PASSOU | Hash e manifesto conferidos |
| 10 | Desinstalação preservando backups | PASSOU | Backups intactos; `--check` reconheceu o backup |
| 11 | Backup adulterado | PASSOU | Restauração recusada antes de qualquer alteração |
| 12 | Restauração em instalação limpa (`--restore`) | PASSOU (14/14) | Dados restaurados; SQLite íntegro |
| 13 | Restauração automática (`./install.sh --yes`) | PASSOU (14/14) | Backup válido detectado e restaurado |
| 14 | `update.sh` instalado | PASSOU (14/14) | Backup validado, recompilação, dados preservados |
| 15 | Instalação limpa final (`--clean`) | PASSOU (14/14) | Novo `SUPER_ADMIN`, banco limpo, 4 serviços ativos |
| 16 | Detecção ARM64 | PARCIAL (simulada) | `uname` simulado → `Arquitetura: arm64`; instalação real ARM64 não executada |

## Pendências e limitações conhecidas

- **ARM64 real:** instalação completa em VPS ARM64 real não executada (hosts de teste são amd64).
- **VPS com 2 GB de RAM:** a execução em regime foi validada em 16 GB (WSL) e ~8 GB (VPS); o build (npm/Next.js) pode precisar de swap em VPS de 2 GB. Testar em VPS limitada antes de publicar nesse perfil.
- **`--uninstall --purge`:** mantém Ollama, pacotes do sistema, `/etc/letsencrypt` e a configuração do Certbot (por design; o instalador informa isso). Os backups são apagados.
- **Renovação do certificado:** feita pelo `certbot.timer` instalado pelo pacote do Certbot (renovação automática padrão do Let's Encrypt).
- **Troca de modelo:** feita por `--model` no instalador ou `ollama pull` + `OLLAMA_MODEL` em `backend.env` + reinício do `tributai-backend`; não há troca pelo painel.

## Recomendação de modelo (provisória)

| Cenário | Modelo |
|---|---|
| VPS muito limitada / testes | `qwen2.5:0.5b` (~0,4 GB) |
| MVP em VPS 4–8 GB (padrão do instalador) | `qwen2.5:1.5b` (~1,0 GB) |
| 8–16 GB, melhor qualidade em português | `qwen2.5:3b` (~2,0 GB) ou `llama3.1:8b` (~4,9 GB) |

## Segurança aplicada em produção

- Serviços de aplicação e Ollama escutam apenas em `127.0.0.1`; única porta pública é o Nginx (80/443).
- Segredos em `/opt/tributai/config/*.env` (root:tributai, 640); senha inicial somente em `initial-admin.txt` (600 root) e exibida no console.
- Backups com permissão 600 em diretório 700 (`tributai:tributai`); acesso pelo painel restrito a `SUPER_ADMIN`; manifesto com aviso de que contêm segredos.
- Serviços systemd com `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp` e escrita restrita a `data/`, `logs/` e `backups/` (backend).
- Senha do admin em bcrypt (custo 12); sessão em cookie `HttpOnly`/`SameSite=Lax`/`Secure` (HTTPS); bloqueio após 5 falhas por 15 min; limite de 20 logins por IP/5 min; verificação de origem em métodos que alteram estado; `trust proxy` restrito ao loopback do Nginx.

## Próxima etapa

**Todas as fases previstas (1 a 8 e 11) estão concluídas.** Restam validações opcionais de infraestrutura: instalação em ARM64 real e em VPS com 2 GB de RAM antes de publicar nesses perfis. Publicação em produção depende de decisão do responsável (o código está no repositório local, sem push).
