#!/usr/bin/env bash
# =============================================================================
# TributAI - Instalador autônomo (Fase 1)
# Ubuntu/Debian (amd64 ou arm64), sem Docker, sem GPU, com Ollama local.
#
# Uso:
#   ./install.sh                  Instalação limpa, atualização (se já existir) ou restauração (se houver backup)
#   ./install.sh --check          Somente verifica o ambiente (não altera nada)
#   ./install.sh --restore [ID]   Restaura um backup (padrão: mais recente válido)
#   ./install.sh --update         Atualiza uma instalação existente (faz backup antes)
#   ./install.sh --uninstall      Remove a instalação, preservando os backups
# Opções:
#   --purge                       Com --uninstall, remove também backups, dados e modelos
#   --clean                       Ignora restauração automática e faz instalação limpa
#   --yes, -y                     Não pergunta nada (confirmações automáticas)
#   --model NOME                  Modelo do Ollama a usar (padrão: qwen2.5:3b)
#   --embed-model NOME            Modelo de embeddings (padrão: nomic-embed-text)
#   --skip-model                  Não baixa modelo do Ollama
#   --domain HOST                 Domínio público para o Nginx/HTTPS
#   --email EMAIL                 E-mail para o Let's Encrypt (Certbot)
#   --admin-phone TELEFONE        Telefone do SUPER_ADMIN inicial (padrão: 5500000000000)
# =============================================================================
set -Eeuo pipefail
IFS=$'\n\t'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="/opt/tributai"
APP_DIR="$INSTALL_DIR/app"
DATA_DIR="$INSTALL_DIR/data"
DB_DIR="$DATA_DIR/database"
DB_PATH="$DB_DIR/tributai.db"
DB_URL="file:$DB_PATH"
MODELS_DIR="$INSTALL_DIR/models"
BACKUP_DIR="$INSTALL_DIR/backups"
LOG_DIR="$INSTALL_DIR/logs"
CONFIG_DIR="$INSTALL_DIR/config"
SCRIPTS_DIR="$INSTALL_DIR/scripts"

# Em WSL2 com networkingMode=mirrored, o loopback 127.0.0.1 e compartilhado com o Windows.
# Se houver um Ollama no Windows na porta 11434, o Ollama do Linux usa 11435.
WSL_MIRRORED=0
case "$(ip -4 addr show dev lo 2>/dev/null || true)" in
  *"10.255.255.254/"*) WSL_MIRRORED=1 ;;
esac
OLLAMA_PORT="${TRIBUTAI_OLLAMA_PORT:-11434}"
if [ "$WSL_MIRRORED" = "1" ] && [ -z "${TRIBUTAI_OLLAMA_PORT:-}" ]; then OLLAMA_PORT="11435"; fi
export OLLAMA_HOST="127.0.0.1:$OLLAMA_PORT"
OLLAMA_URL="http://$OLLAMA_HOST"

# Em WSL2 mirrored o acesso externo e publicado pelo Windows (portproxy -> 127.0.0.1:8080),
# entao o Nginx local usa a porta 8080 para nao conflitar com o portproxy na porta 80.
NGINX_PORT="${TRIBUTAI_NGINX_PORT:-80}"
NGINX_PORT_EXPLICIT=0
if [ -n "${TRIBUTAI_NGINX_PORT:-}" ]; then NGINX_PORT_EXPLICIT=1; fi
if [ "$WSL_MIRRORED" = "1" ] && [ -z "${TRIBUTAI_NGINX_PORT:-}" ]; then NGINX_PORT="8080"; NGINX_PORT_EXPLICIT=1; fi
NGINX_URL="http://127.0.0.1:$NGINX_PORT"
# Alvo usado nos testes do Nginx (muda para HTTPS com --resolve quando o Certbot esta ativo).
NGINX_TEST_URL="$NGINX_URL"
NGINX_TEST_CURL=()

if [ -f "$SCRIPT_DIR/VERSION" ]; then
  VERSION="$(tr -d '[:space:]' < "$SCRIPT_DIR/VERSION")"
else
  VERSION="0.1.0"
fi

REQUESTED_MODE="install"
MODE=""
RESTORE_TARGET="latest"
DOMAIN=""
EMAIL=""
MODEL="${TRIBUTAI_MODEL:-qwen2.5:3b}"
MODEL_EXPLICIT=0
EMBED_MODEL="${TRIBUTAI_EMBED_MODEL:-nomic-embed-text}"
EMBED_MODEL_EXPLICIT=0
SKIP_MODEL=0
ASSUME_YES=0
PURGE=0
FORCE_CLEAN=0
ADMIN_PHONE="${TRIBUTAI_ADMIN_PHONE:-5500000000000}"

ARCH=""
ARCH_RAW=""
DISTRO_ID="unknown"
DISTRO_VERSION="unknown"
DISTRO_NAME="unknown"
RAM_MB=0
CPU_CORES=1
DISK_AVAIL_GB="0"
HAS_SYSTEMD=0

NODE_BIN=""
TEMPLATE_DIR=""
DISABLED_DEFAULT_SITE="false"
EXISTING=0
INSTALLED_VERSION=""
LOG_FILE=""

CREATED_ADMIN=0
ADMIN_PHONE_SHOWN=""
ADMIN_PASSWORD_SHOWN=""

TEST_RESULTS=()
PRE_BACKUP_ID=""
CAN_ROLLBACK=0
ROLLBACK_ACTIVE=0

if [ -t 1 ]; then
  C_BLUE='\033[1;34m'; C_GREEN='\033[1;32m'; C_YELLOW='\033[1;33m'; C_RED='\033[1;31m'; C_RESET='\033[0m'
else
  C_BLUE=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_RESET=''
fi

# -----------------------------------------------------------------------------
# Utilidades
# -----------------------------------------------------------------------------
timestamp() { date +%H:%M:%S; }

log() {
  local msg="[$(timestamp)] $*"
  echo -e "${C_BLUE}${msg}${C_RESET}"
  if [ -n "$LOG_FILE" ]; then echo "$msg" >> "$LOG_FILE" 2>/dev/null || true; fi
}
ok() {
  local msg="[$(timestamp)] OK: $*"
  echo -e "${C_GREEN}${msg}${C_RESET}"
  if [ -n "$LOG_FILE" ]; then echo "$msg" >> "$LOG_FILE" 2>/dev/null || true; fi
}
warn() {
  local msg="[$(timestamp)] AVISO: $*"
  echo -e "${C_YELLOW}${msg}${C_RESET}" >&2
  if [ -n "$LOG_FILE" ]; then echo "$msg" >> "$LOG_FILE" 2>/dev/null || true; fi
}
die() {
  local msg="[$(timestamp)] ERRO: $*"
  echo -e "${C_RED}${msg}${C_RESET}" >&2
  if [ -n "$LOG_FILE" ]; then echo "$msg" >> "$LOG_FILE" 2>/dev/null || true; fi
  exit 1
}

on_error() {
  local line="$1" code="$2"
  local msg="[$(timestamp)] ERRO: comando falhou na linha $line (código $code)."
  if [ -n "$LOG_FILE" ]; then echo "$msg" >> "$LOG_FILE" 2>/dev/null || true; fi
  echo -e "${C_RED}${msg}${C_RESET}" >&2
  exit "$code"
}

on_exit() {
  local code="$?"
  if [ "$ROLLBACK_ACTIVE" = "1" ]; then
    ROLLBACK_ACTIVE=0
    echo "Iniciando rollback automático..." >&2
    if attempt_rollback; then
      echo "Rollback concluído. O estado anterior foi restaurado (backup $PRE_BACKUP_ID)." >&2
    else
      echo "AVISO: rollback automático não foi concluído. Use: sudo ./install.sh --restore $PRE_BACKUP_ID" >&2
    fi
  fi
  exit "$code"
}

trap 'on_error "$LINENO" "$?"' ERR
trap 'on_exit' EXIT

usage() {
  cat <<'EOF'
TributAI - instalador

Uso:
  ./install.sh                  Instalação limpa / atualização / restauração automática
  ./install.sh --check          Verifica o ambiente (somente leitura)
  ./install.sh --restore [ID]   Restaura um backup (padrão: mais recente válido)
  ./install.sh --update         Atualiza a instalação existente (backup automático antes)
  ./install.sh --uninstall      Remove a instalação e preserva os backups

Opções:
  --purge                Com --uninstall: remove também backups, dados, app e modelos
  --clean                Ignora restauração automática; força instalação limpa
  --yes, -y              Não solicita confirmações
  --model NOME           Modelo do Ollama (padrão: qwen2.5:3b)
  --embed-model NOME     Modelo de embeddings (padrão: nomic-embed-text; vazio desativa)
  --skip-model           Não baixa modelos do Ollama
  --domain HOST          Domínio público para Nginx/HTTPS
  --email EMAIL          E-mail para o Let's Encrypt
  --admin-phone TELEFONE Telefone do SUPER_ADMIN inicial (padrão: 5500000000000)
  --version              Mostra a versão do instalador
  -h, --help             Mostra esta ajuda
EOF
}

