#!/usr/bin/env bash
# Creates hoanghainh1188/provex (private), pushes main, adds labels and milestones.
# Run once from the repository root, signed in with `gh auth login` as hoanghainh1188.
set -euo pipefail
OWNER=hoanghainh1188
REPO=provex

gh repo create "$OWNER/$REPO" --private --source=. --remote=origin --push \
  --description "ProvEx: governed, evidence-first automation of the software lifecycle with AI agents"

gh repo edit "$OWNER/$REPO" \
  --enable-issues --enable-projects=false --enable-wiki=false \
  --enable-squash-merge --enable-merge-commit=false --enable-rebase-merge=false \
  --delete-branch-on-merge \
  --add-topic ai-agents --add-topic sdlc --add-topic governance --add-topic rust --add-topic typescript

# Area and kind labels.
for l in contracts:0e8a16 platform:1d76db engine:b60205 handbook:fbca04 design:5319e7 \
         deploy:006b75 eval:c2e0c6 ci:bfdadc task:ededed spike:d4c5f9 adr:5319e7; do
  gh label create "${l%%:*}" --color "${l##*:}" --repo "$OWNER/$REPO" --force
done

# Milestones M0–M4 (ADR-C01, design doc roadmap).
for m in "M0 Consolidation" "M1 Walking skeleton" "M2 Review, registry, interceptors, RAG" \
         "M3 Delivery and sharing" "M4 Governed autonomy"; do
  gh api "repos/$OWNER/$REPO/milestones" -f title="$m" >/dev/null
done

echo "Done: https://github.com/$OWNER/$REPO"
echo "Private repo on GitHub Free: required checks and rulesets are not available."
echo "When the repo goes public (end of M0), make 'ci-ok' required on main."
