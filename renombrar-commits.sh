#!/usr/bin/env bash
# Cambia SOLO los mensajes de los commits de main (no toca código, autor ni fechas).
# Uso: desde la carpeta del repo, con mensajes.txt al lado de este script:  bash renombrar-commits.sh
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
export MAPA="$dir/mensajes.txt"
git diff --quiet && git diff --cached --quiet || { echo "Tienes cambios sin commitear, guárdalos primero."; exit 1; }
git checkout main
git branch -f respaldo-mensajes main   # respaldo para volver atrás
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --msg-filter '
  m=$(grep -m1 "^$(echo $GIT_COMMIT | cut -c1-7) " "$MAPA" | cut -d" " -f2-)
  if [ -n "$m" ]; then echo "$m"; else cat; fi
' main
git diff --quiet respaldo-mensajes main && echo "OK: mismo código; revisa con: git log --oneline"
