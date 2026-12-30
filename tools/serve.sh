#!/bin/sh
# Keeps the shared dev server alive while several people work on assets.
cd "$(dirname "$0")/.." || exit 1
while :; do npx vite --port 5199 --strictPort; sleep 1; done
