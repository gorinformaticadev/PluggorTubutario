#!/usr/bin/env bash
# TributAI - diagnóstico do sistema (somente leitura).
set -Eeuo pipefail

INSTALL_DIR="/opt/tributai"
DB_PATH="$INSTALL_DIR/data/database/tributai.db"
CONFIG_DIR="$INSTALL_DIR/config"
FAILURES=0

section() { printf '\n== %s ==\n' "$1"; }
ok() { printf '[OK]   %s\n' "$1"; }
warn() { printf '[AVISO] %s\n' "$1"; }
fail() { printf '[FALHA] %s\n' "$1"; FAILURES=$((FAILURES + 1)); }

section "Sistema"
printf 'Data: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf 'Host: %s\n' "$(hostname 2>/dev/null || echo desconhecido)"
printf 'Arquitetura: %s\n' "$(uname -m)"
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  printf 'Distribuicao: %s\n' "${PRETTY_NAME:-desconhecida}"
fi
printf 'Memoria total: %s MB\n' "$(awk '/MemTotal/{printf "%d", $2/1024}' /proc/meminfo)"
printf 'Memoria disponivel: %s MB\n' "$(awk '/MemAvailable/{printf "%d", $2/1024}' /proc/meminfo)"
printf 'Uso de disco em /opt: %s\n' "$(df -h "$INSTALL_DIR" 2>/dev/null | awk 'NR==2{print $4" livres de "$2}')"

section "Serviços"
for svc in ollama nginx tributai-backend tributai-frontend; do
  if systemctl is-active --quiet "$svc"; then
    ok "$svc ativo"
  else
    fail "$svc inativo"
  fi
done

section "API e frontend"
if curl -fsS --max-time 5 http://127.0.0.1:3001/api/health 2>/dev/null | grep -q '"status":"ok"'; then
  ok "Backend responde em 127.0.0.1:3001"
else
  fail "Backend não respondeu corretamente em 127.0.0.1:3001"
fi
if curl -fsS --max-time 5 http://127.0.0.1:3000/ 2>/dev/null | grep -q "Tribut"; then
  ok "Frontend responde em 127.0.0.1:3000"
else
  fail "Frontend não respondeu corretamente em 127.0.0.1:3000"
fi
NGINX_URL="http://127.0.0.1"
NGINX_CURL_ARGS=()
if grep -qE 'listen (127\.0\.0\.1:)?8080' /etc/nginx/sites-available/tributai.conf 2>/dev/null; then NGINX_URL="http://127.0.0.1:8080"; fi
DOMAIN_CFG="$(sed -n 's/.*"domain":"\([^"]*\)".*/\1/p' "$CONFIG_DIR/install.json" 2>/dev/null | head -1)"
if [ -n "$DOMAIN_CFG" ] && [ -f "/etc/letsencrypt/live/$DOMAIN_CFG/fullchain.pem" ] && \
   curl -fsS --max-time 5 --resolve "$DOMAIN_CFG:443:127.0.0.1" "https://$DOMAIN_CFG/api/health" >/dev/null 2>&1; then
  NGINX_URL="https://$DOMAIN_CFG"
  NGINX_CURL_ARGS=(--resolve "$DOMAIN_CFG:443:127.0.0.1")
fi
if curl -fsS --max-time 5 "${NGINX_CURL_ARGS[@]}" "$NGINX_URL/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
  ok "Nginx encaminha /api para o backend ($NGINX_URL)"
else
  fail "Nginx não encaminhou /api corretamente ($NGINX_URL)"
fi

section "Banco de dados"
if [ -f "$DB_PATH" ]; then
  INTEGRITY="$(sqlite3 "$DB_PATH" 'PRAGMA integrity_check;' 2>/dev/null | head -1 || true)"
  if [ "$INTEGRITY" = "ok" ]; then
    ok "SQLite íntegro"
  else
    fail "SQLite com problema de integridade: ${INTEGRITY:-sem resposta}"
  fi
  USERS="$(sqlite3 "$DB_PATH" 'SELECT COUNT(*) FROM "User";' 2>/dev/null || echo '?')"
  printf 'Usuarios cadastrados: %s\n' "$USERS"
else
  fail "Banco não encontrado em $DB_PATH"
fi

section "Ollama"
OLLAMA_URL="$(sed -n 's/^OLLAMA_URL=//p' "$CONFIG_DIR/backend.env" 2>/dev/null | head -1)"
OLLAMA_URL="${OLLAMA_URL:-http://127.0.0.1:11434}"
export OLLAMA_HOST="${OLLAMA_URL#http://}"
if curl -fsS --max-time 5 "$OLLAMA_URL/api/tags" >/dev/null 2>&1; then
  ok "API do Ollama acessível em $OLLAMA_URL"
else
  fail "API do Ollama inacessível"
fi
if [ -f "$CONFIG_DIR/backend.env" ]; then
  MODEL="$(sed -n 's/^OLLAMA_MODEL=//p' "$CONFIG_DIR/backend.env" | head -1)"
  printf 'Modelo ativo: %s\n' "${MODEL:-nao definido}"
  if [ -n "$MODEL" ] && ollama show "$MODEL" >/dev/null 2>&1; then
    ok "Modelo instalado"
  else
    warn "Modelo ativo não está instalado"
  fi
fi

section "Instalação"
if [ -f "$CONFIG_DIR/install.json" ]; then
  ok "Metadados presentes: $(cat "$CONFIG_DIR/install.json")"
else
  warn "install.json ausente"
fi

section "Backups"
shopt -s nullglob
MANIFESTS=("$INSTALL_DIR"/backups/tributai-backup-*.manifest.json)
if [ "${#MANIFESTS[@]}" -eq 0 ]; then
  warn "Nenhum backup encontrado"
else
  for m in $(ls -1t "${MANIFESTS[@]}"); do
    id="$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' "$m" | head -1)"
    arch="$(sed -n 's/.*"archive":"\([^"]*\)".*/\1/p' "$m" | head -1)"
    sha="$(sed -n 's/.*"sha256":"\([^"]*\)".*/\1/p' "$m" | head -1)"
    if [ -f "$INSTALL_DIR/backups/$arch" ] && echo "$sha  $INSTALL_DIR/backups/$arch" | sha256sum -c - >/dev/null 2>&1; then
      ok "Backup $id válido"
    else
      fail "Backup $id inválido ou incompleto"
    fi
  done
fi
shopt -u nullglob

section "Resultado"
if [ "$FAILURES" -eq 0 ]; then
  echo "Diagnóstico concluído sem falhas."
  exit 0
fi
echo "Diagnóstico concluído com $FAILURES falha(s)."
exit 1
