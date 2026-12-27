# Import plan (M0)

ADR-C01 D5: a new monorepo, no commit history carried over. The source repositories stay
public in maintenance mode after the import (archiving is reviewed at exit M1, #18), and each
imported area records its source commit here.

| Area | From | Source commit | PR | Notes |
|---|---|---|---|---|
| `contracts/` | new | — | #1 | Run Contract v6, Run Event v1 |
| `platform/` | governed-adlc-fw `platform/` | | | Rename `@sdlc/*` → `@provex/*` |
| `engine/` | aegis-code `crates/` | | | Rename `aegis-*` crates → `provex-*` when touched |
| `handbook/` | governed-adlc-fw `handbook/` | | | CC BY 4.0 |
| `diagrams/` (undecided) | governed-adlc-fw `diagrams/` | | | CC BY 4.0 there; the handbook and `design/` both link to it. Decide the place in #4: under `handbook/` it stays CC BY 4.0, elsewhere it becomes Apache-2.0 |
| `design/` | both | | | ADR-Mxx kept; aegis ADR 00xx → ADR-Exx |
| `deploy/` | both | | | |
| `eval/` | both | | | |

The source repositories take bug fixes and security patches only (ADR-C01 section 6). Areas that are
also frozen in this monorepo: ADR-C01 section 4.

## Licenses

Rule (ADR-C01 section 6): Apache-2.0 for everything except `handbook/` (CC BY 4.0).
`pnpm check:licenses` (part of `just check`) fails on a missing license file, or on a
package manifest or container image label that names another license.

Authorship, checked on 2026-12-27 for #6. This is a record, not legal advice.

| Source | Checked at | License there | Commit authors |
|---|---|---|---|
| governed-adlc-fw | `a523e9a` | MIT; `handbook/`, `design/`, `diagrams/` CC BY 4.0 | Harry Nguyen 431, Claude 8, dependabot 8 |
| aegis-code | `0991441` | Apache-2.0 | Harry Nguyen 488 |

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

Undecided: `eval/` in aegis-code quotes issue text from upstream projects (typst, scrapy, zod, gin
and others). It belongs to its authors. Decide before the import PR (#5) whether to ship it or
fetch it.
