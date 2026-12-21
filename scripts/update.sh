#!/usr/bin/env bash
# TributAI - atualização do sistema (backup automático + atualização + testes).
# Para atualizar com código novo, execute o install.sh do novo código-fonte com --update.
set -Eeuo pipefail

INSTALL_DIR="/opt/tributai"
INSTALLER="$INSTALL_DIR/scripts/install.sh"

if [ ! -f "$INSTALLER" ]; then
  echo "ERRO: instalador não encontrado em $INSTALLER." >&2
  exit 1
fi

exec bash "$INSTALLER" --update "$@"
