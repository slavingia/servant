#!/usr/bin/env bash
# Point an agent profile at Claude on Google Vertex in one step (docs/vertex-claude.md).
#
#   scripts/use-vertex-claude.sh PROJECT_ID [REGION] [MODEL]
#
# REGION defaults to us, MODEL to claude-opus-4-7. Uses the profile in $HERMES_HOME
# (default ~/.hermes). Then restart the bridge.
set -euo pipefail
PROJECT="${1:-}"; REGION="${2:-us}"; MODEL="${3:-claude-opus-4-7}"
[[ "$PROJECT" =~ ^[a-z][a-z0-9-]+$ ]] || { echo "Usage: $0 PROJECT_ID [REGION] [MODEL]  (PROJECT_ID is your Google Cloud project, such as example-project)" >&2; exit 2; }
[[ "$REGION" =~ ^[a-z0-9-]+$ ]] || { echo "REGION looks wrong: use us, eu, global or a region such as us-east5" >&2; exit 2; }
HERMES="${HERMES:-$(command -v hermes || true)}"
[[ -n "$HERMES" ]] || { echo "Can't find the hermes command. Set HERMES=/path/to/hermes/venv/bin/hermes" >&2; exit 1; }

"$HERMES" config set model.provider vertex-anthropic
"$HERMES" config set model.default "$MODEL"
"$HERMES" config set vertex.project_id "$PROJECT"
"$HERMES" config set vertex.region "$REGION"

if command -v gcloud >/dev/null && ! gcloud auth application-default print-access-token >/dev/null 2>&1; then
  echo "Not signed in to Google yet. Run: gcloud auth application-default login"
fi
echo "Done. Restart the bridge (scripts/run-hermes-servant.py); it prints \"Claude on Vertex is on for this profile\"."
