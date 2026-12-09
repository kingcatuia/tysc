#!/usr/bin/env sh
# Take Your Stream Chat Bridge - launcher for Linux and macOS.
# Original mod: ijustseen. Bedrock port: King Cat Uia. MIT.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "[EN] Node.js was not found. Install Node.js 18 or newer (https://nodejs.org) and run this file again."
  echo "[VI] Chua co Node.js. Hay cai Node.js 18 tro len (https://nodejs.org) roi chay lai file nay."
  exit 1
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
  echo "[EN] Node.js 18 or newer is required."
  echo "[VI] Can Node.js 18 tro len."
  exit 1
fi
exec node src/index.js --open "$@"
