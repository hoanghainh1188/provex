#!/bin/sh
# Builds the engine image (design/ADR-C07 D5) and prints its name pinned by digest, which goes into
# the agent register: `adlc admin agent register … --adapter provex-engine --runtime-image <it>`.
#
#   engine/scripts/build-engine-image.sh          # build; needs the containerd image store
#   engine/scripts/build-engine-image.sh --push   # and push to the registry on this machine
#
# PROVEX_ENGINE_REGISTRY names that registry (default localhost:5000). The script never pushes to
# any other host: publishing an image is a release (#9).
set -eu

push=0
case "${1:-}" in
  '') ;;
  --push) push=1 ;;
  *) echo "usage: $0 [--push]" >&2; exit 2 ;;
esac

registry="${PROVEX_ENGINE_REGISTRY:-localhost:5000}"
case "$registry" in
  *[!a-z0-9.:]*) echo "PROVEX_ENGINE_REGISTRY: host:port only" >&2; exit 2 ;;
  localhost:* | 127.0.0.1:*) ;;
  *) echo "PROVEX_ENGINE_REGISTRY must be a registry on this machine" >&2; exit 2 ;;
esac

root="$(cd "$(dirname "$0")/../.." && pwd)"
version="$(sed -n '/^\[workspace\.package\]$/,/^\[/s/^version = "\(.*\)"$/\1/p' "$root/Cargo.toml")"
[ -n "$version" ] || { echo "no version in [workspace.package] of Cargo.toml" >&2; exit 1; }
revision="$(git -C "$root" rev-parse --short=12 HEAD)"
# Never label a build of uncommitted changes as the commit.
[ -z "$(git -C "$root" status --porcelain)" ] || revision="$revision-dirty"
name="$registry/provex/engine"
tag="$name:$version-$revision"

docker build --pull --provenance=false \
  --build-arg "ENGINE_VERSION=$version" \
  --label "org.opencontainers.image.revision=$revision" \
  -f "$root/engine/docker/engine/Dockerfile" -t "$tag" "$root" >&2
[ "$push" -eq 0 ] || docker push "$tag" >&2

pinned="$(docker inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$tag" |
  grep "^$name@sha256:" | head -n 1 || true)"
[ -n "$pinned" ] || {
  echo "this Docker Engine gives an image its digest at the push: run again with --push" >&2
  exit 1
}
echo "$pinned"