set_mode() {
  if [ "$REQUESTED_MODE" != "install" ] && [ "$REQUESTED_MODE" != "$1" ]; then
    die "Escolha apenas uma operação (--check, --restore, --update ou --uninstall)."
  fi
  REQUESTED_MODE="$1"
}

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --check) set_mode check; shift ;;
      --update) set_mode update; shift ;;
      --uninstall) set_mode uninstall; shift ;;
      --restore)
        set_mode restore
        shift
        if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then
          RESTORE_TARGET="$1"; shift
        fi
        ;;
      --purge) PURGE=1; shift ;;
      --clean) FORCE_CLEAN=1; shift ;;
      --yes|-y) ASSUME_YES=1; shift ;;
      --skip-model) SKIP_MODEL=1; shift ;;
      --model)
        [ $# -ge 2 ] || die "--model requer um nome."
        MODEL="$2"; MODEL_EXPLICIT=1; shift 2
        ;;
      --embed-model)
        [ $# -ge 2 ] || die "--embed-model requer um nome (use vazio para desativar)."
        EMBED_MODEL="$2"; EMBED_MODEL_EXPLICIT=1; shift 2
        ;;
      --domain)
        [ $# -ge 2 ] || die "--domain requer um valor."
        DOMAIN="$2"; shift 2
        ;;
      --email)
        [ $# -ge 2 ] || die "--email requer um valor."
        EMAIL="$2"; shift 2
        ;;
      --admin-phone)
        [ $# -ge 2 ] || die "--admin-phone requer um valor."
        ADMIN_PHONE="$2"; shift 2
        ;;
      --nginx-port)
        [ $# -ge 2 ] || die "--nginx-port requer um valor."
        NGINX_PORT="$2"; NGINX_PORT_EXPLICIT=1; shift 2
        ;;
      --version) echo "TributAI install.sh versão $VERSION"; exit 0 ;;
      --help|-h) usage; exit 0 ;;
      *) die "Opção desconhecida: $1 (use --help)." ;;
    esac
  done
}

json_str() {
  # json_str <arquivo> <chave> -> primeiro valor textual da chave em JSON de uma linha
  sed -n 's/.*"'"$2"'":"\([^"]*\)".*/\1/p' "$1" 2>/dev/null | head -n 1 || true
}

get_env() {
  # get_env <arquivo> <chave>
  sed -n "s/^$2=//p" "$1" 2>/dev/null | head -n 1 || true
}

set_env_var() {
  local f="$1" k="$2" v="$3"
  if grep -q "^${k}=" "$f"; then
    sed -i "s|^${k}=.*|${k}=${v}|" "$f"
  else
    printf '%s=%s\n' "$k" "$v" >> "$f"
  fi
}

get_meta() {
  if [ -f "$CONFIG_DIR/install.json" ]; then
    local v
    v="$(json_str "$CONFIG_DIR/install.json" "$1")"
    if [ -z "$v" ]; then
      v="$(sed -n 's/.*"'"$1"'":\(true\|false\|[0-9][0-9]*\).*/\1/p' "$CONFIG_DIR/install.json" 2>/dev/null | head -n 1 || true)"
    fi
    printf '%s' "$v"
  fi
}

wait_http() {
  local url="$1" timeout="${2:-60}" elapsed=0
  while [ "$elapsed" -lt "$timeout" ]; do
    if curl -fsS --max-time 3 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done
  return 1
}

# -----------------------------------------------------------------------------
# Pré-verificação (somente leitura)
# -----------------------------------------------------------------------------
run_preflight() {
  ARCH_RAW="$(uname -m)"
  case "$ARCH_RAW" in
    x86_64|amd64) ARCH="amd64" ;;
    aarch64|arm64) ARCH="arm64" ;;
    *) ARCH="$ARCH_RAW" ;;
  esac

  if [ -r /etc/os-release ]; then
    DISTRO_ID="$(. /etc/os-release; echo "${ID:-unknown}")"
    DISTRO_VERSION="$(. /etc/os-release; echo "${VERSION_ID:-unknown}")"
    DISTRO_NAME="$(. /etc/os-release; echo "${PRETTY_NAME:-unknown}")"
  fi

  RAM_MB="$(awk '/MemTotal/{printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
  CPU_CORES="$(nproc 2>/dev/null || echo 1)"

  local base="/"
  if [ -d "$INSTALL_DIR" ]; then base="$INSTALL_DIR"; elif [ -d /opt ]; then base="/opt"; fi
  DISK_AVAIL_GB="$(df -Pk "$base" 2>/dev/null | awk 'NR==2{printf "%.1f", $4/1048576}' || echo "0")"
  [ -n "$DISK_AVAIL_GB" ] || DISK_AVAIL_GB="0"

  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    HAS_SYSTEMD=1
  fi
}

validate_environment() {
  [ "$(id -u)" = "0" ] || die "Execute como root (use sudo)."
  if [ "$ARCH" != "amd64" ] && [ "$ARCH" != "arm64" ]; then
    die "Arquitetura não suportada: $ARCH_RAW (suportadas: amd64 e arm64)."
  fi
  [ "$HAS_SYSTEMD" = "1" ] || die "systemd não está ativo. Em WSL2, habilite systemd em /etc/wsl.conf ([boot] systemd=true) e reinicie o WSL."
  [ "$RAM_MB" -ge 1800 ] || die "RAM insuficiente: ${RAM_MB} MB (mínimo 2 GB)."
  if [ "$RAM_MB" -lt 3800 ]; then
    warn "RAM abaixo do recomendado (4 GB); o build pode ficar lento."
  fi
  if awk -v d="$DISK_AVAIL_GB" 'BEGIN{exit !(d < 4)}'; then
    die "Espaço em disco insuficiente: ${DISK_AVAIL_GB} GB livres (mínimo 4 GB)."
  fi
  case "$DISTRO_ID" in
    ubuntu|debian) ;;
    *) warn "Distribuição não validada: $DISTRO_NAME. Suporte principal: Ubuntu 22.04+ e Debian 12+." ;;
  esac
  if [ "$DISTRO_ID" = "ubuntu" ]; then
    local major="${DISTRO_VERSION%%.*}"
    if [ "$major" -lt 22 ] 2>/dev/null; then
      warn "Ubuntu $DISTRO_VERSION é anterior ao 22.04 recomendado."
    fi
  fi
}

print_environment() {
  log "Distribuição: $DISTRO_NAME (id=$DISTRO_ID versão=$DISTRO_VERSION)"
  log "Arquitetura: $ARCH (detectada: $ARCH_RAW)"
  log "Recursos: RAM ${RAM_MB} MB | CPU ${CPU_CORES} núcleo(s) | disco livre ${DISK_AVAIL_GB} GB"
  if [ "$(id -u)" = "0" ]; then
    log "Privilégios: root (OK)"
  else
    log "Privilégios: usuário comum (a instalação exige root)"
  fi
  if [ "$HAS_SYSTEMD" = "1" ]; then
    log "systemd: ativo"
  else
    warn "systemd: inativo (necessário para os serviços)"
  fi
}

# -----------------------------------------------------------------------------
# Backups: descoberta e validação
# -----------------------------------------------------------------------------
validate_backup_manifest() {
  local manifest="$1" archive sha apath fmt
  [ -f "$manifest" ] || return 1
  fmt="$(sed -n 's/.*"format":\([0-9][0-9]*\).*/\1/p' "$manifest" 2>/dev/null | head -n 1 || true)"
  [ "$fmt" = "1" ] || return 1
  archive="$(json_str "$manifest" archive)"
  sha="$(json_str "$manifest" sha256)"
  [ -n "$archive" ] && [ -n "$sha" ] || return 1
  case "$archive" in */*|*..*) return 1 ;; esac
  apath="$(dirname "$manifest")/$archive"
  [ -f "$apath" ] || return 1
  echo "$sha  $apath" | sha256sum -c - >/dev/null 2>&1 || return 1
  tar -tzf "$apath" >/dev/null 2>&1 || return 1
  return 0
}

find_valid_backups() {
  [ -d "$BACKUP_DIR" ] || return 0
  local manifests=()
  shopt -s nullglob
  manifests=("$BACKUP_DIR"/tributai-backup-*.manifest.json)
  shopt -u nullglob
  [ "${#manifests[@]}" -gt 0 ] || return 0
  local m
  while IFS= read -r m; do
    [ -n "$m" ] || continue
    if validate_backup_manifest "$m" 2>/dev/null; then
      echo "$m"
    fi
  done < <(ls -1t "${manifests[@]}" 2>/dev/null || true)
}

resolve_backup_manifest() {
  local target="$1" list first c
  if [ "$target" = "latest" ] || [ -z "$target" ]; then
    list="$(find_valid_backups || true)"
    first="$(printf '%s\n' "$list" | sed -n '1p')"
    [ -n "$first" ] || return 1
    echo "$first"
    return 0
  fi

  local candidates=()
  case "$target" in
    *.manifest.json) candidates+=("$target") ;;
    *.tar.gz) candidates+=("${target%.tar.gz}.manifest.json") ;;
    *)
      candidates+=("$BACKUP_DIR/tributai-backup-$target.manifest.json")
      candidates+=("$BACKUP_DIR/$target.manifest.json")
      candidates+=("$BACKUP_DIR/$target")
      ;;
  esac
  for c in "${candidates[@]}"; do
    if validate_backup_manifest "$c" 2>/dev/null; then
      echo "$c"
      return 0
    fi
  done
  return 1
}

extract_backup() {
  local manifest="$1" stage="$2" archive sha apath listing entry
  archive="$(json_str "$manifest" archive)"
  sha="$(json_str "$manifest" sha256)"
  apath="$(dirname "$manifest")/$archive"
  [ -f "$apath" ] || { echo "Arquivo de backup ausente: $apath" >&2; return 1; }
  echo "$sha  $apath" | sha256sum -c - >/dev/null 2>&1 || { echo "Hash do backup não confere." >&2; return 1; }
  listing="$(tar -tzf "$apath" 2>/dev/null)" || { echo "Arquivo de backup ilegível." >&2; return 1; }
  while IFS= read -r entry; do
    [ -n "$entry" ] || continue
    case "$entry" in
      /*|..|../*|*/../*|*/..) echo "Backup contém caminho inseguro: $entry" >&2; return 1 ;;
    esac
  done <<< "$listing"
  tar -xzf "$apath" -C "$stage" || { echo "Falha ao extrair o backup." >&2; return 1; }
  [ -d "$stage/data" ] || { echo "Backup sem diretório data/." >&2; return 1; }
  return 0
}

