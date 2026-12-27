# One entry point for people and agents: `just check` before every pull request.
# Install: `brew install just` (or `cargo install just`).

default:
    @just --list

# Everything CI runs.
check: check-ts check-rust check-parity

check-ts:
    pnpm install --frozen-lockfile
    pnpm check

check-rust:
    cargo fmt --all --check
    cargo clippy --all-targets --locked
    cargo test --locked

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
