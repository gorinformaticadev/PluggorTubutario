#!/usr/bin/env bash
# TributAI - geração de backup com integridade verificada.
# Uso: backup.sh [--label NOME] [--quiet]
# Gera em /opt/tributai/backups:
#   tributai-backup-<ID>.tar.gz
#   tributai-backup-<ID>.manifest.json
set -Eeuo pipefail
IFS=$'\n\t'

INSTALL_DIR="/opt/tributai"
BACKUP_DIR="$INSTALL_DIR/backups"
BACKUP_KEEP="${TRIBUTAI_BACKUP_KEEP:-10}"
LABEL="manual"
QUIET=0

log() { if [ "$QUIET" = "1" ]; then echo "$*" >&2; else echo "$*"; fi; }
die() { echo "ERRO: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --label) LABEL="${2:-manual}"; shift 2 ;;
    --quiet) QUIET=1; shift ;;
    --help|-h) echo "Uso: backup.sh [--label NOME] [--quiet]"; exit 0 ;;
    *) die "Opção desconhecida: $1" ;;
  esac
done

# Aceita root (backup manual/instalador) ou o usuario do servico tributai (painel).
if [ "$(id -u)" -ne 0 ] && [ "$(id -un)" != "tributai" ]; then
  die "Execute o backup como root ou como usuario tributai."
fi
command -v tar >/dev/null || die "tar não encontrado."
command -v sha256sum >/dev/null || die "sha256sum não encontrado."

LABEL="$(printf '%s' "$LABEL" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9-]/-/g; s/--*/-/g; s/^-//; s/-$//')"
[ -n "$LABEL" ] || LABEL="manual"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

DB_PATH="$INSTALL_DIR/data/database/tributai.db"
CONFIG_DIR="$INSTALL_DIR/config"
DATA_DIR="$INSTALL_DIR/data"

STAGE="$(mktemp -d)"
TMP_ARCHIVE=""
cleanup() {
  local code=$?
  rm -rf "$STAGE" 2>/dev/null || true
  if [ -n "$TMP_ARCHIVE" ]; then rm -f "$TMP_ARCHIVE" 2>/dev/null || true; fi
  exit "$code"
}
trap cleanup EXIT

mkdir -p "$STAGE/database" "$STAGE/data" "$STAGE/config"

# Banco: usa a API de backup do SQLite para obter copia consistente.
if [ -f "$DB_PATH" ]; then
  if command -v sqlite3 >/dev/null; then
    sqlite3 "$DB_PATH" ".backup '$STAGE/database/tributai.db'"
  else
    cp -a "$DB_PATH" "$STAGE/database/tributai.db"
  fi
else
  log "AVISO: banco de dados não encontrado em $DB_PATH; backup seguirá sem banco."
fi

# Dados (documentacao, conhecimento, embeddings, feedback).
for sub in knowledge documents embeddings feedback; do
  mkdir -p "$STAGE/data/$sub"
  if [ -d "$DATA_DIR/$sub" ]; then
    cp -a "$DATA_DIR/$sub/." "$STAGE/data/$sub/"
  fi
done

# Configuracoes e segredos (o arquivo temporario de senha inicial nunca entra no backup).
for f in backend.env frontend.env install.json; do
  if [ -f "$CONFIG_DIR/$f" ]; then
    cp -a "$CONFIG_DIR/$f" "$STAGE/config/$f"
  fi
done
if [ -f /etc/nginx/sites-available/tributai.conf ]; then
  cp -a /etc/nginx/sites-available/tributai.conf "$STAGE/config/nginx-tributai.conf"
fi
chmod -R go-rwx "$STAGE/config" "$STAGE/database" 2>/dev/null || true