# -----------------------------------------------------------------------------
# Modo --check
# -----------------------------------------------------------------------------
run_check_mode() {
  print_environment
  echo ""
  log "Dependências:"
  local c missing=0
  for c in curl git nginx sqlite3 openssl xz zstd tar gzip sha256sum systemctl; do
    if command -v "$c" >/dev/null 2>&1; then
      log "  [presente] $c"
    else
      log "  [AUSENTE]  $c"
      missing=$((missing + 1))
    fi
  done
  if command -v node >/dev/null 2>&1; then
    local major
    major="$(node -p 'parseInt(process.versions.node,10)' 2>/dev/null || echo 0)"
    if [ "$major" -ge 20 ]; then log "  [presente] node $(node --version) (adequado)"; else log "  [antigo]   node $(node --version) (será instalado Node 22 LTS)"; fi
  else
    log "  [AUSENTE]  node (será instalado Node 22 LTS)"
  fi
  echo ""
  log "Ollama:"
  if command -v ollama >/dev/null 2>&1; then
    log "  binário: $(command -v ollama)"
    if systemctl is-active --quiet ollama 2>/dev/null; then log "  serviço: ativo"; else log "  serviço: inativo"; fi
  else
    log "  não instalado"
  fi
  echo ""
  log "Instalação existente:"
  local existing_now=0 existing_version="" svc
  if [ -f "$APP_DIR/backend/package.json" ] || [ -f "$CONFIG_DIR/install.json" ] || [ -f "$DB_PATH" ]; then
    existing_now=1
    existing_version="$(get_meta version)"
  fi
  if [ "$existing_now" = "1" ]; then
    log "  detectada em $INSTALL_DIR (versão ${existing_version:-desconhecida})"
    for svc in tributai-backend tributai-frontend; do
      if systemctl is-active --quiet "$svc" 2>/dev/null; then log "  $svc: ativo"; else log "  $svc: inativo"; fi
    done
  else
    log "  nenhuma instalação anterior detectada"
  fi
  echo ""
  log "Backups:"
  local list
  list="$(find_valid_backups || true)"
  if [ -z "$list" ]; then
    log "  nenhum backup válido encontrado em $BACKUP_DIR"
    local raw=()
    shopt -s nullglob
    raw=("$BACKUP_DIR"/tributai-backup-*.manifest.json)
    shopt -u nullglob
    if [ "${#raw[@]}" -gt 0 ]; then
      warn "  ${#raw[@]} manifesto(s) encontrado(s), mas nenhum passou na validação (execute como root para verificar hashes)."
    fi
  else
    local m
    while IFS= read -r m; do
      [ -n "$m" ] || continue
      local bsize
      bsize="$(sed -n 's/.*"size_bytes":\([0-9][0-9]*\).*/\1/p' "$m" 2>/dev/null | head -n 1 || true)"
      log "  backup $(json_str "$m" id) | versão $(json_str "$m" system_version) | data $(json_str "$m" created_at) | ${bsize:-?} bytes"
    done <<< "$list"
  fi
  echo ""
  log "Verificação concluída (nenhuma alteração foi feita)."
}

resolve_mode() {
  EXISTING=0
  INSTALLED_VERSION=""
  if [ -f "$APP_DIR/backend/package.json" ] || [ -f "$CONFIG_DIR/install.json" ] || [ -f "$DB_PATH" ]; then
    EXISTING=1
    INSTALLED_VERSION="$(get_meta version)"
  fi

  local list latest=""
  list="$(find_valid_backups || true)"
  latest="$(printf '%s\n' "$list" | sed -n '1p')"

  case "$REQUESTED_MODE" in
    uninstall|check)
      MODE="$REQUESTED_MODE"
      ;;
    update)
      [ "$EXISTING" = "1" ] || die "Não há instalação anterior em $INSTALL_DIR para atualizar."
      MODE="update"
      ;;
    restore)
      if [ "$RESTORE_TARGET" = "latest" ] && [ -z "$latest" ]; then
        die "Nenhum backup válido encontrado em $BACKUP_DIR."
      fi
      MODE="restore"
      ;;
    install)
      if [ "$EXISTING" = "1" ]; then
        if [ "$FORCE_CLEAN" = "1" ]; then
          die "Instalação existente detectada. Use --update, --restore ou --uninstall."
        fi
        MODE="update"
        log "Instalação existente detectada (versão ${INSTALLED_VERSION:-desconhecida}); executando atualização com backup automático."
      elif [ -n "$latest" ] && [ "$FORCE_CLEAN" != "1" ]; then
        local do_restore=0
        if [ "$ASSUME_YES" = "1" ]; then
          do_restore=1
        elif [ -r /dev/tty ]; then
          local ans=""
          read -r -p "Backup válido encontrado ($(json_str "$latest" id), versão $(json_str "$latest" system_version)). Restaurar automaticamente? [S/n] " ans < /dev/tty || true
          case "$ans" in
            ""|s|S|sim|SIM|y|Y) do_restore=1 ;;
            *) do_restore=0 ;;
          esac
        else
          die "Backup válido encontrado em $BACKUP_DIR. Use --restore para restaurar, --clean para instalação limpa ou --yes para restaurar automaticamente."
        fi
        if [ "$do_restore" = "1" ]; then
          MODE="restore"
          RESTORE_TARGET="latest"
          log "Restauração automática do backup identificado."
        else
          MODE="fresh"
        fi
      else
        MODE="fresh"
      fi
      ;;
  esac
}

# -----------------------------------------------------------------------------
# Preparação do sistema
# -----------------------------------------------------------------------------
ensure_user() {
  if ! id -u tributai >/dev/null 2>&1; then
    local nologin
    nologin="$(command -v nologin || true)"
    [ -n "$nologin" ] || nologin="/usr/sbin/nologin"
    useradd --system --user-group --home-dir "$INSTALL_DIR" --shell "$nologin" --no-create-home tributai
    log "Usuário de sistema 'tributai' criado."
  fi
}

ensure_dirs() {
  umask 022
  mkdir -p "$APP_DIR/backend" "$APP_DIR/frontend" \
    "$DATA_DIR/database" "$DATA_DIR/knowledge" "$DATA_DIR/documents" "$DATA_DIR/embeddings" "$DATA_DIR/feedback" \
    "$MODELS_DIR" "$BACKUP_DIR" "$LOG_DIR" "$CONFIG_DIR" "$SCRIPTS_DIR"
  ensure_user
  chmod 755 "$INSTALL_DIR" "$MODELS_DIR"
  chmod 750 "$CONFIG_DIR" "$DATA_DIR" "$LOG_DIR"
  chmod 755 "$APP_DIR"
  chmod 750 "$DATA_DIR/database" "$DATA_DIR/knowledge" "$DATA_DIR/documents" "$DATA_DIR/embeddings" "$DATA_DIR/feedback"
  chmod 700 "$BACKUP_DIR"
  chown root:root "$INSTALL_DIR" "$APP_DIR" "$MODELS_DIR"
  chown root:tributai "$CONFIG_DIR"
  chown -R tributai:tributai "$DATA_DIR" "$LOG_DIR"
  chown tributai:tributai "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"

  LOG_FILE="$LOG_DIR/install.log"
  touch "$LOG_FILE"
  chown root:tributai "$LOG_FILE"
  chmod 640 "$LOG_FILE"
}

ensure_packages() {
  local pkgs=()
  command -v curl >/dev/null 2>&1 || pkgs+=(curl)
  command -v git >/dev/null 2>&1 || pkgs+=(git)
  command -v openssl >/dev/null 2>&1 || pkgs+=(openssl)
  command -v sqlite3 >/dev/null 2>&1 || pkgs+=(sqlite3)
  command -v xz >/dev/null 2>&1 || pkgs+=(xz-utils)
  command -v zstd >/dev/null 2>&1 || pkgs+=(zstd)
  command -v nginx >/dev/null 2>&1 || pkgs+=(nginx)
  command -v sha256sum >/dev/null 2>&1 || pkgs+=(coreutils)
  command -v tar >/dev/null 2>&1 || pkgs+=(tar)
  command -v gzip >/dev/null 2>&1 || pkgs+=(gzip)
  if ! dpkg -s ca-certificates >/dev/null 2>&1; then pkgs+=(ca-certificates); fi
  if [ "${#pkgs[@]}" -gt 0 ]; then
    command -v apt-get >/dev/null 2>&1 || die "apt-get não encontrado e faltam dependências: ${pkgs[*]}"
    log "Instalando pacotes do sistema: $(IFS=','; echo "${pkgs[*]}" | sed 's/,/, /g')"
    apt-get update -qq >> "$LOG_FILE" 2>&1 || die "Falha no apt-get update."
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${pkgs[@]}" >> "$LOG_FILE" 2>&1 || {
      tail -n 30 "$LOG_FILE" >&2 || true
      die "Falha ao instalar pacotes do sistema."
    }
  else
    log "Dependências do sistema já instaladas."
  fi
}

