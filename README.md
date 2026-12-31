# ProvEx

**Provenance + Execution.** Governed, evidence-first automation of the software lifecycle with AI
agents: from commit and review to delivery, deployment and operations, fully or partly automatic,
as policy allows.

> Status: M0 (consolidation). **Not ready for production use.** ProvEx merges
> [governed-adlc-fw](https://github.com/hoanghainh1188/governed-adlc-fw) (control plane) and
> [aegis-code](https://github.com/hoanghainh1188/aegis-code) (execution engine). See
> [`design/SPEC-platform.md`](design/SPEC-platform.md) (functional spec and system design), [`design/ADR-C01-consolidation.md`](design/ADR-C01-consolidation.md) and [`design/IMPORT.md`](design/IMPORT.md).

## Quick start (contributors)

Requirements: Node.js 24, pnpm 10, Rust (version from `rust-toolchain.toml`), `just`.

```sh
pnpm install
just check
```

The first run downloads a pinned [lychee](https://lychee.cli.rs/), which checks the links in the Markdown
files (`just check-links` runs only that).

Tests of the engine that need a missing tool, Docker image or database skip themselves; CI runs the
ones for the language profiles and PostgreSQL always. To run the database tests locally:

```sh
docker run -d --name provex-test-pg -e POSTGRES_PASSWORD=aegis -p 127.0.0.1:5432:5432 postgres:17
AEGIS_TEST_DATABASE_URL=postgres://postgres:aegis@localhost:5432/postgres just check
```

## Try the platform

`pnpm trial:up` starts the control plane on your machine with throw-away keys. Steps:
[`platform/GETTING-STARTED.md`](platform/GETTING-STARTED.md#start-the-local-trial). The guides of the
platform are listed in [`platform/README.md`](platform/README.md).

## Try the engine

`scripts/trial/up.sh` runs the engine on its own (`standalone`), from a labeled issue to an opened pull
request on a mock GitHub. It needs Ollama or a Claude API key. Steps:
[`engine/docs/local-trial.md`](engine/docs/local-trial.md).

## Frozen areas

Some parts of the two source projects are frozen: bug fixes and security patches only, no new
features. Before you start work, check the short list in
[`CLAUDE.md`](CLAUDE.md#frozen-areas). The reasons are in
[ADR-C01 §4](design/ADR-C01-consolidation.md#4-danh-sách-đóng-băng) (in Vietnamese).

## License

Apache-2.0 ([`LICENSE`](LICENSE), [`NOTICE`](NOTICE)), except `handbook/`: CC BY 4.0
([`handbook/LICENSE.md`](handbook/LICENSE.md)). Third-party material keeps its own license
([`design/IMPORT.md`](design/IMPORT.md#licenses)).
