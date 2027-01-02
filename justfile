# One entry point for people and agents: `just check` before every pull request.
# Install: `brew install just` (or `cargo install just`).

default:
    @just --list

# What CI runs, except the pgvector recall tests and the security scans of .github/workflows/scan.yml. Tests that miss a tool or database are skipped
# here and required in CI (see check-rust).
check: check-links check-ts check-rust check-parity

# Relative links and heading anchors of every Markdown file (ADR-C03). CI runs the same script.
check-links:
    scripts/check-links.sh

check-ts:
    pnpm install --frozen-lockfile
    pnpm check

# Tests that need a missing tool, Docker image or database skip themselves. To run the database
# tests, set AEGIS_TEST_DATABASE_URL to a PostgreSQL 17 superuser; CI runs them always.

# Format, lints and tests of the Rust workspace.
check-rust:
    cargo fmt --all --check
    engine/scripts/check-test-targets.sh
    cargo clippy --all-targets --locked -- -D warnings
    cargo clippy -p aegis-provider --all-targets --features bedrock --locked -- -D warnings
    cargo test --locked
    cargo test -p aegis-provider --features bedrock --locked

# Dependency advisories, licenses, bans and sources of the Rust workspace (deny.toml).
deny:
    cargo deny check

# Both parsers of the contracts give the same verdict on every fixture and on random documents.
check-parity:
    pnpm --filter @provex/contracts check:parity

# The same with more random documents, e.g. `just parity 30000 7`.
parity count seed="26":
    PARITY_COUNT={{count}} PARITY_SEED={{seed}} just check-parity

# Contracts only: schemas, fixtures, invariants.
contracts:
    pnpm check:contracts

# Regenerate the types after a change to contracts/schema (ADR-C02).
gen-contracts:
    pnpm --filter @provex/contracts gen-types
    cargo run -p provex-contract-codegen

fmt:
    cargo fmt --all

# Build the step images and the engine image, and print its name by digest for the agent register (ADR-C07 D5).
engine-image *args:
    engine/scripts/build-engine-image.sh {{args}}
