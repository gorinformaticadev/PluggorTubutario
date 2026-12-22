#!/usr/bin/env bash
# TributAI - desenvolvimento local (backend NestJS + frontend Next.js + Ollama local)
# Uso: bash scripts/dev.sh
# Dados locais (banco, logs e segredos de desenvolvimento) ficam em .dev/ (ignorado pelo git).
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEV_DIR="$ROOT_DIR/.dev"
LOG_DIR="$DEV_DIR/logs"
ENV_FILE="$DEV_DIR/backend.env"
OLLAMA_URL="${OLLAMA_URL:-http://127.0.0.1:11434}"
OLLAMA_MODEL="${OLLAMA_MODEL:-qwen2.5:1.5b}"
DEV_ADMIN_PHONE="${DEV_ADMIN_PHONE:-5500000000000}"
DEV_ADMIN_PASSWORD="${DEV_ADMIN_PASSWORD:-DevLocal123!}"
BACKEND_PORT="${BACKEND_PORT:-3001}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"

mkdir -p "$DEV_DIR" "$LOG_DIR"

if command -v cygpath >/dev/null 2>&1; then
  ROOT_URL="$(cygpath -m "$ROOT_DIR")"
  ENV_ARG="$(cygpath -m "$ENV_FILE")"
  DB_URL="file:$ROOT_URL/.dev/tributai.db"
else
  ROOT_URL="$ROOT_DIR"
  ENV_ARG="$ENV_FILE"
  DB_URL="file:$ROOT_URL/.dev/tributai.db"
fi

log() { printf '\033[1;36m[dev]\033[0m %s\n' "$*"; }

if [ ! -f "$ENV_FILE" ]; then
  JWT="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  cat > "$ENV_FILE" <<EOF
NODE_ENV=development
HOST=127.0.0.1
PORT=$BACKEND_PORT
DATABASE_URL="$DB_URL"
OLLAMA_URL=$OLLAMA_URL
OLLAMA_MODEL=$OLLAMA_MODEL
JWT_SECRET=$JWT
TRIBUTAI_VERSION=0.1.0-dev
TZ=America/Sao_Paulo
EOF
fi

if [ ! -d "$ROOT_DIR/backend/node_modules" ]; then
  log "Instalando dependências do backend..."
  (cd "$ROOT_DIR/backend" && npm ci)
fi
if [ ! -d "$ROOT_DIR/frontend/node_modules" ]; then
  log "Instalando dependências do frontend..."
  (cd "$ROOT_DIR/frontend" && npm ci)
fi

log "Aplicando migrations no banco local (.dev/tributai.db)..."
(cd "$ROOT_DIR/backend" && DATABASE_URL="$DB_URL" npx prisma migrate deploy --schema prisma/schema.prisma >/dev/null)

USERS="$(cd "$ROOT_DIR/backend" && DATABASE_URL="$DB_URL" node -e "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.user.count().then(n=>{console.log(n);return p.\$disconnect()}).catch(e=>{console.error(e);process.exit(1)})")"
if [ "${USERS:-0}" = "0" ]; then
  log "Criando administrador local de desenvolvimento..."
  (cd "$ROOT_DIR/backend" && DATABASE_URL="$DB_URL" INITIAL_ADMIN_PHONE="$DEV_ADMIN_PHONE" INITIAL_ADMIN_PASSWORD="$DEV_ADMIN_PASSWORD" node prisma/seed.js >/dev/null)
  (cd "$ROOT_DIR/backend" && DATABASE_URL="$DB_URL" node -e "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.user.updateMany({data:{mustChangePassword:false}}).then(()=>p.\$disconnect()).catch(e=>{console.error(e);process.exit(1)})")
  log "Login local: telefone $DEV_ADMIN_PHONE | senha $DEV_ADMIN_PASSWORD"
fi

if ! curl -fsS --max-time 2 "$OLLAMA_URL/api/tags" >/dev/null 2>&1; then
  log "Aviso: Ollama não respondeu em $OLLAMA_URL. O chat ficará sem modelo até o Ollama iniciar."
fi

log "Compilando backend..."
(cd "$ROOT_DIR/backend" && npm run build >/dev/null)

PIDS=()
cleanup() {
  log "Encerrando processos de desenvolvimento..."
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

log "Iniciando backend com recarga automática em http://127.0.0.1:$BACKEND_PORT ..."
: > "$LOG_DIR/backend-tsc.log"
(cd "$ROOT_DIR/backend" && npx tsc -p tsconfig.json --watch --preserveWatchOutput >> "$LOG_DIR/backend-tsc.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 80); do
  if grep -q 'Watching for file changes' "$LOG_DIR/backend-tsc.log" 2>/dev/null; then
    break
  fi
  sleep 0.5
done
(cd "$ROOT_DIR/backend" && PORT="$BACKEND_PORT" HOST="127.0.0.1" node --watch --env-file="$ENV_ARG" dist/main.js > "$LOG_DIR/backend.log" 2>&1) &
PIDS+=($!)

for _ in $(seq 1 40); do
  if curl -fsS --max-time 2 "http://127.0.0.1:$BACKEND_PORT/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

if ! curl -fsS --max-time 2 "http://127.0.0.1:$BACKEND_PORT/api/health" >/dev/null 2>&1; then
  log "Backend não respondeu. Últimas linhas do log:"
  tail -n 30 "$LOG_DIR/backend.log" || true
  exit 1
fi
log "Backend OK. Logs em .dev/logs/"
log "Iniciando frontend em http://127.0.0.1:$FRONTEND_PORT (Ctrl+C encerra tudo)..."
cd "$ROOT_DIR/frontend"
BACKEND_URL="http://127.0.0.1:$BACKEND_PORT" npm run dev
