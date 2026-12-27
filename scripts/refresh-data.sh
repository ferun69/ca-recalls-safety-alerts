#!/usr/bin/env bash
# Force re-download of the official Government of Canada recalls open data and rebuild the SQLite index.
#   scripts/refresh-data.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export FORCE_REFRESH=1
node scripts/build_data.mjs --force
