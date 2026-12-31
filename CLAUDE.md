# ProvEx – instructions for AI agents (and people)

ProvEx automates the software lifecycle with AI agents under governance: every change carries
its provenance (who, what, with which agent fingerprint, under which policy) and its evidence.

## Layout

| Path | Language | What |
|---|---|---|
| `contracts/` | JSON Schema | Run Contract v6, Run Event v1; Engine API v1 to come (ADR-C05). The only interface between platform and engine |
| `platform/` | TypeScript | Control plane: api, worker, runner, dashboard, cli, interceptor, knowledge |
| `engine/` | Rust | Execution engine (from aegis-code) |
| `handbook/` | Markdown | Process and policy (CC BY 4.0) |
| `design/` | Markdown | `SPEC-platform.md` (spec and design), ADRs: ADR-Mxx (from governed), ADR-Exx (from aegis), ADR-Cxx (new) |

## Hard rules

- Rust only under `engine/`. TypeScript everywhere else. No Python of our own;
  two temporary exceptions (ADR-C01 D2): `engine/docker/egress/egress.py` (#28) and
  `platform/apps/docreader/*.py` (#46).
- Platform and engine talk only through `contracts/`. Never read the other side's database.
- A change to `contracts/schema/` needs: `just gen-contracts` run and its output committed, a
  fixture per new rule, `just contracts` green, and the README invariant table updated.
  Breaking changes bump `schema_version`.
- Run Event payloads: IDs, codes, hashes, versions, counts, USD decimals. Never free text, paths,
  code, prompts or personal data.
- No floating point in contracts or money.
- Before a pull request: `just check`.
- Under `platform/`: also the rules of `platform/CLAUDE.md` and of the folder's own `CLAUDE.md`.

## Frozen areas

Bug fixes and security patches only; no new features (ADR-C01 §4, D4). The ADR has the reasons.
If a task needs more than that in one of these areas, stop and ask the person.

From aegis-code (retired at the milestone shown):

- `aegis-server` (API, webhook, RBAC, OIDC), `aegis-web`, `aegis-client`, its own kill switch: exit M1.
- `aegis-docker-proxy`, and the clients in `aegis-provider` that call Bedrock, Vertex or OpenAI
  directly: exit M1, then kept for `standalone` only.
- 4-channel memory and `pgvector` recall, eval harness (engine part; datasets stay): exit M2.
- Tenant, customer contract and AMS report features in `aegis-store`: exit M3, after the AMS
  reports move to the shared dashboard.

From governed-adlc-fw:

- New Git hosts (X09 and follow-ups): until M3, then ported from `aegis-pr`.
- New agent adapters beyond OpenHands and OpenCode: until exit M2.
- Code-editing logic outside the agent: never; that is the engine's job.
- Fixed Person A/B features: never; compatibility stays through the `pilot-2n` preset.

Not frozen: the engine itself (`aegis-lifecycle`, `aegis-gate`, `aegis-lang`, `aegis-aci`,
`aegis-orchestrator`, `aegis-router`). All of this still applies after a crate is renamed
`aegis-*` → `provex-*` (`design/IMPORT.md`).

## Working style

- Start every task with `/provex-task <issue number>` (`.claude/skills/provex-task`). It runs the
  workflow below: clarify, ADR first, tests first, `just check`, independent review, PR.
- One pull request = one task from a GitHub issue. Link it: `Closes #N`. Never merge your own PR;
  the person merges.
- Branches: `feat/`, `fix/`, `docs/`, `chore/`, `hotfix/`.
- Commit messages: Conventional Commits (`feat(engine): …`).
- New decision → new ADR in `design/` (ADR-Cxx), before the code.
- Changing an accepted ADR, also before the code:
  - Reversing a decision (the main sentence of a Dn has to be rewritten), or changing an ownership
    boundary (who owns or enforces what, and the interface between them; in ADR-C01: D1, D2, D3,
    D10 and §3) → a new ADR that supersedes the old one. Set the status field ("Trạng thái" /
    "Status") of the old one to `Superseded by ADR-Cxx` once the new one is accepted.
    When the rest of the old ADR still holds, the new one may supersede only a part of it: it names
    the parts, and the old ADR stays Accepted, with the superseded parts named in its status field
    and marked where they stand.
  - A small adjustment (the main sentence stands and no boundary moves; only the how, when or scope
    changes) → amend in place and add an amendment entry to the header ("Sửa đổi" row; add the row
    if the ADR has none): date, issue, what changed and why (format: see ADR-C01).
  - Not sure which → ask the person.
- Use the library's current docs (Context7) instead of memory for any external API.
