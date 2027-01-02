# CLAUDE.md — the platform

Rules for everything under `platform/`. The root [`CLAUDE.md`](../CLAUDE.md) applies too, and wins for workflow, branches, commits, pull requests and frozen areas. This file came from governed-adlc-fw with its rule IDs (`[Rnnn]`, register `design/RULES.md`); the rules about that repository's own workflow, backlog and releases were removed (#4).

The platform *enforces* the handbook: it runs AI coding agents through 8 human/automatic gates (G1–G8), records evidence and an append-only audit log, and tracks token cost per tenant/project/intent/run. Multi-tenant from day one. Handbook and platform must stay consistent: same codes, same names for gates, autonomy levels and roles. Policy, oversight matrix, roles, SLAs and thresholds belong in **config**, not in code.

`#N` in the platform's code and documents is an issue of governed-adlc-fw or a question of `design/QUESTIONS.md`, unless it is newer than the import.

## Read these first
Read the documents a task needs before planning it (they are not loaded automatically, to save tokens; QUESTIONS #426):
- Scope and requirements, v0.1 baseline (FR/NFR, acceptance criteria): `design/D-02-mvp-scope.md`
- Architecture, interfaces, Run Contract, code layout: `design/D-03-mvp-architecture.md`
- Data model, enums, append-only tables, audit hash chain: `design/D-05-data-model.md`
- The finished backlog of governed-adlc-fw, a record (tasks, acceptance criteria): `design/D-08-mvp-backlog.md`. New work is a GitHub issue
- Build vs buy decisions (what we reuse, what we build): `design/D-01-build-vs-buy.md`
- Model gateway and token/cost control: `design/D-07-model-and-token-management.md`
- Sample pilot repository: `design/D-09-sample-pilot-repo.md`
- Tests, CI jobs, live tests and the test map by area: `platform/DEVELOPMENT.md`. The design of each area: its ADR (index `design/README.md`).
Always loaded:
- Canonical codes (phases, autonomy L0–L4, oversight modes, gates G1–G8 × risk, 2+N roles): @../handbook/00-introduction/05-codes.md

## Language
- Everything of the platform is English: docs, code, identifiers, commit messages, code comments. [R013]
- User-facing messages (CLI output, PR/issue comments, Evidence Pack Markdown) are English by default and **must go through a message catalog** (i18n keys), so Vietnamese and Japanese can be added later (D-02 NFR-08). Never hard-code user-facing strings. The catalog is `@provex/messages` (`platform/packages/messages/src/locales/<locale>.json`, ADR-M18). [R014]
- Write plain English for non-native readers: @../handbook/00-introduction/06-writing-style.md [R015]
- The handbook must **not** mention the internal reference documents used to design it ("Bản chất…", `Digital_Foundry.pdf`, draft v1.0). State rules directly; cite only external sources and other repo documents. [R016]

## Repo layout
- `platform/apps/` — api (NestJS), worker (Temporal, G1–G8 workflow + GitHub poller), runner (sandbox + OpenHands), cli, dashboard (Preact, served by the api), interceptor (the Interceptor Service behind LiteLLM, ADR-C08)
- `platform/packages/` — core modules, contracts, adapters (git-github, agent-openhands, agent-opencode, model-litellm, evidence-s3, policy-simple, traces-langfuse), agent-kit (helpers for agent adapters only), config (project configuration, ADR-M18), messages (message catalog), secrets, telemetry, api-schemas, workflow-client
- The platform is a modular monolith: keep module boundaries; core must not import adapters directly (use interfaces).
- `platform/deploy/` — docker-compose, OpenBao bootstrap, TLS, backups, `doctor`, `trial`, `github-app`. `platform/tests/` — unit tests; `platform/tests/integration/` — live and database tests, scenarios N1–N6, tasks T01–T10 (D-09). `platform/DEVELOPMENT.md` — tests and live checks.
- `design/` — approved design docs (D-xx) + `README.md` (index, number history) + `QUESTIONS.md`. `handbook/` — process handbook for humans. `handbook/diagrams/` — Mermaid sources + SVG.
- `platform/GETTING-STARTED.md` — human setup guide and the local trial. `platform/deploy/README.md` — deployment and operations.

## Hard rules (always)
- Use only the canonical codes in the codes table (v1.3): phases P1–P6, gates G1–G8, autonomy **L0–L4**, oversight **HITL / HOTL / AUDIT**, risk tiers, PRI-0…3, Stage A/B/C. Never reintroduce old codes (G0–G12, S0–S9, "Level 0–3"). L0–L4 always has the **source** meaning (L0 Assist … L4 High-impact autonomy), never the draft v1.0 meaning. [R024]
- The design follows the codes table. If a design doc and the codes table disagree, the codes table wins; raise it in `design/QUESTIONS.md`. [R025]
- Every table has `tenant_id`; every query filters by tenant. Tenant data only through `PlatformDatabase.forTenant(tenantId)` / `TenantScope`. [R026]
- Every LLM call goes through the LiteLLM gateway with labels: tenant, project, intent_id, run_id, gate, agent, data_class. [R027]
- Agents never hold real provider keys, never push to the default branch, never deploy to production. **The platform never merges**: a person merges at G7. [R028]
- Separation of duties (2+N): the producer (human or agent) never approves its own output; Person B approves G3, G7, G8. Enforce by capabilities (producer agent has no merge tool). Person A and Person B are never the same person (rule M21). [R029]
- Append-only tables (`audit_log`, `gate_decisions`, `run_events`, `cost_records`, `project_ai_record_versions`, `agent_approvals`, the evaluation tables, and any later one; full list in `platform/tests/db/append-only.test.ts`): never add UPDATE/DELETE paths; DB triggers + grants enforce it. They are kept ≥ 2 years and can never be edited or deleted, so they never hold free text or personal/client data: store codes, IDs, hashes, versions and references (for example a link to a GitHub comment) only. Explanations in words stay where they can be edited or deleted (GitHub). Never add a deletion path for the audit log, gate decisions or escalations (FR-44). Audit uses a per-tenant hash chain (RFC 8785 canonical JSON + SHA-256). [R030]
- **Client data and secrets never go into Temporal** (workflow inputs, signals, activity results: IDs and codes only), **logs, run events, audit events or any table**: no key, key ID, token, prompt, diff, plan text, review or comment text, tool argument, path or command. Only single-use OpenBao wrapping tokens travel through Temporal. [R031]
- Evidence retention: default 180 days (configurable, never below 180). Purge deletes SeaweedFS objects only; keep DB rows + hashes; respect holds (`evidence_holds`); log `evidence.purged`. Open or held intents are never purged. [R032]
- Git host, agent, policy engine and model provider are behind interfaces. Do not hard-code one vendor in core logic. [R033]
- No secrets in the repo. All secrets live in OpenBao (Vault-compatible API); processes use AppRole + short-lived tokens, credential files never environment values. Sandboxes never access OpenBao. Never write key shares, root tokens or secret values to files, logs or test output (only exception: the trial stack's encrypted key file, ADR-M76). [R034]
- **Commands that print or take a secret or token run only in the owner's macOS Terminal app**, never through a chat tool or the desktop app's terminal pane (Claude can read it): `openbao:bootstrap init|unseal|root-token`, credentials commands that the owner runs, `pnpm adlc ops bootstrap|token issue` (also as `adlc …`; the hook still refuses the old name `sdlc`, ADR-M100), `pnpm github-app:create`, the live tests with keys. [R035]
- Run Contracts are signed via OpenBao Transit (Ed25519); the signing key never leaves OpenBao. [R036]
- GitHub events are read by polling (GitHub App + API) in v0.1; webhooks come later. Both must feed the same event handler. Users are matched by numeric GitHub account ID only; bots never decide. [R037]
- Object storage: SeaweedFS (S3 API). Cache/rate limit: Valkey. Never MinIO, Redis or Elasticsearch (license/maintenance reasons). Pin every image to an exact version; images we publish or depend on are used by digest. [R038]
- Never run `docker volume prune` or `docker system prune --volumes` on a machine with a dev stack. Never run anything against the owner's dev stack without being asked. [R039]
- Releases, tags, `push: true` image runs and npm publishes are public actions done by Harry. Claude never pushes a tag, creates a release, runs a workflow with `push: true`, publishes to npm or adds an npm token. [R040]
- Target host is a modest internal server: keep concurrent sandboxes configurable (default 1–2); heavy observability stack is an optional Compose profile. [R041]
- Every FR in D-02 gets automated tests matching its acceptance criteria. [R042]

## Rules in other folders
Claude Code reads a folder's `CLAUDE.md` when it opens a file in that folder. Before you change a folder, **or its tests under `platform/tests/`**, read that folder's `CLAUDE.md`. Never break a rule there; the detail is in the linked ADR.
- `platform/packages/core/CLAUDE.md` — workflow and gates, evaluations, evidence, retention, reports, migrations, audit; also for `platform/apps/worker`.
- `platform/apps/runner/CLAUDE.md` — sandbox, agent, model gateway, GitHub tokens; sandbox images.
- `platform/deploy/CLAUDE.md` — OpenBao and TLS, SeaweedFS, backups, `doctor`, `trial`, access proxy, GitHub App; the deployment commands.
- `platform/apps/dashboard/CLAUDE.md` — dashboard, sign-in, sessions and the routes a session may write to.
- `platform/apps/api/CLAUDE.md` — administration and the agent register.
- `platform/apps/cli/CLAUDE.md` — CLI tokens, `adlc plan draft`, the user commands.
- `platform/eval/CLAUDE.md` — the evaluation harness.

## Platform-wide module rules (detail in the linked ADR)
- Secret values are `Redacted`: call `reveal()` only where the value is used, never to log it (ADR-M21). [R077]
- Logging only through the platform logger (codes, flat IDs and counts); spans never hold headers, query strings or SQL parameter values (ADR-M35). Database pools always have error listeners; api and worker import `./telemetry.js` first. The `otel-collector` has no host port, is never a sandbox egress service and is the only holder of the Langfuse project key. [R084]
- The lock file of a release is a release asset, never edited or replaced; a version tag never moves. A package bundled into the CLI must have an allowed licence (`ALLOWED_LICENCES`). A new built image goes into the overlay `docker-compose.images.yml` and `images.sh` together, and into the release workflows when #9 brings them (ADR-M66, ADR-M94). [R089]
- `PLATFORM_VERSION` equals the root `package.json` version. [R090]

## Documentation rules
- Design docs in `design/` are APPROVED. Do not change their meaning silently. If code must differ from a design doc: stop, add the question to `design/QUESTIONS.md`, and wait. Approved changes go in a separate PR with a short ADR. [R091]
- Diagrams D9–D13 mirror Mermaid blocks in design docs: if you change one, update the other, and its SVG in the same PR (`handbook/diagrams/README.md`). The render command stayed in governed-adlc-fw (Python). [R093]
- Handbook split: policies and generic process chapters are written outside Claude Code. **You own** the handbook parts that describe platform behaviour: Ch.13–16 and Ch.18–20 usage sections (CLI, `/approve` commands, config, troubleshooting) and runbooks (e.g. T11 OpenBao). When a task changes user-visible behaviour, update the matching handbook chapter in the same PR. Never edit template T13 or the policy chapters. [R094]
- **Keep this file short** (QUESTIONS #425): a new task adds at most one line to "Commands" and one line per new never/always rule to the matching folder's `CLAUDE.md` (or "Platform-wide module rules"). Its detail goes in its ADR, the deploy README, the runbook or `platform/DEVELOPMENT.md` (tests: one row there per new `pnpm test:*` script, checked by a test). [R096]
- `design/RULES.md` lists every rule of every `CLAUDE.md`, the file it lives in and the check that enforces it: a new rule gets a row and an ID tag (`[R…]`) in the same PR, and a check (lint, test, hook) comes before text (ADR-M84). [R133]

## Commands
Run from the repo root. Node.js 24, pnpm 10 (pinned in `package.json` → `packageManager`; `corepack enable` once). Tooling: `design/ADR-M16-monorepo-tooling.md`.
- `pnpm install` — install all workspace packages (dependency install scripts are blocked unless listed in `pnpm.onlyBuiltDependencies`).
- `pnpm build` — compile every package with TypeScript project references (`tsc -b`), then build the dashboard with Vite (`platform/apps/dashboard/dist/web`).
- `pnpm typecheck` — build + type-check the tests in `platform/tests/`.
- `pnpm lint` — ESLint, type-aware, including module boundaries (`core` never imports adapters; adapters import `@provex/platform-contracts` only).
- `pnpm format` / `pnpm format:check` — Prettier. Never touches `handbook/`, `design/`, Markdown or anything outside the platform.
- `pnpm test` — Vitest (all `platform/**/*.test.ts` except integration tests). One file: `pnpm test platform/tests/workspace/boundaries.test.ts`.
- `pnpm test:*` — every other suite (database, workflow, Compose, runner, agent, pilot, dashboard, live tests): what it needs and where it runs in `platform/DEVELOPMENT.md` §2–§3. Live tests with a real GitHub App or model are run by the owner only, never in CI.
- `pnpm clean` — remove build output.
- `pnpm check:platform` — all of these and the CLI package check. Before a PR: `just check`, which runs it.
- New package: put it under `platform/apps/`, `platform/packages/` or `platform/packages/adapters/` with the `@provex/` scope, and add it to the root `tsconfig.json` references.
- Deployment (Compose, OpenBao, backups, `doctor`, `trial`, `github-app:create`): commands in `platform/deploy/CLAUDE.md`. User CLI (`adlc …`): `platform/apps/cli/CLAUDE.md`. Sandbox images: `platform/apps/runner/CLAUDE.md`. Evaluation harness (`pnpm eval`): `platform/eval/CLAUDE.md`.
- Database (ADR-M09): `pnpm db:migrate` / `pnpm db:status` (`SDLC_DB_MIGRATION_URL`, owner role `platform`; processes connect as `platform_app`).
- Dev mode without Compose: `pnpm api:start`, `pnpm worker:start` (ADR-M26, ADR-M27; refused with `NODE_ENV=production`).
- Operator commands on the server: `pnpm adlc ops bootstrap|token|audit verify|tenant-admin|role|ai-record|agent|run kill|retention report|client-data-deletion|eval start` (`SDLC_DB_URL`, actor `system`; ADR-M26, ADR-M37; deploy README "Fresh deployment" step 8). A token is printed once: owner's terminal only.
- Claude Code hook (W01, ADR-M84 §2.3): `.claude/settings.json` runs `platform/tools/claude-hooks/guard-bash.mjs` before every Bash call and refuses the commands this file forbids for Claude (rule IDs in `design/RULES.md`); never weaken or bypass it. [R132]
- CI: the job `ts` of `.github/workflows/ci.yml` runs `pnpm check`. Suites that need Docker or a database run by hand (`platform/DEVELOPMENT.md` §2).

## Current constraints
- Conflicts with `main` on a branch under review: merge `origin/main` into the branch. Never rebase or force-push it. [R125]
- Development uses throw-away OpenBao keys only. The real OpenBao initialisation on the internal server waits until the three key holders are named and the company CA's certificate is issued (QUESTIONS #20, task A10 PR 3; runbook T11 §3c) (remove this line when both are done). [R127]

## Decisions (see design/D-02 section 11)
- Q1 first agent: OpenHands · Q2 first Git host: GitHub (GitLab later, same interface) · Q3 language: TypeScript (Node.js) · Q5 repo language: English
- Secret manager: OpenBao (MPL-2.0, Vault-compatible API) · Host: internal server, modest spec
- G7 self-approval rule: intent creator cannot approve G7 · GitHub events: polling in v0.1 (ADR-M11) · SeaweedFS + Valkey (ADR-M12) · Evidence retention 180 days
- Q4 pilot repo: A → C → B. Step A = sample repo `pilot-order-inventory` (Vue + NestJS + PostgreSQL), spec: `design/D-09-sample-pilot-repo.md`
