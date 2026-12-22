# Instalação do TributAI

## 1. Requisitos

| Item | Mínimo | Recomendado |
|---|---|---|
| Sistema | Ubuntu 22.04+ / Debian 12+ (WSL2 com systemd ou VPS) | Ubuntu 24.04 LTS |
| Arquitetura | amd64 ou arm64 | amd64 |
| RAM | 2 GB | 4 GB ou mais |
| CPU | 1 núcleo | 2+ núcleos |
| Disco | 4 GB livres + tamanho do modelo | 10 GB |
| GPU | não exigida | — |
| Privilégios | root/sudo | — |

Docker e Kubernetes não são usados. A inferência é feita pelo Ollama local em CPU.

### WSL2

Verifique se o systemd está ativo:

```bash
ps -p 1 -o comm=     # deve mostrar: systemd
```

Se não estiver, crie/edite `/etc/wsl.conf` com:

```ini
[boot]
systemd=true
```

e execute `wsl --shutdown` no Windows. Depois reabra o Ubuntu.

## 2. Modos de execução do instalador

```bash
./install.sh                  # decide automaticamente: limpa, atualização ou restauração
./install.sh --check          # diagnóstico do ambiente (não altera nada)
./install.sh --restore [ID]   # restaura backup (ID ou o mais recente válido)
./install.sh --update         # atualização de instalação existente (backup antes)
./install.sh --uninstall      # remove a instalação; backups são preservados
```

Opções: `--purge` (com `--uninstall`, apaga backups/modelos), `--clean` (ignora restauração automática), `--yes`, `--model NOME`, `--skip-model`, `--domain HOST`, `--email EMAIL`, `--admin-phone TELEFONE`.

### Regras de decisão

1. **Instalação existente + `./install.sh`**: o instalador cria um backup validado (`pre-update`) e executa a atualização. Nunca sobrescreve dados sem backup.
2. **Instalação limpa com backup válido em `/opt/tributai/backups/`**: o instalador valida hash e manifesto e oferece a restauração automática (padrão: sim). Com `--yes` a restauração é automática; `--clean` força instalação limpa.
3. **Sem backup e sem instalação**: instalação limpa.
4. **`--restore`**: o arquivo é validado (hash SHA-256, leitura do tar, caminhos seguros) antes de qualquer alteração. Se já existir instalação, é criado backup `pre-restore` antes.

## 3. O que o instalador faz

1. Identifica distribuição, versão e arquitetura (amd64/arm64).
2. Verifica RAM, CPU, disco, privilégios e systemd.
3. Instala pacotes necessários (curl, git, nginx, sqlite3, openssl, xz-utils etc.).
4. Instala o Node.js 22 LTS oficial (com verificação SHA-256) quando o Node do sistema é anterior ao 20.
5. Instala o Ollama (modo CPU) e configura `OLLAMA_MODELS=/opt/tributai/models/ollama` e `OLLAMA_HOST=127.0.0.1:11434`.
6. Cria a estrutura `/opt/tributai/` com permissões restritas e o usuário de sistema `tributai`.
7. Gera `/opt/tributai/config/backend.env` e `frontend.env` (segredos aleatórios; arquivos 640).
8. Copia backend e frontend para `/opt/tributai/app/`, instala dependências e compila.
9. Configura o SQLite em `/opt/tributai/data/database/tributai.db` e aplica migrations Prisma.
10. Cria o `SUPER_ADMIN` inicial com senha temporária aleatória (exigida troca no primeiro acesso).
11. Instala os serviços `tributai-backend` e `tributai-frontend` no systemd.
12. Configura o Nginx como proxy reverso (porta 80) e HTTPS via Certbot quando há `--domain` e `--email`. Em `--update`, o domínio é recuperado de `install.json` e o certificado existente é reaplicado ao Nginx (não é necessário repetir `--domain`/`--email`).
13. Baixa o modelo do Ollama (padrão `qwen2.5:1.5b`) salvo com `--skip-model`.
14. Inicia os serviços e executa testes de funcionamento (serviços, API, banco, frontend, Nginx, página de login, proteção das APIs, Ollama e inferência de teste). Quando o HTTPS está ativo, os testes do Nginx usam `https://<domínio>` com `--resolve <domínio>:443:127.0.0.1`.

