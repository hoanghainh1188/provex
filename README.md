# ProvEx

**Provenance + Execution.** Governed, evidence-first automation of the software lifecycle with AI
agents: from commit and review to delivery, deployment and operations, fully or partly automatic,
as policy allows.

> Status: M0 (consolidation). ProvEx merges
> [governed-adlc-fw](https://github.com/hoanghainh1188/governed-adlc-fw) (control plane) and
> [aegis-code](https://github.com/hoanghainh1188/aegis-code) (execution engine). See
> [`design/SPEC-platform.md`](design/SPEC-platform.md) (functional spec and system design), [`design/ADR-C01-consolidation.md`](design/ADR-C01-consolidation.md) and [`design/IMPORT.md`](design/IMPORT.md).

## Quick start (contributors)

Requirements: Node.js 24, pnpm 10, Rust (version from `rust-toolchain.toml`), `just`.

```sh
pnpm install
just check
```

## Frozen areas

Some parts of the two source projects are frozen: bug fixes and security patches only, no new
features. Before you start work, check the short list in
[`CLAUDE.md`](CLAUDE.md#frozen-areas). The reasons are in
[ADR-C01 §4](design/ADR-C01-consolidation.md#4-danh-sách-đóng-băng) (in Vietnamese).

## License

Apache-2.0 ([`LICENSE`](LICENSE), [`NOTICE`](NOTICE)), except `handbook/`: CC BY 4.0
([`handbook/LICENSE.md`](handbook/LICENSE.md)). Third-party material keeps its own license
([`design/IMPORT.md`](design/IMPORT.md#licenses)).
