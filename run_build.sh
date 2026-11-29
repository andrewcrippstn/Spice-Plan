#!/bin/sh
# Build, test and open (macOS and Linux)
cd "$(dirname "$0")" || exit 1
OUT="dist/splice-plan-v8.html"
python3 build.py --out "$OUT" || { echo "BUILD FAILED"; exit 1; }
if command -v node >/dev/null 2>&1; then node tests/smoke.js "$OUT" || echo "TESTS FAILED"; else echo "Node.js not found, tests skipped."; fi
if command -v open >/dev/null 2>&1; then open "$OUT"; else xdg-open "$OUT"; fi