ensure_node() {
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    local major
    major="$(node -p 'parseInt(process.versions.node,10)' 2>/dev/null || echo 0)"
    if [ "$major" -ge 20 ]; then
      NODE_BIN="$(command -v node)"
      log "Node.js já instalado: $(node --version) ($NODE_BIN)"
      export PATH="$(dirname "$NODE_BIN"):$PATH"
      return 0
    fi
  fi

  log "Instalando Node.js 22 LTS para a arquitetura $ARCH..."
  local base="https://nodejs.org/dist/latest-v22.x"
  local shasums file sha tmp dir node_arch="$ARCH"
  if [ "$ARCH" = "amd64" ]; then node_arch="x64"; fi
  shasums="$(curl -fsSL --retry 3 --max-time 60 "$base/SHASUMS256.txt")" || die "Falha ao obter a lista de checksums do Node.js."
  file="$(printf '%s\n' "$shasums" | awk -v a="$node_arch" '$2 ~ ("node-v[0-9.]+-linux-" a "[.]tar[.]xz$") {print $2}' | head -n 1)"
  [ -n "$file" ] || die "Pacote do Node.js não encontrado para $ARCH (node_arch=$node_arch)."
  sha="$(printf '%s\n' "$shasums" | awk -v f="$file" '$2 == f {print $1}' | head -n 1)"
  [ -n "$sha" ] || die "Checksum do Node.js não encontrado."

  tmp="$(mktemp -d)"
  if ! curl -fsSL --retry 3 -o "$tmp/$file" "$base/$file"; then
    rm -rf "$tmp"
    die "Falha ao baixar o Node.js."
  fi
  if ! echo "$sha  $tmp/$file" | sha256sum -c - >/dev/null 2>&1; then
    rm -rf "$tmp"
    die "Checksum do Node.js inválido."
  fi

  mkdir -p /usr/local/lib/nodejs
  dir="/usr/local/lib/nodejs/${file%.tar.xz}"
  rm -rf "$dir"
  tar -xJf "$tmp/$file" -C /usr/local/lib/nodejs
  rm -rf "$tmp"
  local b
  for b in node npm npx corepack; do
    if [ -e "$dir/bin/$b" ]; then ln -sf "$dir/bin/$b" "/usr/local/bin/$b"; fi
  done
  hash -r
  command -v node >/dev/null 2>&1 || die "Node.js não ficou disponível após instalação."
  NODE_BIN="$(command -v node)"
  export PATH="$(dirname "$NODE_BIN"):$PATH"
  log "Node.js instalado: $(node --version) ($NODE_BIN)"
}

ensure_ollama() {
  if ! command -v ollama >/dev/null 2>&1; then
    log "Instalando Ollama (modo CPU, sem GPU)..."
    local tmp
    tmp="$(mktemp)"
    if ! curl -fsSL --retry 3 --max-time 120 https://ollama.com/install.sh -o "$tmp"; then
      rm -f "$tmp"
      die "Falha ao baixar o instalador do Ollama."
    fi
    if ! sh "$tmp" >> "$LOG_FILE" 2>&1; then
      rm -f "$tmp"
      tail -n 30 "$LOG_FILE" >&2 || true
      die "Falha ao instalar o Ollama."
    fi
    rm -f "$tmp"
    hash -r
  fi
  command -v ollama >/dev/null 2>&1 || die "Ollama não encontrado após a instalação."

  if ! id -u ollama >/dev/null 2>&1; then
    local nologin
    nologin="$(command -v nologin || true)"
    [ -n "$nologin" ] || nologin="/usr/sbin/nologin"
    useradd --system --user-group --home-dir /usr/share/ollama --shell "$nologin" ollama || true
    mkdir -p /usr/share/ollama
    chown -R ollama:ollama /usr/share/ollama 2>/dev/null || true
  fi

  if ! systemctl cat ollama.service >/dev/null 2>&1; then
    # Coexistência: Ollama pode estar instalado (binário) sem serviço systemd.
    # Cria o serviço systemd mínimo para o binário existente.
    log "Serviço systemd do Ollama ausente; criando unit para o binário existente..."
    local ollama_bin
    ollama_bin="$(command -v ollama)"
    if ! id -u ollama >/dev/null 2>&1; then
      local nologin
      nologin="$(command -v nologin || true)"
      [ -n "$nologin" ] || nologin="/usr/sbin/nologin"
      useradd --system --user-group --home-dir /usr/share/ollama --shell "$nologin" ollama || true
    mkdir -p /usr/share/ollama
    chown -R ollama:ollama /usr/share/ollama 2>/dev/null || true
    fi
    mkdir -p /usr/share/ollama "$MODELS_DIR/ollama"
    chown -R ollama:ollama /usr/share/ollama "$MODELS_DIR/ollama" 2>/dev/null || true
    mkdir -p /etc/systemd/system/ollama.service.d
    chown -R ollama:ollama "$MODELS_DIR/ollama" 2>/dev/null || true
    cat > /etc/systemd/system/ollama.service <<EOF
[Unit]
Description=Ollama Service
After=network-online.target

[Service]
ExecStart=$ollama_bin serve
User=ollama
Group=ollama
Restart=always
RestartSec=3
Environment="PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
Environment="HOME=/usr/share/ollama"

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
  fi
  systemctl cat ollama.service >/dev/null 2>&1 || die "Serviço systemd do Ollama não encontrado após instalação."

  mkdir -p /etc/systemd/system/ollama.service.d "$MODELS_DIR/ollama"
  cat > /etc/systemd/system/ollama.service.d/tributai.conf <<EOF
[Service]
Environment="OLLAMA_MODELS=$MODELS_DIR/ollama"
Environment="OLLAMA_HOST=$OLLAMA_HOST"
Environment="OLLAMA_KEEP_ALIVE=24h"
Environment="HOME=/usr/share/ollama"
EOF
  chown -R ollama:ollama "$MODELS_DIR/ollama"
  chmod 750 "$MODELS_DIR/ollama"

  # Garante o diretório home do usuário ollama (coexistência com instalações prévias).
  mkdir -p /usr/share/ollama
  chown -R ollama:ollama /usr/share/ollama 2>/dev/null || true
  systemctl daemon-reload
  systemctl enable ollama >/dev/null 2>&1 || true
  systemctl restart ollama
  if ! wait_http "$OLLAMA_URL/api/tags" 90; then
    journalctl -u ollama -n 40 --no-pager >&2 || true
    die "Ollama não respondeu em $OLLAMA_HOST."
  fi
  log "Ollama operacional em $OLLAMA_HOST (modelos em $MODELS_DIR/ollama)."
}

ensure_model() {
  [ -n "$MODEL" ] || return 0
  if ollama show "$MODEL" >/dev/null 2>&1; then
    log "Modelo já instalado: $MODEL"
    return 0
  fi
  if [ "$SKIP_MODEL" = "1" ]; then
    warn "Modelo $MODEL não instalado (--skip-model)."
    return 0
  fi
  log "Baixando modelo $MODEL no Ollama (pode demorar alguns minutos)..."
  if ! ollama pull "$MODEL" >> "$LOG_FILE" 2>&1; then
    tail -n 20 "$LOG_FILE" >&2 || true
    die "Falha ao baixar o modelo $MODEL."
  fi
  ollama show "$MODEL" >/dev/null 2>&1 || die "Modelo $MODEL não ficou disponível após o download."
  log "Modelo instalado: $MODEL"
}

ensure_embed_model() {
  [ -n "$EMBED_MODEL" ] || return 0
  [ "$EMBED_MODEL" = "$MODEL" ] && return 0
  if ollama show "$EMBED_MODEL" >/dev/null 2>&1; then
    log "Modelo de embeddings já instalado: $EMBED_MODEL"
    return 0
  fi
  if [ "$SKIP_MODEL" = "1" ]; then
    warn "Modelo de embeddings $EMBED_MODEL não instalado (--skip-model)."
    return 0
  fi
  log "Baixando modelo de embeddings $EMBED_MODEL (pode demorar alguns minutos)..."
  if ! ollama pull "$EMBED_MODEL" >> "$LOG_FILE" 2>&1; then
    tail -n 20 "$LOG_FILE" >&2 || true
    warn "Falha ao baixar o modelo de embeddings $EMBED_MODEL; busca lexical continuará ativa."
    return 0
  fi
  if ollama show "$EMBED_MODEL" >/dev/null 2>&1; then
    log "Modelo de embeddings instalado: $EMBED_MODEL"
  fi
  return 0
}

