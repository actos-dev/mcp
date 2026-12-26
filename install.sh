#!/bin/sh
set -eu

PKG="@actos-dev/mcp"
SKILL_REPO="actos-dev/skills"
SKILL_NAME="actos-mcp"

NO_SETUP="${ACTOS_MCP_NO_SETUP:-0}"
NO_SKILL="${ACTOS_MCP_NO_SKILL:-0}"
DRY_RUN="${ACTOS_MCP_DRY_RUN:-0}"
READ_ONLY="${ACTOS_MCP_READ_ONLY:-0}"
AGENTS="${ACTOS_MCP_AGENTS:-}"
TOOLSETS="${ACTOS_MCP_TOOLSETS:-}"
LOCAL_DIR="${ACTOS_MCP_LOCAL_DIR:-}"

usage() {
  cat <<'EOF'
Install @actos-dev/mcp, configure coding agents, and install the actos-mcp skill.

Usage:
  install.sh [options]

Options:
  --no-setup         Skip running actos-mcp setup
  --no-skill         Skip installing the actos-mcp companion skill
  --agents <csv>     Configure only specific agents (passed to setup)
  --toolsets <csv>   Pass --toolsets <csv> to configured agents
  --read-only        Pass --read-only to configured agents
  --local <dir>      Install from a local directory instead of npm
  --dry-run          Print actions without making changes
  -h, --help         Show this help message

Environment overrides:
  ACTOS_MCP_NO_SETUP, ACTOS_MCP_NO_SKILL, ACTOS_MCP_DRY_RUN,
  ACTOS_MCP_READ_ONLY, ACTOS_MCP_AGENTS, ACTOS_MCP_TOOLSETS, ACTOS_MCP_LOCAL_DIR
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --no-setup) NO_SETUP=1 ;;
    --no-skill) NO_SKILL=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --read-only) READ_ONLY=1 ;;
    --agents)
      shift
      [ $# -gt 0 ] || { echo "Error: --agents requires a value" >&2; exit 1; }
      AGENTS="$1"
      ;;
    --toolsets)
      shift
      [ $# -gt 0 ] || { echo "Error: --toolsets requires a value" >&2; exit 1; }
      TOOLSETS="$1"
      ;;
    --local)
      shift
      [ $# -gt 0 ] || { echo "Error: --local requires a directory" >&2; exit 1; }
      LOCAL_DIR="$1"
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown option '$1'" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

run() {
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] $*"
  else
    "$@"
  fi
}

command -v node >/dev/null 2>&1 || {
  echo "Error: Node.js (>= 20) is required. Install it from https://nodejs.org/" >&2
  exit 1
}

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Error: Node.js >= 20 is required (found $(node -v))." >&2
  exit 1
fi

command -v npm >/dev/null 2>&1 || {
  echo "Error: npm is required but was not found on PATH." >&2
  exit 1
}

echo "Installing $PKG..."
if [ -n "$LOCAL_DIR" ]; then
  run npm install -g "$LOCAL_DIR"
else
  if ! run npm install -g "$PKG"; then
    echo "Warning: global install failed; falling back to npx execution." >&2
  fi
fi

if [ "$NO_SETUP" != "1" ]; then
  set -- setup
  if [ -n "$AGENTS" ]; then
    set -- "$@" --agents "$AGENTS"
  else
    set -- "$@" --all
  fi
  if [ -n "$TOOLSETS" ]; then
    set -- "$@" --toolsets "$TOOLSETS"
  fi
  if [ "$READ_ONLY" = "1" ]; then
    set -- "$@" --read-only
  fi
  if [ "$DRY_RUN" = "1" ]; then
    set -- "$@" --dry-run
  fi

  if command -v actos-mcp >/dev/null 2>&1; then
    echo "Running: actos-mcp $*"
    actos-mcp "$@"
  elif command -v npx >/dev/null 2>&1; then
    echo "Running: npx -y $PKG $*"
    if [ "$DRY_RUN" = "1" ]; then
      echo "[dry-run] npx -y $PKG $*"
    else
      npx -y "$PKG" "$@"
    fi
  else
    echo "Warning: neither actos-mcp nor npx found; skipping setup." >&2
  fi
fi

if [ "$NO_SKILL" != "1" ]; then
  if command -v npx >/dev/null 2>&1; then
    echo "Installing companion skill ($SKILL_NAME)..."
    run npx -y skills add "$SKILL_REPO" --skill "$SKILL_NAME" -y || \
      echo "Warning: companion skill install skipped or failed." >&2
  else
    echo "Warning: npx not found; skipping companion skill install." >&2
  fi
fi

echo "Done! Run 'actos-mcp doctor' to verify your setup."