ID="$(date -u +%Y%m%d-%H%M%S)-${LABEL}"
ARCHIVE_NAME="tributai-backup-${ID}.tar.gz"
MANIFEST_NAME="tributai-backup-${ID}.manifest.json"
ARCHIVE="$BACKUP_DIR/$ARCHIVE_NAME"
MANIFEST="$BACKUP_DIR/$MANIFEST_NAME"

SYSTEM_VERSION="0.0.0"
if [ -f "$CONFIG_DIR/install.json" ]; then
  v="$(sed -n 's/.*"version":"\([^"]*\)".*/\1/p' "$CONFIG_DIR/install.json" | head -1)"
  [ -n "$v" ] && SYSTEM_VERSION="$v"
elif [ -f "$INSTALL_DIR/scripts/VERSION" ]; then
  SYSTEM_VERSION="$(tr -d '[:space:]' < "$INSTALL_DIR/scripts/VERSION")"
fi

CONTENTS="$(cd "$STAGE" && find . -type f ! -name manifest.json | sed 's|^\./||' | sort | tr '\n' ',' | sed 's/,$//')"

TMP_ARCHIVE="$(mktemp "$BACKUP_DIR/.tributai-backup-XXXXXX.tar.gz")"
tar -czf "$TMP_ARCHIVE" -C "$STAGE" .
SIZE_BYTES="$(stat -c '%s' "$TMP_ARCHIVE")"
SHA256="$(sha256sum "$TMP_ARCHIVE" | awk '{print $1}')"
CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
HOST_NAME="$(hostname 2>/dev/null || echo unknown)"
ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in x86_64|amd64) ARCH="amd64" ;; aarch64|arm64) ARCH="arm64" ;; *) ARCH="$ARCH_RAW" ;; esac

mv -f "$TMP_ARCHIVE" "$ARCHIVE"
TMP_ARCHIVE=""
chmod 600 "$ARCHIVE"

# Manifesto em uma unica linha JSON (facil de validar sem dependencias externas).
printf '{"format":1,"id":"%s","label":"%s","created_at":"%s","system_version":"%s","hostname":"%s","arch":"%s","archive":"%s","size_bytes":%s,"sha256":"%s","contents":"%s","models_included":false,"secrets_included":true,"secrets_note":"backend.env e frontend.env contem segredos; proteja este backup e redefina chaves na nova VPS se necessario."}\n' \
  "$ID" "$LABEL" "$CREATED_AT" "$SYSTEM_VERSION" "$HOST_NAME" "$ARCH" "$ARCHIVE_NAME" "$SIZE_BYTES" "$SHA256" "$CONTENTS" > "$MANIFEST"
chmod 600 "$MANIFEST"

# Validacao pos-geracao: hash e leitura completa do arquivo.
echo "$SHA256  $ARCHIVE" | sha256sum -c - >/dev/null 2>&1 || die "Falha na validacao de integridade do backup."
tar -tzf "$ARCHIVE" >/dev/null 2>&1 || die "Falha ao ler o arquivo de backup gerado."
[ -f "$BACKUP_DIR/$ARCHIVE_NAME" ] || die "Arquivo de backup não encontrado após criação."

# Retencao: mantem os backups mais recentes.
mapfile -t ALL_MANIFESTS < <(ls -1t "$BACKUP_DIR"/tributai-backup-*.manifest.json 2>/dev/null || true)
COUNT="${#ALL_MANIFESTS[@]}"
if [ "$COUNT" -gt "$BACKUP_KEEP" ]; then
  for old in "${ALL_MANIFESTS[@]:$BACKUP_KEEP}"; do
    old_archive="$(sed -n 's/.*"archive":"\([^"]*\)".*/\1/p' "$old" | head -1)"
    rm -f "$old"
    if [ -n "$old_archive" ]; then rm -f "$BACKUP_DIR/$old_archive"; fi
  done
fi

log "Backup criado: $ID (${SIZE_BYTES} bytes, sha256 ${SHA256:0:16}...)"
if [ "$QUIET" = "1" ]; then
  echo "$ID"
fi
