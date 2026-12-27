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
| `design/` | both | | | ADR-Mxx kept; aegis ADR 00xx → ADR-Exx |
| `deploy/` | both | | | |
| `eval/` | both | | | |

The source repositories take bug fixes and security patches only (ADR-C01 section 6). Areas that are
also frozen in this monorepo: ADR-C01 section 4.
