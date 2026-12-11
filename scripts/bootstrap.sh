#!/usr/bin/env bash
set -euo pipefail

if ! command -v fnm >/dev/null 2>&1; then
  printf '%s\n' 'fnm is required. Install https://github.com/Schniz/fnm then rerun: bash scripts/bootstrap.sh' >&2
  exit 1
fi
eval "$(fnm env --shell bash)"
fnm install 26.15.0
fnm use 26.15.0
hash -r
fnm exec --using 26.15.0 npm install --global pnpm@12.28.0
fnm exec --using 26.15.0 node scripts/check-runtime.mjs
fnm exec --using 26.15.0 pnpm install --frozen-lockfile
printf '%s\n' 'Runtime ready. In each new shell activate fnm, run fnm use and hash -r; or use fnm exec --using 26.15.0 pnpm <command>.'