# -----------------------------------------------------------------------------
# Configuração e deploy
# -----------------------------------------------------------------------------
ensure_config() {
  local be="$CONFIG_DIR/backend.env" fe="$CONFIG_DIR/frontend.env"
  if [ ! -f "$be" ]; then
    local jwt deletion_hmac_key deletion_encryption_key ai_credentials_key
    jwt="$(openssl rand -hex 32)"
    deletion_hmac_key="$(openssl rand -hex 32)"
    deletion_encryption_key="$(openssl rand -hex 32)"
    ai_credentials_key="$(openssl rand -hex 32)"
    cat > "$be" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3001
DATABASE_URL="$DB_URL"
OLLAMA_URL=$OLLAMA_URL
OLLAMA_MODEL=$MODEL
OLLAMA_EMBED_MODEL=$EMBED_MODEL
WEB_SEARCH_ENABLED=true
JWT_SECRET=$jwt
DELETION_HMAC_KEY=$deletion_hmac_key
DELETION_ENCRYPTION_KEY=$deletion_encryption_key
AI_CREDENTIALS_KEY=$ai_credentials_key
TRIBUTAI_VERSION=$VERSION
TZ=America/Sao_Paulo
EOF
    log "Configuração do backend criada."
  else
    set_env_var "$be" TRIBUTAI_VERSION "$VERSION"
    set_env_var "$be" OLLAMA_URL "$OLLAMA_URL"
    if [ "$MODEL_EXPLICIT" = "1" ]; then set_env_var "$be" OLLAMA_MODEL "$MODEL"; fi
    if [ "$EMBED_MODEL_EXPLICIT" = "1" ]; then
      set_env_var "$be" OLLAMA_EMBED_MODEL "$EMBED_MODEL"
    elif ! grep -q '^OLLAMA_EMBED_MODEL=' "$be"; then
      set_env_var "$be" OLLAMA_EMBED_MODEL "$EMBED_MODEL"
    fi
    if ! grep -q '^WEB_SEARCH_ENABLED=' "$be"; then
      set_env_var "$be" WEB_SEARCH_ENABLED "true"
    fi
    # Garante chaves de deleção em instalações prévias (mínimo 32 caracteres).
    if ! grep -q '^DELETION_HMAC_KEY=' "$be"; then
      set_env_var "$be" DELETION_HMAC_KEY "$(openssl rand -hex 32)"
    fi
    if ! grep -q '^DELETION_ENCRYPTION_KEY=' "$be"; then
      set_env_var "$be" DELETION_ENCRYPTION_KEY "$(openssl rand -hex 32)"
    fi
    # Chave de criptografia das API Keys da central de IA (AES-256-GCM).
    if ! grep -q '^AI_CREDENTIALS_KEY=' "$be"; then
      set_env_var "$be" AI_CREDENTIALS_KEY "$(openssl rand -hex 32)"
    fi
  fi
  if [ ! -f "$fe" ]; then
    cat > "$fe" <<EOF
NODE_ENV=production
HOSTNAME=127.0.0.1
PORT=3000
BACKEND_URL=http://127.0.0.1:3001
TRIBUTAI_VERSION=$VERSION
EOF
    log "Configuração do frontend criada."
  else
    set_env_var "$fe" TRIBUTAI_VERSION "$VERSION"
  fi
  chown root:tributai "$be" "$fe"
  chmod 640 "$be" "$fe"
}

write_install_meta() {
  local mode="$1" now installed_at disabled
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  installed_at="$(get_meta installed_at)"
  [ -n "$installed_at" ] || installed_at="$now"
  disabled="$(get_meta disabled_default_site)"
  [ -n "$disabled" ] || disabled="false"
  if [ "$DISABLED_DEFAULT_SITE" = "true" ]; then disabled="true"; fi
  printf '{"version":"%s","mode":"%s","installed_at":"%s","updated_at":"%s","arch":"%s","distro":"%s","model":"%s","domain":"%s","disabled_default_site":%s}\n' \
    "$VERSION" "$mode" "$installed_at" "$now" "$ARCH" "$DISTRO_NAME" "$MODEL" "${DOMAIN:-}" "$disabled" > "$CONFIG_DIR/install.json"
  chown root:tributai "$CONFIG_DIR/install.json"
  chmod 640 "$CONFIG_DIR/install.json"
}

resolve_templates() {
  if [ -d "$SCRIPT_DIR/deploy" ] && [ -f "$SCRIPT_DIR/deploy/nginx/tributai.conf.tpl" ]; then
    TEMPLATE_DIR="$SCRIPT_DIR/deploy"
  elif [ -f "$SCRIPTS_DIR/deploy/nginx/tributai.conf.tpl" ]; then
    TEMPLATE_DIR="$SCRIPTS_DIR/deploy"
  else
    die "Templates de deploy não encontrados."
  fi
}

deploy_scripts() {
  mkdir -p "$SCRIPTS_DIR/deploy"
  local sdir ddir
  sdir="$(cd "$SCRIPT_DIR" && pwd -P)"
  ddir="$(cd "$SCRIPTS_DIR" && pwd -P)"
  if [ "$sdir" != "$ddir" ]; then
    cp -f "$SCRIPT_DIR/install.sh" "$SCRIPTS_DIR/install.sh"
    local f
    for f in backup.sh restore.sh update.sh diagnose.sh; do
      if [ -f "$SCRIPT_DIR/scripts/$f" ]; then cp -f "$SCRIPT_DIR/scripts/$f" "$SCRIPTS_DIR/$f"; fi
    done
    if [ -d "$SCRIPT_DIR/deploy" ]; then cp -a "$SCRIPT_DIR/deploy/." "$SCRIPTS_DIR/deploy/"; fi
    if [ -f "$SCRIPT_DIR/VERSION" ]; then cp -f "$SCRIPT_DIR/VERSION" "$SCRIPTS_DIR/VERSION"; fi
  fi
  if [ -d "$SCRIPTS_DIR/deploy" ]; then chmod -R u=rwX,go=rX "$SCRIPTS_DIR/deploy"; fi
  chmod 755 "$SCRIPTS_DIR/install.sh" 2>/dev/null || true
  local s
  for s in backup.sh restore.sh update.sh diagnose.sh; do
    if [ -f "$SCRIPTS_DIR/$s" ]; then chmod 755 "$SCRIPTS_DIR/$s"; fi
  done
  if [ -f "$SCRIPTS_DIR/VERSION" ]; then chmod 644 "$SCRIPTS_DIR/VERSION"; fi
  return 0
}

deploy_app() {
  local src_app="$SCRIPT_DIR" same=0
  if [ ! -f "$src_app/backend/package.json" ] || [ ! -f "$src_app/frontend/package.json" ]; then
    if [ -f "$APP_DIR/backend/package.json" ] && [ -f "$APP_DIR/frontend/package.json" ]; then
      src_app="$APP_DIR"
      log "Código-fonte não encontrado em $SCRIPT_DIR; usando os arquivos já instalados."
    else
      die "Código-fonte do projeto não encontrado em $SCRIPT_DIR."
    fi
  fi

  if [ "$(cd "$src_app" && pwd -P)" = "$(cd "$APP_DIR" && pwd -P)" ]; then
    same=1
  fi

  if [ "$same" = "1" ]; then
    rm -rf "$APP_DIR/backend/dist" "$APP_DIR/frontend/.next"
    log "Recompilando a aplicação instalada em $APP_DIR."
    return 0
  fi

  if [ -f "$APP_DIR/backend/package.json" ]; then
    rm -rf "$INSTALL_DIR/app.prev"
    cp -a "$APP_DIR" "$INSTALL_DIR/app.prev"
    log "Cópia anterior da aplicação preservada para rollback."
  fi

  local part
  for part in backend frontend; do
    rm -rf "${APP_DIR:?}/$part"
    mkdir -p "$APP_DIR/$part"
    ( cd "$src_app/$part" && tar cf - --exclude=node_modules --exclude=dist --exclude=.next --exclude='*.log' . ) | ( cd "$APP_DIR/$part" && tar xf - )
  done
  log "Aplicação copiada de $src_app para $APP_DIR."
}

build_app() {
  export DATABASE_URL="$DB_URL" PRISMA_HIDE_UPDATE_MESSAGE=1 NEXT_TELEMETRY_DISABLED=1
  export PATH="$(dirname "$NODE_BIN"):$PATH"

  log "Instalando dependências do backend (npm)..."
  if ! ( cd "$APP_DIR/backend" && if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi ) >> "$LOG_FILE" 2>&1; then
    tail -n 40 "$LOG_FILE" >&2 || true
    die "Falha ao instalar dependências do backend."
  fi
  if ! ( cd "$APP_DIR/backend" && ./node_modules/.bin/prisma generate ) >> "$LOG_FILE" 2>&1; then
    tail -n 30 "$LOG_FILE" >&2 || true
    die "Falha ao gerar o Prisma Client."
  fi
  log "Compilando backend (TypeScript)..."
  if ! ( cd "$APP_DIR/backend" && npm run build ) >> "$LOG_FILE" 2>&1; then
    tail -n 40 "$LOG_FILE" >&2 || true
    die "Falha no build do backend."
  fi
  [ -f "$APP_DIR/backend/dist/main.js" ] || die "Build do backend não gerou dist/main.js."

  log "Instalando dependências do frontend (npm)..."
  if ! ( cd "$APP_DIR/frontend" && if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi ) >> "$LOG_FILE" 2>&1; then
    tail -n 40 "$LOG_FILE" >&2 || true
    die "Falha ao instalar dependências do frontend."
  fi
  log "Compilando frontend (Next.js)..."
  if ! ( cd "$APP_DIR/frontend" && npm run build ) >> "$LOG_FILE" 2>&1; then
    tail -n 60 "$LOG_FILE" >&2 || true
    die "Falha no build do frontend."
  fi

  chown -R root:root "$APP_DIR"
  chmod -R a+rX "$APP_DIR"
  ok "Build concluído."
}

migrate_database() {
  export DATABASE_URL="$DB_URL" PRISMA_HIDE_UPDATE_MESSAGE=1
  export PATH="$(dirname "$NODE_BIN"):$PATH"
  log "Aplicando migrations no SQLite..."
  if ! ( cd "$APP_DIR/backend" && ./node_modules/.bin/prisma migrate deploy ) >> "$LOG_FILE" 2>&1; then
    tail -n 30 "$LOG_FILE" >&2 || true
    die "Falha ao aplicar migrations."
  fi
  chown tributai:tributai "$DB_DIR" "$DB_PATH" 2>/dev/null || true
  chmod 640 "$DB_PATH" 2>/dev/null || true
  log "Migrations aplicadas."
}

