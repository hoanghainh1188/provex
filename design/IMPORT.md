# Import plan (M0)

ADR-C01 D5: a new monorepo, no commit history carried over. The source repositories are archived
after the import, and each imported area records its source commit here.

| Area | From | Source commit | PR | Notes |
|---|---|---|---|---|
| `contracts/` | new | — | #1 | Run Contract v6, Run Event v1 |
| `platform/` | governed-adlc-fw `platform/` | | | Rename `@sdlc/*` → `@provex/*` |
| `engine/` | aegis-code `crates/` | | | Rename `aegis-*` crates → `provex-*` when touched |
| `handbook/` | governed-adlc-fw `handbook/` | | | CC BY 4.0 |
| `design/` | both | | | ADR-Mxx kept; aegis ADR 00xx → ADR-Exx |
| `deploy/` | both | | | |
| `eval/` | both | | | |

Frozen in the source repositories from the day of the import: see ADR-C01 section 4.
