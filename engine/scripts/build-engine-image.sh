#!/bin/sh
# Builds the step images and the engine image that lists them (design/ADR-C05 D1, D2, ADR-C07 D5), and
# prints the name of the engine image pinned by digest, which goes into the agent register: `adlc admin agent register … --adapter provex-engine --runtime-image <it>`.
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
names="$registry/provex"
tag="$version-$revision"

build() { # <name> <docker build arguments>…
  name="$names/$1:$tag"
  shift
  docker build --pull --provenance=false \
    --label "org.opencontainers.image.revision=$revision" -t "$name" "$@" >&2
  [ "$push" -eq 0 ] || docker push "$name" >&2
}

digest() { # <name>
  found="$(docker inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$names/$1:$tag" |
    sed -n "s|^$names/$1@\(sha256:[0-9a-f]*\)$|\1|p" | head -n 1)"
  [ -n "$found" ] || {
    echo "this Docker Engine gives an image its digest at the push: run again with --push" >&2
    return 1
  }
  # A later build of the same commit moves the tag when a base image has moved, and Docker finds
  # `name@digest` only while a tag of that name is left: an engine in the register needs this one.
  docker tag "$names/$1:$tag" "$names/$1:sha256-${found#sha256:}" >&2
  echo "$found"
}

# Every folder with a step-image.json: its part of the label `dev.provex.step-images`.
list=''
for part in "$root"/engine/docker/*/step-image.json; do
  folder="$(dirname "$part")"
  step="step-$(basename "$folder")"
  build "$step" "$folder"
  step_digest="$(digest "$step")"
  # No value in these files has a space.
  list="$list${list:+,}\"$step_digest\":$(tr -d '[:space:]' <"$part")"
done

build engine --build-arg "ENGINE_VERSION=$version" \
  --build-arg "STEP_IMAGES={\"version\":1,\"images\":{$list}}" \
  -f "$root/engine/docker/engine/Dockerfile" "$root"
engine_digest="$(digest engine)"
echo "$names/engine@$engine_digest"
