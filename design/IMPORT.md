# Import plan (M0)

ADR-C01 D5: a new monorepo, no commit history carried over. The source repositories stay
public in maintenance mode after the import (archiving is reviewed at exit M1, #18), and each
imported area records its source commit here.

| Area | From | Source commit | Issue / PR | Notes |
|---|---|---|---|---|
| `contracts/` | new | — | #1 | Run Contract v6, Run Event v1 |
| `platform/` | governed-adlc-fw `platform/` and the root files it needs | [`607eaf8`](https://github.com/hoanghainh1188/governed-adlc-fw/commit/607eaf805051e49f4103a18478e79f2c29e1b0f1) (tag `provex-import-m0`) | #4 | Rename `@sdlc/*` → `@provex/*`. Details: [Platform](#platform) |
| `engine/` | aegis-code `crates/` and what the crates read | [`8062927`](https://github.com/hoanghainh1188/aegis-code/commit/80629273dba2afde07c74c56c894c0fcc380a475) (tag `v0.20.1`) | #5 | Rename `aegis-*` crates → `provex-*` when touched. Details: [Engine](#engine) |
| `handbook/` | governed-adlc-fw `handbook/` | [`607eaf8`](https://github.com/hoanghainh1188/governed-adlc-fw/commit/607eaf805051e49f4103a18478e79f2c29e1b0f1) (tag `provex-import-m0`) | #4 | CC BY 4.0 |
| `handbook/diagrams/` | governed-adlc-fw `diagrams/` | [`607eaf8`](https://github.com/hoanghainh1188/governed-adlc-fw/commit/607eaf805051e49f4103a18478e79f2c29e1b0f1) (tag `provex-import-m0`) | #4 | Under `handbook/`, so it keeps its license, CC BY 4.0. The handbook and `design/` both link to it |
| `design/ADR-E*` | aegis-code `docs/adr/` | [`8062927`](https://github.com/hoanghainh1188/aegis-code/commit/80629273dba2afde07c74c56c894c0fcc380a475) (tag `v0.20.1`) | #5 | Mapping: [ADR numbers](#adr-numbers) |
| `design/`: `ADR-M*`, `D-*` and the rest | governed-adlc-fw `design/` | [`607eaf8`](https://github.com/hoanghainh1188/governed-adlc-fw/commit/607eaf805051e49f4103a18478e79f2c29e1b0f1) (tag `provex-import-m0`) | #4 | All file names kept: code and ADRs cite them |
| `deploy/presets/` | aegis-code `deploy/presets/` | [`8062927`](https://github.com/hoanghainh1188/aegis-code/commit/80629273dba2afde07c74c56c894c0fcc380a475) (tag `v0.20.1`) | #5 | The engine's tests load every preset |
| `deploy/` (rest) | both | | | aegis-code: #9 decides. governed-adlc-fw: stays in `platform/deploy/` with #4, for the same reason as `platform/eval/` |
| `eval/` | aegis-code `eval/` | [`8062927`](https://github.com/hoanghainh1188/aegis-code/commit/80629273dba2afde07c74c56c894c0fcc380a475) (tag `v0.20.1`) | #5 | Upstream issue text: [Third-party material](#third-party-material) |
| `eval/` (rest) | governed-adlc-fw `platform/eval/` | | | Stays in `platform/eval/` with #4: a workspace package that its tests and scripts read by path |

The source repositories take bug fixes and security patches only (ADR-C01 section 6). Areas that are
also frozen in this monorepo: ADR-C01 section 4.

## Maintenance mode of the source repositories

Announced on 2026-12-31 (#12): each README starts with a notice that development continues here, and
the "New issue" page sends feature requests here. Neither repository is archived (#18).

| Repository | Commit with the notice | Import commit | Merged between the two |
|---|---|---|---|
| governed-adlc-fw | [`c34529c`](https://github.com/hoanghainh1188/governed-adlc-fw/commit/c34529cab8b5f86253de094b5b8e31fa92bcde5e) (hoanghainh1188/governed-adlc-fw#611) | `607eaf8` | `vite` 8.3.7 for CVE-2026-140097 (hoanghainh1188/governed-adlc-fw#612). Already the version here |
| aegis-code | [`dbb68c7`](https://github.com/hoanghainh1188/aegis-code/commit/dbb68c7ea8f7f11e4323fff5a3d9da6389e5c250) (hoanghainh1188/aegis-code#924) | `8062927` | Nine calls rewritten for clippy of Rust 1.101 (hoanghainh1188/aegis-code#925), no change of behavior. Not ported: `rust-toolchain.toml` pins 1.97 here |

- Of the 40 open issues, 27 moved here (#81 to #107), each with a link to where it came from. GitHub
  redirects the old links. The other 13 were closed there with the reason.
- Private vulnerability reporting is on in both.

## Engine

Every file was copied byte for byte in one commit and adapted in the next ones, so the pull request
shows the two apart.

| Here | In aegis-code | Why there |
|---|---|---|
| `engine/crates/`, `config/`, `policies/`, `profiles/`, `prompts/`, `docker/`, `tests/`, `docs/runbook/` (all under `engine/`) | the same path without `engine/` | The crates embed or test these files by a path relative to their own; error messages name the runbooks |
| `engine/scripts/check-test-targets.sh` | `scripts/` | Every integration test file is compiled |
| `scripts/trial/` (#30) | the same | The local trial of the engine in `standalone`. Not under `engine/`, because its mock GitHub is TypeScript |
| `engine/docs/local-trial.md` (#30) | `docs/` | The walkthrough of the trial, next to the runbooks it links to |
| `.sqlx/` | `.sqlx/` | sqlx reads its query cache from the workspace root |
| `Cargo.toml`, `Cargo.lock`, `deny.toml` | the same | Merged. aegis-code's locked versions win, so the engine runs on what it was tested with: 30 of the 112 packages provex had locked moved down to them (for example tokio 1.55.0 → 1.53.3). Only `regex`, `regex-automata`, `regex-syntax`, `toml_datetime` and `toml_parser` moved up a patch version, which provex needs |

- Crate versions are the workspace's `0.0.0` until the first release (#9), not aegis-code's 0.20.1.
- `#N` in an imported file is an issue of aegis-code. `ADR 00NN` in code and comments is ADR-ENN.
- In an imported comment or runbook, `docs/...` (except `docs/runbook/`), `scripts/...` (except
  `scripts/check-test-targets.sh` and `scripts/trial/`) and `deploy/...` (except `deploy/presets/`) are paths in aegis-code.

Not imported, still in aegis-code at the same tag:

| What | Where it goes |
|---|---|
| `scripts/eval/*.py`, `scripts/{gate-bench,kpi-bench,gvisor,vector-bench}/` | Stays there: Python (ADR-C01 D2) and one-off measurements |
| `docker/server/`, `deploy/` except the presets | #9 decides. This is the installation on a server, which pulls the released images of aegis-code; the local trial builds from source and uses none of it |
| `docker/ci-runner/`, `scripts/release/`, `npm/`, `release-please` files | #9 decides |
| CI jobs `helm`, `alerts`, `compose` | With `deploy/` (#9) |
| CI job `deny` | #7. Until then only `just deny`, by hand. #7 also has to check `engine/policies/deny.toml`, which fails on this workspace as it is: provex's `typify` brings in `version-ranges` (MPL-2.0) |
| CI jobs `coverage`, `sqlx-prepare`, `iac-images` | Not ported. Without `sqlx-prepare`, a migration that no longer matches `.sqlx/` is caught only if a test runs that query |
| The rest of `docs/`, `assets/` | Links point to the tag |

### Local trial

From the same source commit as the engine, `8062927` (tag `v0.20.1`). What changed in
`scripts/trial/` after the copy (#30):

- `fake_github.py` is now TypeScript, `scripts/trial/fake-github/` (ADR-C01 D2). Node 24 runs it as it
  is, so the trial needs no `pnpm install`. The answers are the same, except: a malformed request gets
  400 or 404 instead of a dropped connection, a branch that was not pushed has an empty `sha`, and the
  merge request page colors its diff.
- The Python lines in `send-review.sh` and `send-gitlab-review.sh` are now Node.
- `AEGIS_TRIAL_PG_PORT` chooses the port of PostgreSQL when 5433 is taken.
- `up.sh` uses `engine/docker/go` and `engine/config/pricing.toml`, checks for Node 24, and publishes
  PostgreSQL and the mock SSO on 127.0.0.1 only; before, other machines could reach them.
- The image `python:3.12-alpine` stays: it runs `engine/docker/egress/egress.py` until #28.

`pnpm check:trial` (part of `just check`) tests the mock and the paths in the scripts and the
walkthrough. It does not run the trial, which needs Docker and a model.

### ADR numbers

aegis-code's ADR 00NN is ADR-ENN here. Only the numbers and the links changed.

| aegis-code | Here | Title |
|---|---|---|
| ADR 0001 | [ADR-E01](ADR-E01-platform-in-rust.md) | Platform Implementation in Rust with Custom Agent Loop |
| ADR 0002 | [ADR-E02](ADR-E02-full-platform-mvp-as-checkpoint.md) | Full Platform Vision with MVP/PoC as KPI Evaluation Milestone |
| ADR 0003 | [ADR-E03](ADR-E03-platform-service-architecture.md) | Platform Service Architecture (Phase 2) |
| ADR 0004 | [ADR-E04](ADR-E04-multi-language-profiles.md) | Multi-Language Target Repositories via Language Profiles |
| ADR 0005 | [ADR-E05](ADR-E05-kpi-thresholds-after-phase-1.md) | Finalized KPI Thresholds After Phase 1 Evaluation |
| ADR 0006 | [ADR-E06](ADR-E06-developer-client.md) | Developer CLI: `aegis` |
| ADR 0007 | [ADR-E07](ADR-E07-on-premise-deployment.md) | On-Premise Self-Hosted Deployment |
| ADR 0008 | [ADR-E08](ADR-E08-gate-sandbox-on-kubernetes.md) | Gate Verification Sandboxes on Kubernetes |
| ADR 0009 | [ADR-E09](ADR-E09-prompt-injection-threat-model.md) | Prompt Injection Threat Model |
| ADR 0010 | [ADR-E10](ADR-E10-docker-socket-proxy.md) | A Filtering Proxy Between aegis and the Docker Daemon |
| ADR 0011 | [ADR-E11](ADR-E11-ams-direction.md) | Application Maintenance Services (AMS): Phase 3 Readiness and Phase 4 Enterprise Scale |
| ADR 0012 | [ADR-E12](ADR-E12-triage-and-diagnostic-lane.md) | L1/L2 Triage and Non-Code Diagnostic Lane |
| ADR 0013 | [ADR-E13](ADR-E13-ephemeral-database-sidecars.md) | Ephemeral Database Sidecars in Gate Sandbox |
| ADR 0014 | [ADR-E14](ADR-E14-per-language-call-cap.md) | Per-Language Default Call Cap, 80 for Rust |
| ADR 0015 | [ADR-E15](ADR-E15-cve-remediation-lane.md) | CVE Remediation Lane: the Platform Upgrades, the Agent Adapts |
| ADR 0016 | [ADR-E16](ADR-E16-platform-bias-scope-and-measurement.md) | Platform Bias Scope, Instrumentation, and Measurement (WORTH – R) |
| ADR 0017 | [ADR-E17](ADR-E17-github-app.md) | GitHub App: One Installation Instead of a Bot, a Fork and Tokens per Repo |
| ADR 0018 | [ADR-E18](ADR-E18-multi-provider-and-residency-failover.md) | Multi-Provider LLM Abstraction and Residency-Safe Failover |
| ADR 0019 | [ADR-E19](ADR-E19-feature-lane.md) | Spec-Driven Hierarchical Feature Lane (Small & Large Features) |
| ADR 0020 | [ADR-E20](ADR-E20-upgrade-lane-and-cross-repo-campaigns.md) | Upgrade Lane and Cross-Repo Maintenance Campaigns (GO / NO-GO) |
| ADR 0021 | [ADR-E21](ADR-E21-iac-maintenance-profile.md) | Infrastructure as Code (OpenTofu/Terraform & Helm) Maintenance Profile (GO / NO-GO) |
| ADR 0022 | [ADR-E22](ADR-E22-data-pipeline-maintenance.md) | Data Pipeline Maintenance (dbt, Airflow) (GO / NO-GO) |
| ADR 0023 | [ADR-E23](ADR-E23-sandbox-backends-and-kubernetes-pods.md) | Sandbox Backends, and Gate Steps as Kubernetes Pods |

## Platform

Every file was copied byte for byte in one commit and adapted in the next ones, as for the engine.

| Here | In governed-adlc-fw | Why there |
|---|---|---|
| `platform/` | `platform/`, without `spikes/` | Same path, so relative paths in scripts, Compose files and tests stay valid |
| `.npmrc`, `tsconfig.json`, `tsconfig.base.json`, `eslint.config.mjs`, `vitest.config.ts`, `vitest.integration.config.ts`, `.prettierrc.json`, `.prettierignore` | the same, at the root | They work on paths from the repository root |
| `package.json` scripts (`trial:up`, `test:*`, …), `pnpm-workspace.yaml`, `pnpm-lock.yaml` | the same, at the root | Merged. pnpm moves up to governed-adlc-fw's 10.34.5. The root package is no longer `"type": "module"`: the platform's tests and tools are CommonJS |
| `platform/TRIAL.md` | `TRIAL.md` | The guide of the local trial |
| `platform/CLAUDE.md` | `CLAUDE.md` | Its rules for the platform (IDs `Rnnn` in `design/RULES.md`). Its workflow, branch and release rules are replaced by the root `CLAUDE.md` |
| `.claude/settings.json`: a `PreToolUse` hook | the same | Runs `platform/tools/claude-hooks/guard-bash.mjs`, which refuses commands these rules forbid. It only blocks; it allows nothing new. It covers the whole repository, so `git rebase` is refused for engine work too |
| `.github/ISSUE_TEMPLATE/bug_report.yml`, `trial-report.yml` | the same | `platform/TRIAL.md` and `adlc trial report` name them |

Renamed or relicensed, and nothing else changed in the frozen areas (ADR-C01 section 4):

- `@sdlc/<name>` → `@provex/<name>`, except `@sdlc/contracts` → `@provex/platform-contracts`:
  `@provex/contracts` is the contract between platform and engine (`contracts/`). The package holds
  the platform's internal types and Run Contract v5, so the two are not merged here.
- `MIT` → `Apache-2.0` in package manifests and image labels; the eight manifests of `platform/deploy/` that named no license now name it.
- Kept: the `SDLC_*` variables, the `sdlc-*` images, Compose projects and volumes, and the command
  `adlc`. A new name would break running stacks; #9 decides the names that are published.
- Kept as they are, because they are records: `@sdlc/*` in the design documents (except `design/RULES.md`), and in three migrations, whose SHA-256 is locked.
- `PLATFORM_VERSION` 0.18.0 → 0.0.0, the version of this repository until its first release (#9).
- `adlc lesson issue` opens its issue in this repository: the handbook lives here now.
- Kept until #9: the image registry, the release download address and the npm metadata of governed-adlc-fw (`images.sh`, `verify-images.sh`, `platform/apps/cli/npm/`). A release tag here without that change would look for the images in the wrong place.
- Links to files that stayed in governed-adlc-fw point to the tag. The register `design/RULES.md` marks the rules that no longer apply.

`#N` in an imported file is an issue of governed-adlc-fw, or a question of `design/QUESTIONS.md`.

Not imported, still in governed-adlc-fw at the same tag:

| What | Where it goes |
|---|---|
| `platform/spikes/` | Stays there: one-off measurements, some in Python (ADR-C01 D2). Links point to the tag |
| `scripts/*.py` | Stays there: Python. The backlog (`design/D-08-*`) is now a record; new work is a GitHub issue. The diagrams have no render command here; a test still checks that each SVG matches its source |
| `release*.yml`, `npm-publish.yml`, `RELEASING.md`, `platform/tools/release/` (except `verify-images.sh`, which `pnpm images verify` runs), `CHANGELOG.md`, and their tests | #9 decides. Until then `pnpm test:upgrade` cannot run: it needs release tags and the changelog |
| `.trivyignore` | #9: its two entries are findings in the release images, which nothing here builds or scans yet. The rest of the CI job `scan` is in `.github/workflows/scan.yml` (#7) |
| Dependabot for the Compose images of `platform/deploy/` (monthly, no major versions, ClickHouse on its LTS line, Temporal grouped) | #48: an image update needs the `compose` job to test it. Until then nobody proposes updates of these images |
| `.nvmrc`, `.editorconfig`, Prettier on `.github/` | Stays there. `engines` and `.npmrc` enforce Node 24; the other two would also change how the engine's files are edited |
| CI jobs with services or Docker (`compose`, `db`, `sandbox-image`, `trial-up`, …) | #48. The `pnpm test:*` commands are here and run by hand |
| `_review/`, `assets/`, `README.md`, `ROADMAP.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` | Stays there |

## Licenses

Rule (ADR-C01 section 6): Apache-2.0 for everything except `handbook/` (CC BY 4.0).
`pnpm check:licenses` (part of `just check`) fails on a missing license file, or on a
package manifest or container image label that names another license.

Authorship, checked on 2026-12-27 for #6. This is a record, not legal advice.

| Source | Checked at | License there | Commit authors |
|---|---|---|---|
| governed-adlc-fw | `a523e9a` | MIT; `handbook/`, `design/`, `diagrams/` CC BY 4.0 | Harry Nguyen 431, Claude 8, dependabot 8 |
| governed-adlc-fw | `607eaf8` (one commit later, for #4) | the same | Harry Nguyen 431, Claude 8, dependabot 9 |
| aegis-code | `0991441` | Apache-2.0 | Harry Nguyen 488 |
| aegis-code | `8062927` (one release commit later, for #5) | Apache-2.0 | Harry Nguyen 489 |

- Harry is the only human author, also in the pull request authors and the `Co-Authored-By`
  trailers (the others there are AI tools and bots). Harry confirmed being the sole copyright holder.
  So the imported parts of governed-adlc-fw are relicensed without other consent, and no MIT
  notice has to be kept. The dependabot commits only change dependency versions.
- Copies already published in governed-adlc-fw stay under MIT and CC BY 4.0.
- An import from a later commit checks the authors of the new commits first.

### Third-party material

Keeps its own license. Copy the license file with it in the import PR. `pnpm check:licenses` reads
this table and skips the paths in it, so list a third-party package here instead of changing its
license. A folder ends with `/`.

| Path | License | Notes |
|---|---|---|
| `engine/crates/aegis-web/static/htmx-2.0.11.min.js` | 0BSD | `htmx-LICENSE.txt` |
| `engine/crates/aegis-web/static/fonts/` | OFL-1.1 | Be Vietnam Pro, Bricolage Grotesque; `OFL-*.txt`. Keep the files unmodified; neither font declares a Reserved Font Name |
| `eval/issues/` | None given: the titles belong to their authors | Titles of 57 public issues, with `repo`, `issue` and `url`. Their descriptions are not shipped: below |
| `eval/candidates/` | None given: the text belongs to its authors | Titles of public issues, with `repo` and `url` |

#### Upstream issue text

`eval/` uses issues of typst, scrapy, zod, gin, gson, detekt, Polly, NSubstitute and
StackExchange.Redis. Decided on 2026-12-28 (#29): their descriptions are **fetched at run time**, not
shipped. This is a record, not legal advice.

- Why: the text has no license that lets us redistribute it. Attribution alone does not give one.
- `body_sha256` in each `eval/issues/*.toml` pins the text the set was verified with, so every run
  still gets the same input. `pnpm eval:fetch` fetches it and fails on an issue that was edited or
  deleted; `eval/README.md` says what to do then. On the day of the decision all 57 still matched.
- Cost, accepted: an issue whose author edits or deletes it can no longer be run by someone who has
  not fetched it before.
- Titles stay, with the link: they are short, and they name the issue in reports.
- The engine part of the eval harness is frozen (ADR-C01 section 4). Harry allowed one exception
  here: the engine refuses an issue whose text was not fetched, instead of running it without.
- aegis-code does the same since hoanghainh1188/aegis-code#924 (#12), with
  `node scripts/eval/fetch-issues.mjs`. Its history and its tags up to `v0.20.1` still have the text.

#### Removing the text from the history

Done on 2026-12-31 (#20). The text was in every commit of `main` from #31 until #29. GitHub keeps the
old commits of a repository in the refs of its pull requests, and only its Support can remove those,
for sensitive data only. So the history was rewritten with git-filter-repo, without the `body` lines
of `eval/issues/*.toml`, and pushed to a new repository named `provex`, which then became public. The
old one is `provex-archive`: private and read-only.

- The files of `main` stayed the same; every commit hash changed. A hash of this repository written
  before that day, such as `bf88772`, exists in the archive only.
- The issues kept their numbers, so `#N` still names the same thing. The pull requests up to #69 are
  closed placeholders; their text and reviews are in the archive.
- Links to workflow runs in the moved issues do not work: the runs are in the archive.
- A clone made before that day still has the text. **Never push from one to `provex`.**
- The steps and the script that moved the issues are in the history of this file (#68).
