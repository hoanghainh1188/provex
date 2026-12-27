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

fmt:
    cargo fmt --all
