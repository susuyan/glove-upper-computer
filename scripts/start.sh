#!/usr/bin/env sh

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required." >&2
  exit 1
fi

if [ ! -x "$PROJECT_ROOT/.venv/bin/python" ]; then
  echo "Error: Python environment not found at $PROJECT_ROOT/.venv/bin/python." >&2
  echo "Create it and install the project before starting the host." >&2
  exit 1
fi

if [ ! -f "$PROJECT_ROOT/web/dist/index.html" ]; then
  echo "Error: Web build not found at $PROJECT_ROOT/web/dist/index.html." >&2
  echo "Run 'cd web && pnpm build' first." >&2
  exit 1
fi

GLOVE_HOST=${GLOVE_HOST:-0.0.0.0}
GLOVE_PORT=${GLOVE_PORT:-18780}
GLOVE_DATA_DIR=${GLOVE_DATA_DIR:-$PROJECT_ROOT/.glove-upper-computer}
export GLOVE_HOST GLOVE_PORT GLOVE_DATA_DIR

MACHINE_NAME=$(hostname 2>/dev/null || printf '%s' '<host-ip>')

echo "Glove Upper Computer"
echo "  Local: http://127.0.0.1:$GLOVE_PORT"
echo "  LAN:   http://$MACHINE_NAME:$GLOVE_PORT"
echo "  Bind:  $GLOVE_HOST:$GLOVE_PORT"
echo "  Data:  $GLOVE_DATA_DIR"

cd "$PROJECT_ROOT"
exec "$PROJECT_ROOT/.venv/bin/python" -m uvicorn backend.app:app \
  --host "$GLOVE_HOST" \
  --port "$GLOVE_PORT"