seed_admin() {
  local users
  users="$(sqlite3 "$DB_PATH" 'SELECT COUNT(*) FROM "User";' 2>/dev/null || echo 0)"
  if [ "$users" -gt 0 ]; then
    log "Banco já possui $users usuário(s); criação de administrador ignorada."
    return 0
  fi

  local phone pass
  phone="$(printf '%s' "$ADMIN_PHONE" | tr -dc '0-9')"
  if [ "${#phone}" -lt 10 ] || [ "${#phone}" -gt 15 ]; then
    die "Telefone do administrador inválido: '$ADMIN_PHONE' (informe de 10 a 15 dígitos)."
  fi
  pass="$(openssl rand -hex 12)"

  export DATABASE_URL="$DB_URL"
  export PATH="$(dirname "$NODE_BIN"):$PATH"
  if ! ( cd "$APP_DIR/backend" && INITIAL_ADMIN_PHONE="$phone" INITIAL_ADMIN_PASSWORD="$pass" node prisma/seed.js ) >> "$LOG_FILE" 2>&1; then
    tail -n 20 "$LOG_FILE" >&2 || true
    die "Falha ao criar o administrador inicial."
  fi

  ( umask 077; printf 'phone=%s\npassword=%s\ncreated_at=%s\n' "$phone" "$pass" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$CONFIG_DIR/initial-admin.txt" )
  chown root:root "$CONFIG_DIR/initial-admin.txt"
  chmod 600 "$CONFIG_DIR/initial-admin.txt"
  CREATED_ADMIN=1
  ADMIN_PHONE_SHOWN="$phone"
  ADMIN_PASSWORD_SHOWN="$pass"
  ok "Administrador inicial criado (SUPER_ADMIN)."
}

install_units() {
  resolve_templates
  log "Configurando serviços systemd..."
  local unit
  for unit in tributai-backend tributai-frontend; do
    sed -e "s|@@NODE_BIN@@|$NODE_BIN|g" \
        -e "s|@@APP_DIR@@|$APP_DIR|g" \
        -e "s|@@INSTALL_DIR@@|$INSTALL_DIR|g" \
        -e "s|@@CONFIG_DIR@@|$CONFIG_DIR|g" \
        "$TEMPLATE_DIR/systemd/${unit}.service.tpl" > "/etc/systemd/system/${unit}.service"
    chmod 644 "/etc/systemd/system/${unit}.service"
  done
  systemctl daemon-reload
  systemctl enable tributai-backend tributai-frontend >/dev/null 2>&1 || true
}

configure_nginx() {
  resolve_templates
  log "Configurando Nginx..."
  local avail="/etc/nginx/sites-available/tributai.conf"
  local enabled="/etc/nginx/sites-enabled/tributai.conf"

  # Coexistência com outros sistemas: só desativa o site padrão do Debian se ele for
  # realmente o padrão e não houver outros sites habilitados além do próprio TributAI.
  local other_sites
  other_sites="$(find /etc/nginx/sites-enabled -maxdepth 1 -type l ! -name 'tributai.conf' -print 2>/dev/null | wc -l)"
  if [ -L /etc/nginx/sites-enabled/default ] && [ -f /etc/nginx/sites-available/default ] && grep -qE 'root[[:space:]]+/var/www/html|index\.nginx-debian|Welcome to nginx' /etc/nginx/sites-available/default 2>/dev/null; then
    if [ "$other_sites" -eq 0 ]; then
      rm -f /etc/nginx/sites-enabled/default
      DISABLED_DEFAULT_SITE="true"
      log "Site padrão do Nginx desativado (symlink preservado em sites-available/default)."
    else
      log "Site padrão do Nginx mantido: outros sistemas estão habilitados no Nginx."
    fi
  fi

  local default_flag="" other_defaults
  other_defaults="$(grep -Rls "default_server" /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null | grep -v "tributai.conf" || true)"
  # Não assume default_server se houver outros sites habilitados (coexistência).
  if [ -z "$other_defaults" ] && [ "$other_sites" -eq 0 ]; then
    default_flag=" default_server"
  fi

  local server_name="${DOMAIN:-_}"
  local listen_directive="listen $NGINX_PORT"
  sed -e "s|@@SERVER_NAME@@|$server_name|g" \
      -e "s|@@LISTEN_DIRECTIVE@@|$listen_directive|g" \
      -e "s|@@DEFAULT_SERVER_FLAG@@|$default_flag|g" \
      "$TEMPLATE_DIR/nginx/tributai.conf.tpl" > "$avail"
  chmod 644 "$avail"
  ln -sf "$avail" "$enabled"

  if ! nginx -t >> "$LOG_FILE" 2>&1; then
    nginx -t >&2 || true
    die "Configuração do Nginx inválida."
  fi
  systemctl enable nginx >/dev/null 2>&1 || true
  if systemctl is-active --quiet nginx; then
    systemctl reload nginx
  else
    systemctl start nginx
  fi
  log "Nginx configurado."
}

load_existing_domain() {
  if [ -z "$DOMAIN" ]; then
    local meta_domain=""
    meta_domain="$(get_meta domain)"
    if [ -z "$meta_domain" ] && [ -f /etc/nginx/sites-available/tributai.conf ]; then
      meta_domain="$(awk '/server_name/{print $2; exit}' /etc/nginx/sites-available/tributai.conf 2>/dev/null | tr -d ';' || true)"
    fi
    if [ -n "$meta_domain" ] && [ "$meta_domain" != "_" ]; then
      DOMAIN="$meta_domain"
      log "Domínio recuperado da instalação existente: $DOMAIN"
    fi
  fi
}

setup_https() {
  if [ -z "$DOMAIN" ] || [ "$DOMAIN" = "_" ]; then
    return 0
  fi
  local cert="/etc/letsencrypt/live/$DOMAIN/fullchain.pem"
  if [ -z "$EMAIL" ] && [ ! -f "$cert" ]; then
    warn "Domínio informado sem --email: HTTPS não será configurado agora."
    return 0
  fi
  log "Configurando HTTPS com Certbot para $DOMAIN..."
  if ! command -v certbot >/dev/null 2>&1; then
    if ! apt-get update -qq >> "$LOG_FILE" 2>&1 || ! DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends certbot python3-certbot-nginx >> "$LOG_FILE" 2>&1; then
      warn "Falha ao instalar o Certbot; HTTPS não configurado."
      return 0
    fi
  fi
  # Certificado já emitido: reaplica no Nginx regerado sem pedir novo certificado.
  if [ -f "$cert" ] && certbot install --nginx --cert-name "$DOMAIN" --redirect --non-interactive >> "$LOG_FILE" 2>&1; then
    ok "HTTPS reaplicado para $DOMAIN (certificado existente)."
    return 0
  fi
  local certbot_args=(--nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect)
  if [ -n "$EMAIL" ]; then certbot_args+=(-m "$EMAIL"); fi
  if certbot "${certbot_args[@]}" >> "$LOG_FILE" 2>&1; then
    ok "HTTPS habilitado para $DOMAIN."
  else
    warn "Certbot não emitiu o certificado para $DOMAIN. O acesso HTTP continua ativo."
  fi
  return 0
}

stop_services() {
  systemctl stop tributai-frontend tributai-backend >/dev/null 2>&1 || true
}

start_services() {
  log "Iniciando serviços..."
  systemctl reset-failed tributai-backend tributai-frontend >/dev/null 2>&1 || true
  systemctl restart tributai-backend
  systemctl restart tributai-frontend
  wait_http "http://127.0.0.1:3001/api/health" 60 || true
  wait_http "http://127.0.0.1:3000/" 60 || true
}

# -----------------------------------------------------------------------------
# Backup, restauração e rollback
# -----------------------------------------------------------------------------
create_pre_backup() {
  local label="$1" bs="$SCRIPTS_DIR/backup.sh" output
  if [ ! -f "$bs" ]; then bs="$SCRIPT_DIR/scripts/backup.sh"; fi
  [ -f "$bs" ] || die "Script de backup não encontrado."
  log "Criando backup automático '$label' antes de prosseguir..."
  if ! output="$(bash "$bs" --label "$label" --quiet 2>> "$LOG_FILE")"; then
    die "Falha ao criar backup; operação interrompida sem alterar a instalação."
  fi
  PRE_BACKUP_ID="$(printf '%s\n' "$output" | tail -n 1 | tr -d '[:space:]')"
  [ -n "$PRE_BACKUP_ID" ] || die "Backup não retornou identificador."
  local manifest="$BACKUP_DIR/tributai-backup-$PRE_BACKUP_ID.manifest.json"
  validate_backup_manifest "$manifest" || die "Backup criado não passou na validação de integridade."
  ok "Backup criado e validado: $PRE_BACKUP_ID"
}

apply_restored_data() {
  local stage="$1" sub f
  log "Restaurando dados e configurações do backup..."
  if [ -f "$stage/database/tributai.db" ]; then
    rm -f "$DB_PATH-wal" "$DB_PATH-shm" "$DB_PATH-journal"
    install -o tributai -g tributai -m 640 "$stage/database/tributai.db" "$DB_PATH"
  fi
  for sub in knowledge documents embeddings feedback; do
    rm -rf "${DATA_DIR:?}/$sub"
    mkdir -p "$DATA_DIR/$sub"
    if [ -d "$stage/data/$sub" ]; then cp -a "$stage/data/$sub/." "$DATA_DIR/$sub/"; fi
    chown -R tributai:tributai "$DATA_DIR/$sub"
    chmod -R u+rwX,g+rX,o-rwx "$DATA_DIR/$sub" 2>/dev/null || true
  done
  for f in backend.env frontend.env install.json; do
    if [ -f "$stage/config/$f" ]; then
      install -o root -g tributai -m 640 "$stage/config/$f" "$CONFIG_DIR/$f"
    fi
  done
  local restored_domain
  restored_domain="$(get_meta domain)"
  if [ -z "$DOMAIN" ] && [ -n "$restored_domain" ] && [ "$restored_domain" != "_" ]; then
    DOMAIN="$restored_domain"
    log "Domínio recuperado da configuração restaurada: $DOMAIN"
  fi
  log "Dados restaurados."
}

attempt_rollback() {
  local manifest="$BACKUP_DIR/tributai-backup-$PRE_BACKUP_ID.manifest.json" stage
  validate_backup_manifest "$manifest" || return 1
  stop_services
  stage="$(mktemp -d)"
  if ! extract_backup "$manifest" "$stage"; then
    rm -rf "$stage"
    return 1
  fi
  apply_restored_data "$stage"
  rm -rf "$stage"
  if [ -d "$INSTALL_DIR/app.prev" ]; then
    rm -rf "$APP_DIR"
    mv "$INSTALL_DIR/app.prev" "$APP_DIR"
  fi
  migrate_database || return 1
  systemctl restart tributai-backend tributai-frontend || true
  wait_http "http://127.0.0.1:3001/api/health" 45 || return 1
  wait_http "http://127.0.0.1:3000/" 45 || return 1
  ok "Rollback concluído para o estado anterior."
  return 0
}

# -----------------------------------------------------------------------------
# Testes de funcionamento
# -----------------------------------------------------------------------------
record() {
  local status="$1" name="$2" detail="${3:-}"
  TEST_RESULTS+=("$status|$name|$detail")
}

run_check() {
  local name="$1" out
  shift
  if out="$("$@" 2>&1)"; then
    record PASS "$name"
  else
    record FAIL "$name" "$(printf '%s' "$out" | tail -n 3 | tr '\n' ' ')"
  fi
}

t_service() {
  if systemctl is-active --quiet "$1"; then return 0; fi
  echo "serviço $1 inativo"
  return 1
}

t_backend() {
  local body
  body="$(curl -fsS --max-time 5 http://127.0.0.1:3001/api/health)" || return 1
  case "$body" in *'"status":"ok"'*) ;; *) echo "$body"; return 1 ;; esac
  case "$body" in *'"database":"ok"'*) ;; *) echo "$body"; return 1 ;; esac
  return 0
}

