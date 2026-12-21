#!/usr/bin/env bash
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Нужен Node.js 22 LTS: https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm ci
npm run build && npm start
