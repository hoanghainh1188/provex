# One entry point for people and agents: `just check` before every pull request.
# Install: `brew install just` (or `cargo install just`).

default:
    @just --list

# Everything CI runs.
check: check-ts check-rust

check-ts:
    pnpm install --frozen-lockfile
    pnpm check

check-rust:
    cargo fmt --all --check
    cargo clippy --all-targets --locked
    cargo test --locked

# Contracts only: schemas, fixtures, invariants.
contracts:
    pnpm check:contracts

# Regenerate the types after a change to contracts/schema (ADR-C02).
gen-contracts:
    pnpm --filter @provex/contracts gen-types
    cargo run -p provex-contract-codegen

fmt:
    cargo fmt --all