t_frontend() {
  local body
  body="$(curl -fsS --max-time 5 http://127.0.0.1:3000/)" || return 1
  case "$body" in *Tribut*) return 0 ;; *) echo "conteúdo inesperado"; return 1 ;; esac
}

configure_nginx_test_target() {
  NGINX_TEST_URL="$NGINX_URL"
  NGINX_TEST_CURL=()
  if [ -z "$DOMAIN" ] || [ "$DOMAIN" = "_" ]; then return 0; fi
  if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ] && \
     curl -fsS --max-time 5 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health" >/dev/null 2>&1; then
    NGINX_TEST_URL="https://$DOMAIN"
    NGINX_TEST_CURL=(--resolve "$DOMAIN:443:127.0.0.1")
    log "HTTPS ativo para $DOMAIN: testes do Nginx usando https://$DOMAIN (via 127.0.0.1)."
  fi
}

t_nginx_api() {
  local body
  body="$(curl -fsS --max-time 5 "${NGINX_TEST_CURL[@]}" "$NGINX_TEST_URL/api/health")" || return 1
  case "$body" in *'"status":"ok"'*) return 0 ;; *) echo "$body"; return 1 ;; esac
}

t_nginx_frontend() {
  local body
  body="$(curl -fsS --max-time 5 "${NGINX_TEST_CURL[@]}" "$NGINX_TEST_URL/")" || return 1
  case "$body" in *Tribut*) return 0 ;; *) echo "conteúdo inesperado"; return 1 ;; esac
}

t_login_page() {
  local body
  body="$(curl -fsS --max-time 5 "${NGINX_TEST_CURL[@]}" "$NGINX_TEST_URL/login")" || return 1
  case "$body" in *Tribut*) return 0 ;; *) echo "página de login inesperada"; return 1 ;; esac
}

t_auth_guard() {
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${NGINX_TEST_CURL[@]}" "$NGINX_TEST_URL/api/auth/me")"
  if [ "$code" = "401" ]; then return 0; fi
  echo "esperado 401, recebido $code"
  return 1
}

t_admin_guard() {
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${NGINX_TEST_CURL[@]}" "$NGINX_TEST_URL/api/admin/users")"
  if [ "$code" = "401" ]; then return 0; fi
  echo "esperado 401, recebido $code"
  return 1
}

t_db_integrity() {
  local result
  result="$(sqlite3 "$DB_PATH" 'PRAGMA integrity_check;' 2>/dev/null | sed -n '1p')"
  if [ "$result" = "ok" ]; then return 0; fi
  echo "integrity_check=$result"
  return 1
}

t_db_users() {
  local n
  n="$(sqlite3 "$DB_PATH" 'SELECT COUNT(*) FROM "User";' 2>/dev/null || echo 0)"
  if [ "$n" -ge 1 ]; then
    echo "usuarios=$n"
    return 0
  fi
  echo "nenhum usuário cadastrado"
  return 1
}

t_db_migrations() {
  local n
  n="$(sqlite3 "$DB_PATH" 'SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL;' 2>/dev/null || echo 0)"
  if [ "$n" -ge 1 ]; then return 0; fi
  echo "migrations aplicadas=$n"
  return 1
}

t_ollama() {
  local body
  body="$(curl -fsS --max-time 5 "$OLLAMA_URL/api/tags")" || return 1
  case "$body" in *'"models"'*) return 0 ;; *) return 1 ;; esac
}

t_model_present() {
  ollama show "$MODEL" >/dev/null 2>&1 || { echo "modelo $MODEL ausente"; return 1; }
  return 0
}

t_model_inference() {
  local body
  body="$(curl -fsS --max-time 180 "$OLLAMA_URL/api/generate" \
    -H 'Content-Type: application/json' \
    -d "{\"model\":\"$MODEL\",\"prompt\":\"Responda apenas: OK\",\"stream\":false,\"options\":{\"num_predict\":8}}")" || return 1
  case "$body" in *'"response"'*) return 0 ;; *) echo "$body"; return 1 ;; esac
}

run_tests() {
  TEST_RESULTS=()
  log "Executando testes de funcionamento..."
  configure_nginx_test_target
  run_check "Serviço tributai-backend ativo" t_service tributai-backend
  run_check "Serviço tributai-frontend ativo" t_service tributai-frontend
  run_check "Serviço nginx ativo" t_service nginx
  run_check "Serviço ollama ativo" t_service ollama
  run_check "API /api/health (backend) operacional" t_backend
  run_check "Frontend responde em 127.0.0.1:3000" t_frontend
  run_check "Nginx encaminha /api/health" t_nginx_api
  run_check "Nginx encaminha o frontend" t_nginx_frontend
  run_check "Página de login disponível" t_login_page
  run_check "API protegida exige autenticação (/api/auth/me)" t_auth_guard
  run_check "Gestão de usuários protegida (/api/admin/users)" t_admin_guard
  run_check "Banco SQLite íntegro" t_db_integrity
  run_check "Banco possui usuário administrador" t_db_users
  run_check "Migrations aplicadas no banco" t_db_migrations
  run_check "API do Ollama acessível" t_ollama
  if ollama show "$MODEL" >/dev/null 2>&1; then
    run_check "Modelo $MODEL instalado" t_model_present
    run_check "Inferência de teste com o modelo $MODEL" t_model_inference
  elif [ "$SKIP_MODEL" = "1" ]; then
    record SKIP "Modelo $MODEL" "download ignorado por --skip-model"
  else
    record FAIL "Modelo $MODEL instalado" "modelo ausente"
  fi

  local line status name detail failures=0
  printf '\nResultado dos testes:\n'
  for line in "${TEST_RESULTS[@]}"; do
    IFS='|' read -r status name detail <<< "$line"
    if [ "$status" = "FAIL" ]; then
      printf '  [%s] %s - %s\n' "$status" "$name" "$detail"
      failures=$((failures + 1))
    elif [ -n "$detail" ]; then
      printf '  [%s] %s (%s)\n' "$status" "$name" "$detail"
    else
      printf '  [%s] %s\n' "$status" "$name"
    fi
  done
  echo ""
  if [ "$failures" -gt 0 ]; then
    return 1
  fi
  ok "Todos os testes de funcionamento passaram."
  return 0
}

show_failure_logs() {
  echo "---- journalctl tributai-backend (últimas 25 linhas) ----" >&2
  journalctl -u tributai-backend -n 25 --no-pager >&2 || true
  echo "---- journalctl tributai-frontend (últimas 25 linhas) ----" >&2
  journalctl -u tributai-frontend -n 25 --no-pager >&2 || true
  echo "---- final de $LOG_FILE ----" >&2
  tail -n 30 "$LOG_FILE" >&2 || true
}

# -----------------------------------------------------------------------------
# Resumo final
# -----------------------------------------------------------------------------
print_summary() {
  local flow_mode="$1" ip scheme url
  ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  [ -n "$ip" ] || ip="127.0.0.1"
  scheme="http"
  if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "_" ] && [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
    scheme="https"
  fi
  if [ -n "$DOMAIN" ] && [ "$DOMAIN" != "_" ]; then
    url="$scheme://$DOMAIN"
  else
    url="http://$ip"
  fi

  echo ""
  echo "=================================================================="
  echo " TributAI $VERSION - instalação concluída ($flow_mode)"
  echo "=================================================================="
  echo " Endereço de acesso:   $url"
  echo " Endereço local:       http://127.0.0.1"
  echo " Modelo ativo:         $MODEL"
  echo " Diretório:            $INSTALL_DIR"
  echo " Banco de dados:       $DB_PATH"
  echo " Backups:              $BACKUP_DIR"
  if [ -n "$PRE_BACKUP_ID" ]; then
    echo " Backup pré-operação:  $PRE_BACKUP_ID"
  fi
  if [ "$CREATED_ADMIN" = "1" ]; then
    echo "------------------------------------------------------------------"
    echo " Credenciais iniciais do administrador (SUPER_ADMIN):"
    echo "   Telefone: $ADMIN_PHONE_SHOWN"
    echo "   Senha temporária: $ADMIN_PASSWORD_SHOWN"
    echo "   A troca de senha será exigida no primeiro acesso."
    echo "   Cópia em $CONFIG_DIR/initial-admin.txt (root, 600)."
    echo "   Anote e remova esse arquivo após guardar a senha."
  else
    echo "------------------------------------------------------------------"
    echo " Usuários e dados existentes foram preservados."
  fi
  echo "------------------------------------------------------------------"
  echo " Diagnóstico:    sudo $SCRIPTS_DIR/diagnose.sh"
  echo " Backup manual:  sudo $SCRIPTS_DIR/backup.sh"
  echo " Restauração:    sudo $SCRIPTS_DIR/restore.sh [ID]"
  echo " Atualização:    sudo ./install.sh --update"
  echo "=================================================================="
}

