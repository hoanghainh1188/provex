# ProvEx – instructions for AI agents (and people)

ProvEx automates the software lifecycle with AI agents under governance: every change carries
its provenance (who, what, with which agent fingerprint, under which policy) and its evidence.

## Layout

| Path | Language | What |
|---|---|---|
| `contracts/` | JSON Schema | Run Contract v6, Run Event v1. The only interface between platform and engine |
| `platform/` | TypeScript | Control plane: api, worker, runner, dashboard, cli, interceptor, knowledge |
| `engine/` | Rust | Execution engine (from aegis-code) |
| `handbook/` | Markdown | Process and policy (CC BY 4.0) |
| `design/` | Markdown | `SPEC-platform.md` (spec and design), ADRs: ADR-Mxx (from governed), ADR-Exx (from aegis), ADR-Cxx (new) |

## Hard rules

- Rust only under `engine/`. TypeScript everywhere else. No Python of our own.
- Platform and engine talk only through `contracts/`. Never read the other side's database.
- A change to `contracts/schema/` needs: a fixture per new rule, `just contracts` green, and the
  README invariant table updated. Breaking changes bump `schema_version`.
- Run Event payloads: IDs, codes, hashes, versions, counts, USD decimals. Never free text, paths,
  code, prompts or personal data.
- No floating point in contracts or money.
- Before a pull request: `just check`.

## Working style

- Start every task with `/provex-task <issue number>` (`.claude/skills/provex-task`). It runs the
  workflow below: clarify, ADR first, tests first, `just check`, independent review, PR.
- One pull request = one task from a GitHub issue. Link it: `Closes #N`. Never merge your own PR;
  the person merges.
- Branches: `feat/`, `fix/`, `docs/`, `chore/`, `hotfix/`.
- Commit messages: Conventional Commits (`feat(engine): …`).
- New decision → new ADR in `design/` (ADR-Cxx), before the code.
- Use the library's current docs (Context7) instead of memory for any external API.
