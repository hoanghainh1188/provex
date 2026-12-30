---
name: provex-task
description: Take one GitHub issue of the provex repository from acceptance criteria to an open pull request, following the repository's workflow (ADR first, tests first, just check, independent review). Usage /provex-task <issue number>.
disable-model-invocation: true
---

Work on issue #$ARGUMENTS of this repository. Follow every step in order. Stop and ask the person
when a step says so; never skip a step to save time.

## 1. Read and frame

- `gh issue view $ARGUMENTS --comments`. Read the issue, its area label, milestone and references.
- Read `CLAUDE.md`, and the parts of `design/SPEC-platform.md` and `design/ADR-*.md` the issue
  points to. For a contract change, read `contracts/README.md` in full.
- If there is no issue number, the issue is closed, or it has no checkable acceptance criteria:
  stop. Propose acceptance criteria in chat and wait for the person.

## 2. Clarify

- List what is unclear or could be read two ways. Ask at most 3 questions, then wait.
- If the issue is clear, say so in one line and go on.

## 3. Decide before coding

- If the work makes a decision that is not already in an ADR or the spec (a new dependency, a
  new interface, a change to a contract, a security boundary), write `design/ADR-Cxx-<slug>.md`
  first (next free number; status Proposed) and show it to the person before writing code.
- If the work changes a decision that is already in an ADR, follow "Changing an accepted ADR" in
  `CLAUDE.md` (Working style): a new ADR that supersedes it, or an amendment in place. Show that to
  the person before writing code too.

## 4. Branch

- `git switch main && git pull --ff-only`, then `git switch -c <type>/<issue>-<slug>`, type one of
  feat, fix, docs, chore (CLAUDE.md).

## 5. Tests first, then code

- Write the failing test(s) that prove each acceptance criterion. Run them and show they fail
  for the right reason.
- Write the smallest code that makes them pass. Respect the hard rules in `CLAUDE.md` (Rust only
  under `engine/`, contracts as the only interface, no free text in Run Event payloads).
- For an external library or API, look up its current docs (Context7) instead of recalling it.
- Commit in small steps with Conventional Commit messages that name the issue, e.g.
  `feat(contracts): add I13 invariant (#12)`.

## 6. Check

- Run `just check`. It must be green. Do not weaken a test, a lint rule or a fixture to make it
  pass; if one is wrong, say why and ask.

## 7. Independent review

- Start a subagent that has not seen this work. Give it only: the issue text, the acceptance
  criteria, `CLAUDE.md`, and the output of `git diff main...HEAD`. Ask it to report bugs, missed
  acceptance criteria, contract or security rule violations, and missing tests, each with file and
  line. Fix what it finds, or explain in the PR why a finding does not apply.
- Run `just check` again after fixes.

## 8. Pull request

- Push the branch (the person approves the push).
- `gh pr create` with: title in Conventional Commit form; body with `Closes #$ARGUMENTS`, what
  and why, how each acceptance criterion is proven (test names or commands), the review findings
  and what was done about them, and the checked PR template list.
- Never merge. The person merges after reading the PR.

## 9. Report

Before the message: if the issue this pull request closes tracks a line of an ADR checklist (e.g.
ADR-C01 §8), tick that line in the same pull request: commit, run `just check`, push (the person
approves the push). The issues that track a line are the first list of issue numbers in
parentheses, e.g. `(#4, #5, #30)`; tick only when the others in that list are closed. Issues the
line only mentions elsewhere do not count. A tick alone needs no amendment entry in the ADR.

End with one short message: the PR link, what is left out (if anything), and any follow-up issue
to open.