# -----------------------------------------------------------------------------
# Fluxo principal de instalação / atualização / restauração
# -----------------------------------------------------------------------------
do_install_flow() {
  local flow_mode="$1" restore_manifest="" restore_stage="" rm

  # Coexistência: se a porta 80 já estiver em uso por outros sistemas e o usuário
  # não escolheu uma porta explicitamente, usa 8080 para não conflitar.
  # Coexistência Ollama: se a porta padrão estiver em uso por outro processo, usa 11435.
  if [ -z "${TRIBUTAI_OLLAMA_PORT:-}" ] && [ "$OLLAMA_PORT" = "11434" ]; then
    if ss -ltn 2>/dev/null | grep -qE ':11434[[:space:]]' && ! pgrep -x ollama >/dev/null 2>&1; then
      OLLAMA_PORT="11435"
      export OLLAMA_HOST="127.0.0.1:$OLLAMA_PORT"
      OLLAMA_URL="http://$OLLAMA_HOST"
      log "Porta 11434 em uso por outro processo; Ollama usará a porta 11435."
    fi
  fi

  if [ "$NGINX_PORT_EXPLICIT" = "0" ] && [ "$NGINX_PORT" = "80" ]; then
    # Coexistência no mesmo Nginx: outros sites na porta 80 não são conflito, pois
    # cada um usa o seu server_name. Só troca de porta se a 80 estiver ocupada por
    # um processo que não seja o próprio Nginx.
    local port80_owner port80_is_nginx=0
    port80_owner="$(ss -ltnp 2>/dev/null | grep -E ':80[[:space:]]' || true)"
    if printf '%s' "$port80_owner" | grep -qi 'nginx'; then port80_is_nginx=1; fi
    if [ -n "$port80_owner" ] && [ "$port80_is_nginx" = "0" ] && ! pgrep -x nginx >/dev/null 2>&1; then
      local others
      others="$(find /etc/nginx/sites-enabled -maxdepth 1 -type l ! -name 'tributai.conf' 2>/dev/null | wc -l)"
      if [ "$others" -gt 0 ]; then
        NGINX_PORT="8080"
        log "Porta 80 em uso por outro sistema; TributAI usará a porta 8080."
      fi
    fi
  fi
  local active_model

  validate_environment

  if [ "$flow_mode" = "update" ]; then
    load_existing_domain
  fi

  # Restauração: valida hash, leitura e caminhos do backup ANTES de alterar o sistema.
  if [ "$flow_mode" = "restore" ]; then
    restore_manifest="$(resolve_backup_manifest "$RESTORE_TARGET" || true)"
    [ -n "$restore_manifest" ] || die "Nenhum backup válido encontrado para restauração (alvo: $RESTORE_TARGET)."
    restore_stage="$(mktemp -d)"
    extract_backup "$restore_manifest" "$restore_stage" || { rm -rf "$restore_stage"; die "Backup inválido; nenhuma alteração foi feita."; }
  fi

  ensure_dirs
  ensure_packages
  ensure_node
  resolve_templates
  deploy_scripts

  if [ "$flow_mode" = "restore" ]; then
    log "Backup selecionado: $(json_str "$restore_manifest" id) (versão $(json_str "$restore_manifest" system_version))"
  fi

  # Backup de segurança obrigatório antes de atualizar ou restaurar instalação existente.
  if [ "$flow_mode" = "update" ] || [ "$flow_mode" = "restore" ]; then
    if [ -f "$APP_DIR/backend/package.json" ] || [ -f "$DB_PATH" ] || [ -f "$CONFIG_DIR/install.json" ]; then
      create_pre_backup "pre-$flow_mode"
      if [ "$flow_mode" = "update" ] || [ -f "$APP_DIR/backend/package.json" ]; then
        CAN_ROLLBACK=1
        ROLLBACK_ACTIVE=1
      fi
    fi
  fi

  if [ "$flow_mode" = "restore" ]; then
    stop_services
    apply_restored_data "$restore_stage"
    rm -rf "$restore_stage"
  elif [ "$flow_mode" = "update" ]; then
    stop_services
  fi

  local active_embed_model=""
  if [ -f "$CONFIG_DIR/backend.env" ]; then
    if [ "$MODEL_EXPLICIT" = "0" ]; then
      active_model="$(get_env "$CONFIG_DIR/backend.env" OLLAMA_MODEL)"
      if [ -n "$active_model" ]; then MODEL="$active_model"; fi
    fi
    if [ "$EMBED_MODEL_EXPLICIT" = "0" ]; then
      active_embed_model="$(get_env "$CONFIG_DIR/backend.env" OLLAMA_EMBED_MODEL)"
      if [ -n "$active_embed_model" ]; then EMBED_MODEL="$active_embed_model"; fi
    fi
  fi

  ensure_config
  resolve_templates
  ensure_ollama
  ensure_model
  ensure_embed_model
  deploy_app
  build_app
  migrate_database
  seed_admin
  install_units
  configure_nginx
  setup_https
  write_install_meta "$flow_mode"
  start_services

  if ! run_tests; then
    show_failure_logs
    if [ "$CAN_ROLLBACK" = "1" ] && [ -n "$PRE_BACKUP_ID" ]; then
      ROLLBACK_ACTIVE=0
      warn "Testes falharam; iniciando rollback..."
      if attempt_rollback; then
        warn "Rollback concluído. Estado anterior restaurado (backup $PRE_BACKUP_ID)."
      else
        warn "Rollback automático falhou. Use: sudo ./install.sh --restore $PRE_BACKUP_ID"
      fi
    fi
    die "Testes de funcionamento falharam."
  fi

  ROLLBACK_ACTIVE=0
  CAN_ROLLBACK=0
  rm -rf "$INSTALL_DIR/app.prev"
  print_summary "$flow_mode"
}

# -----------------------------------------------------------------------------
# Desinstalação
# -----------------------------------------------------------------------------
do_uninstall() {
  local existed=0
  if [ -d "$INSTALL_DIR" ] || systemctl cat tributai-backend.service >/dev/null 2>&1; then
    existed=1
  fi
  if [ "$existed" = "0" ]; then
    log "Nenhuma instalação do TributAI encontrada."
    return 0
  fi

  if [ "$ASSUME_YES" != "1" ]; then
    if [ -r /dev/tty ]; then
      local ans=""
      read -r -p "Confirma a desinstalação do TributAI? [s/N] " ans < /dev/tty || true
      case "$ans" in
        s|S|sim|SIM|y|Y) ;;
        *) log "Desinstalação cancelada."; exit 0 ;;
      esac
    else
      die "Use --yes para confirmar a desinstalação não interativa."
    fi
  fi

  log "Removendo serviços..."
  systemctl disable --now tributai-frontend tributai-backend >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/tributai-backend.service /etc/systemd/system/tributai-frontend.service
  systemctl daemon-reload >/dev/null 2>&1 || true

  local disabled_default
  disabled_default="$(get_meta disabled_default_site)"
  rm -f /etc/nginx/sites-enabled/tributai.conf /etc/nginx/sites-available/tributai.conf
  if [ "$disabled_default" = "true" ] && [ -f /etc/nginx/sites-available/default ]; then
    ln -sf /etc/nginx/sites-available/default /etc/nginx/sites-enabled/default
  fi
  if command -v nginx >/dev/null 2>&1 && nginx -t >/dev/null 2>&1; then
    if systemctl is-active --quiet nginx; then systemctl reload nginx; fi
  fi

  if [ "$PURGE" = "1" ]; then
    log "Removendo TODOS os dados, backups e modelos em $INSTALL_DIR..."
    rm -rf "${INSTALL_DIR:?}"
    if id -u tributai >/dev/null 2>&1; then userdel tributai >/dev/null 2>&1 || true; fi
    ok "Desinstalação completa concluída. Ollama e pacotes do sistema foram mantidos."
  else
    log "Removendo aplicação, dados, modelos e configurações; backups serão preservados."
    rm -rf "$APP_DIR" "$INSTALL_DIR/app.prev" "$CONFIG_DIR" "$DATA_DIR" "$LOG_DIR" "$SCRIPTS_DIR" "$MODELS_DIR"
    mkdir -p "$INSTALL_DIR"
    chmod 755 "$INSTALL_DIR"
    ok "Desinstalação concluída. Backups preservados em $BACKUP_DIR."
  fi
}

# -----------------------------------------------------------------------------
# Execução
# -----------------------------------------------------------------------------
parse_args "$@"
run_preflight

if [ "$REQUESTED_MODE" = "check" ]; then
  run_check_mode
  exit 0
fi

validate_environment
resolve_mode

case "$MODE" in
  uninstall)
    do_uninstall
    ;;
  fresh|update|restore)
    do_install_flow "$MODE"
    ;;
  *)
    die "Modo de execução inválido: $MODE"
    ;;
esac
