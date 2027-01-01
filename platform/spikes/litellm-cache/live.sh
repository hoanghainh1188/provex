#!/usr/bin/env bash
# Phases 0 and 2 of spike 1, against the real Claude API. For a person, in the macOS Terminal app:
# never through a chat tool or the desktop app's terminal pane (R035).
#
#   ./live.sh phase0 | phase2 | rerun <S1..S5>
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
# An exported shell trace would print the key.
set +x

(cd ../../.. && pnpm exec tsc -b platform/spikes/litellm-cache)

read -rsp 'Claude API key (not shown, not stored): ' SPIKE_KEY_A
echo
export SPIKE_KEY_A
exec node dist/live.js "$@"
