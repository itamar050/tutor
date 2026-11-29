#!/usr/bin/env bash
# Builds the single-page version used for the claude.ai preview:
# drops every line marked <!--pwa--> (document wrapper, manifest, service worker).
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-artifact.html}"
grep -v 'pwa-->' index.html > "$out"
echo "wrote $out"
