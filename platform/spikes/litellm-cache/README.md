# Spike 1: the engine's prompt cache through LiteLLM

Throw-away code for issue #110. The question, the thresholds and the result are in
[the plan](../../../design/spikes/spike-1-litellm-cache.md); this file says how to run it.

```text
driver (Rust, the engine's ClaudeApi) → recorder :4200 ─┬─ a ─────────────────────→ Claude API
                                                        ├─ b → LiteLLM :4201 ─────→ Claude API
                                                        └─ c → LiteLLM :4202 ─────→ Claude API
                                                                 └→ guardrail :4204
```

Everything listens on loopback. LiteLLM runs in its own Compose project,
`provex-spike-litellm-cache`, without a volume, and is removed at the end of a run.

| File | What |
| --- | --- |
| `engine/crates/aegis-provider/examples/litellm_cache.rs` | Driver: the scripted conversations |
| `src/servers.ts` | Recorder, fake upstream, fake guardrail |
| `src/stack.ts` | LiteLLM, keys, stored costs, the variants below |
| `src/compare.ts`, `src/analyze.ts` | The thresholds T1 to T9 and S5; tests in `platform/tests/spikes/` |
| `src/phase1.ts` | Phase 1: free, fake upstream |
| `src/live.ts`, `src/plans.ts`, `live.sh` | Phases 0 and 2: real API |

## Phase 1, free

From this folder, after `pnpm exec tsc -b platform/spikes/litellm-cache` at the root:

```bash
node dist/phase1.js base
```

It takes about 40 seconds and writes `results/phase1-<variant>.json`. The variants are the fix steps of
section 7 of the plan:

| Variant | What changes |
| --- | --- |
| `base` | Nothing: the image and configuration of section 4 |
| `step1-config` | The guardrail gets tool results only (`scan_only_tool_results`) |
| `step2-breakpoint` | The recorder places BP4 on the last block |
| `step3-newest` | LiteLLM v1.116.0, the newest stable release on 2027-01-01 |

## Phases 0 and 2, real API

**A person runs these, in the macOS Terminal app**, never through an agent or the desktop app's
terminal pane (R035). The script asks for the key without showing it. While it runs, the key is in the
environment of the LiteLLM containers: do not run `docker inspect` on them.

```bash
./live.sh phase0
```

```bash
./live.sh phase2
```

`./live.sh rerun S1` repeats one scenario on all its branches. The driver stops when all files in
`results/live/` together reach 10 USD, so do not delete any between runs.

Ctrl-C, or closing the window, ends the spending, keeps the results so far and removes the containers.
These need no key:

| Command | What |
| --- | --- |
| `node dist/live.js cleanup` | Removes the containers when a run could not, for example after `kill -9` |
| `node dist/live.js analyze phase2-1` | Judges the files of that run again |
| `node dist/live.js rehearse phase2` | Walks the same path with a fake key and upstream. Its cache numbers mean nothing |

## Results

`results/` holds numbers, codes and message ids: no key, prompt, answer or error message.