## 4. Acesso

Ao final, o instalador mostra o endereço e as credenciais iniciais. Em uma instalação nova:

- Telefone inicial padrão: `5500000000000` (alterável com `--admin-phone`).
- Senha temporária aleatória: exibida uma única vez e gravada em `/opt/tributai/config/initial-admin.txt` (root, 600).
- O arquivo deve ser removido após guardar a senha.

Páginas iniciais:

- `/login` — login por telefone e senha (não há cadastro público).
- `/trocar-senha` — troca obrigatória de senha no primeiro acesso.
- `/` — painel inicial (exige login).
- `/usuarios` — gestão de usuários, restrita a `SUPER_ADMIN` (criar, desbloquear, redefinir senha, ativar/desativar).

Regras de segurança da fase de autenticação:

- Senhas armazenadas com bcrypt (custo 12); senha com 12 a 128 caracteres, letra e número.
- Sessão em cookie `HttpOnly` e `SameSite=Lax` (com `Secure` em HTTPS), expiração absoluta de 8 h e por inatividade de 60 min (ajustáveis por `SESSION_TTL_HOURS` e `SESSION_IDLE_MINUTES` no `backend.env`).
- Conta bloqueada por 15 min após 5 tentativas inválidas; limite de 20 tentativas de login por IP a cada 5 min.
- Ações administrativas revogam sessões do usuário afetado; é obrigatório manter ao menos um `SUPER_ADMIN` ativo.
- O bloqueio manual ou a redefinição de senha são feitos pelo administrador em `/usuarios`.

## 5. Backup e restauração

- Backups em `/opt/tributai/backups/tributai-backup-<ID>.tar.gz` (+ `.manifest.json`), permissão 600; diretório `tributai:tributai` 700.
- Conteúdo: banco de dados (cópia consistente via SQLite), diretórios de dados, configurações e configuração do Nginx. Modelos não são incluídos (opcional).
- O manifesto contém: identificador, data, versão do sistema, host, arquitetura, tamanho, SHA-256, conteúdo e aviso de segredos.
- Retenção padrão: 10 backups mais recentes (`TRIBUTAI_BACKUP_KEEP`).
- Backup pelo painel (`/backup`, restrito a `SUPER_ADMIN`): executa `/opt/tributai/scripts/backup.sh` como usuário `tributai`; o backup manual como root também é aceito.

## 6. Diagnóstico e logs

```bash
sudo /opt/tributai/scripts/diagnose.sh
sudo journalctl -u tributai-backend -n 50 --no-pager
tail -n 100 /opt/tributai/logs/install.log
```

## 7. Desinstalação

```bash
sudo ./install.sh --uninstall
```

Remove serviços, Nginx, aplicação, dados, configurações e modelos. Os backups em `/opt/tributai/backups/` são preservados. Para remover também os backups: `sudo ./install.sh --uninstall --purge --yes`.

O Ollama e os pacotes do sistema não são removidos pela desinstalação.

## 8. Modelo recomendado

| Cenário | Modelo | Tamanho aproximado |
|---|---|---|
| Testes e VPS muito limitada (2–4 GB) | `qwen2.5:0.5b` | ~0,4 GB |
| Recomendado para MVP (4–8 GB) | `qwen2.5:1.5b` | ~1,0 GB |
| Melhor qualidade em português (8–16 GB) | `qwen2.5:3b` ou `llama3.1:8b` | ~2,0 GB / ~4,9 GB |

Para trocar de modelo, use `--model` no instalador ou `ollama pull` + edição de `OLLAMA_MODEL` em `/opt/tributai/config/backend.env` seguida de `systemctl restart tributai-backend` (não há troca pelo painel).
