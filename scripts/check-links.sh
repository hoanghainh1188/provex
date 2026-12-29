#!/bin/sh
# Checks the relative links and heading anchors of every Markdown file in the repository, tracked
# or new, with lychee (design/ADR-C03). `just check-links` and the CI job `scan` run this script.
#
# Usage: scripts/check-links.sh [folder of a Git repository]   (default: this repository)
#
# - External URLs are not checked (--offline), so an outage elsewhere cannot block a pull request.
# - lychee is pinned by version and SHA-256, here only. The archive is cached in PROVEX_LYCHEE_DIR
#   (default ~/.cache/provex/lychee), and checked and extracted again on every run, so a changed
#   cache is never run. Only the first run needs the network.
# - The Linux builds are the musl ones: the others need glibc 2.39, newer than Debian 12's.
# - To upgrade: change VERSION and the four digests. Check that the release has all four builds.
set -eu

VERSION=0.24.2

case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) target=x86_64-unknown-linux-musl; sha=73657a111819a30c47c08352896796f23d64e4eb2b3ed39b6d32149241566fc5 ;;
  Linux/aarch64 | Linux/arm64) target=aarch64-unknown-linux-musl; sha=5d0b0e3aeab240f41920c633a6eaf97599be6eedda034b36e858ede7dba5e535 ;;
  Darwin/arm64) target=aarch64-apple-darwin; sha=c9d3740ea2d891854d37116c9fba840f37b6e7c89d330e7db84ac333631c4977 ;;
  Darwin/x86_64) target=x86_64-apple-darwin; sha=887503a9cff667d322b8d0892b40bf49976eb9507af8483220a3706cdad55978 ;;
  *) echo "check-links: no lychee build for $(uname -s)/$(uname -m)" >&2; exit 1 ;;
esac

cd "${1:-$(dirname "$0")/..}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

# lychee reads each line as a glob pattern and `#` as a comment: the full
# path and `[x]` make it a plain name.
# A tracked file that is deleted but not staged is left out; the links to it still fail.
git ls-files -z --cached --others --exclude-standard -- '*.md' > "$work/tracked"
tr '\0' '\n' < "$work/tracked" | while IFS= read -r file; do
  if [ -f "$file" ]; then printf '%s/%s\n' "$PWD" "$file"; fi
done | sed 's/[][*?]/[&]/g' > "$work/files"
if [ ! -s "$work/files" ]; then
  echo "check-links: no Markdown files in $PWD" >&2
  exit 1
fi

sha256_of() { (sha256sum "$1" 2>/dev/null || shasum -a 256 "$1") | cut -d ' ' -f 1; }

name="lychee-$target"
cache="${PROVEX_LYCHEE_DIR:-$HOME/.cache/provex/lychee}/$VERSION"
archive="$cache/$name.tar.gz"
if [ ! -f "$archive" ] || [ "$(sha256_of "$archive")" != "$sha" ]; then
  curl -fsSL --proto '=https' --retry 3 -o "$work/download" \
    "https://github.com/lycheeverse/lychee/releases/download/lychee-v$VERSION/$name.tar.gz"
  actual="$(sha256_of "$work/download")"
  if [ "$actual" != "$sha" ]; then
    echo "check-links: SHA-256 mismatch for $name (expected $sha, got $actual)" >&2
    exit 1
  fi
  mkdir -p "$cache"
  # Copied next to the archive first, so a parallel run never reads half a file.
  partial="$(mktemp "$cache/download.XXXXXX")"
  cp "$work/download" "$partial"
  mv "$partial" "$archive"
fi
tar -xzf "$archive" -C "$work"

lychee="$(find "$work" -type f -name lychee)"
root="$PWD"
cd "$work" # lychee.toml and .lycheeignore are read from here: a file in the repository changes nothing
"$lychee" --offline --include-fragments=anchor-only --root-dir "$root" --no-progress \
  --files-from "$work/files"
