#!/data/data/com.termux/files/usr/bin/sh
# Take Your Stream Chat Bridge - launcher for Android (Termux).
# Original mod: ijustseen. Bedrock port: King Cat Uia. MIT.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "[EN] Node.js is missing. In Termux run:  pkg update && pkg install nodejs-lts   then start this file again."
  echo "[VI] Chua co Node.js. Trong Termux hay chay:  pkg update && pkg install nodejs-lts   roi chay lai file nay."
  exit 1
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
  echo "[EN] Node.js 18 or newer is required:  pkg upgrade nodejs-lts"
  echo "[VI] Can Node.js 18 tro len:  pkg upgrade nodejs-lts"
  exit 1
fi
# keep Android from putting Termux to sleep while the Bridge runs (needs the Termux:API app; skipped when it is missing)
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock 2>/dev/null
  trap 'termux-wake-unlock 2>/dev/null' EXIT INT TERM
fi
node src/index.js --open "$@"
