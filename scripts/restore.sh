#!/usr/bin/env bash
# TributAI - restauração de backup.
# Uso: restore.sh [ID_DO_BACKUP | latest]
set -Eeuo pipefail

INSTALL_DIR="/opt/tributai"
INSTALLER="$INSTALL_DIR/scripts/install.sh"
TARGET="${1:-latest}"

if [ ! -f "$INSTALLER" ]; then
  echo "ERRO: instalador não encontrado em $INSTALLER. Execute install.sh --restore a partir do código-fonte." >&2
  exit 1
fi

exec bash "$INSTALLER" --restore "$TARGET"
