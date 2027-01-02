# ProvEx contracts

The only interface between the Control plane (TypeScript) and the Execution engine (Rust).
ADR-C01 D3: no side reads the other's database; everything crosses here.

| File | What it is | Direction |
|---|---|---|
| `schema/common.schema.json` | Shared formats (IDs, hashes, USD, enums) | — |
| `schema/run-contract.v6.schema.json` | Run Contract, schema 6; envelope in `$defs/envelope` | Control → Engine |
| `schema/run-event.v1.schema.json` | Run Event, schema 1, 21 types | Engine, gateways → Control |
| `schema/engine-api.v1.schema.json` | Engine API, version 1: the bodies of the calls (section 7) | Runner ↔ Engine |
| `fixtures/valid`, `fixtures/invalid` | Shared test cases; both sides must agree on every one | — |
| `fixtures/signed` | An envelope the platform's own code built and signed with a key for tests only, and its public key. The platform's test writes it; the engine's test must accept it (ADR-C06 D6) | Control → Engine |
| `fixtures/fingerprint` | Sets of `fingerprint_components` and the fingerprint each one must give (I3). The platform's issuing code and the engine's check both compute every one (ADR-C07 D7) | — |
| `fixtures/planned-files` | Patterns of `planned_files`, and whether each matches a file on the platform (G5) and in the engine's gate. The engine may be stricter, never looser (ADR-C05 D5) | — |
| `src/` | The parse functions of `@provex/contracts`: schema + invariants | — |
| `scripts/check.mjs` | Runs every fixture through the parse functions | — |
| `parity/` | Compares the TypeScript and the Rust parser | — |
| `generated/types.d.ts` | TypeScript types, exported by `@provex/contracts` | — |
| `generated/codegen.schema.json` | What the type generators read (ADR-C02). Never validate with it | — |

The Rust types, parser and invariants are in `engine/crates/provex-contract`.

After a change to `schema/`, run `just gen-contracts` and commit the result; `just check` fails when
the generated files are stale.

### Reading a document

The types describe the shape only, so never cast JSON to them. At the boundary, read every document
with these functions and nothing else. They check `schema/`, then the invariants of sections 4 and 7.

| Document | TypeScript (`@provex/contracts`) | Rust (`provex-contract`) |
|---|---|---|
| Run Contract | `parseContract` | `parse_contract` |
| Contract with its signature | `parseEnvelope` | `parse_envelope` |
| Run Event | `parseEvent` | `parse_event` |
| Engine API: input of the run | `parseStartRequest` | `parse_start_request` |
| Engine API: poll and its answer | `parsePollRequest`, `parsePollResponse` | `parse_poll_request`, `parse_poll_response` |
| Engine API: result of a step | `parseStepResult` | `parse_step_result` |
| Engine API: order to stop | `parseStopRequest` | `parse_stop_request` |
| Engine API: result of the run | `parseRunResult` | `parse_run_result` |

They take the JSON text or its bytes. A refused document gives a `ParseError` (thrown in TypeScript,
returned in Rust) that says why: not JSON, too large (Engine API only), the schema path and keyword, or the code of the
invariant. It never holds content of the document, so it is safe to log. Both sides agree on the
verdict and the invariant code. The path and keyword may differ, so do not match them across sides.
The functions do not verify the signature, nor whether the contract is valid now.

Never change a parsed document: it would no longer be what was checked. In TypeScript the result is
frozen, so a change throws. To change a document, build a new one and parse that.

`just check-parity` gives every fixture and 500 random documents to both parsers and fails when the
verdicts differ. After a change to a parser or an invariant, also run more by hand with a new seed:
`just parity 30000 7`.

## 1. Why schema 6, not 4

governed-adlc-fw already issues schemas 3, 4 (`repo_path`) and 5 (`memory`). Schema 6 continues
that line so a stored contract never has an ambiguous number. `schema_version` is an integer and
acts as the major version. During the move to ProvEx the runner accepts **6** for the engine, and
**3, 4 and 5** for OpenHands and OpenCode until they are moved to 6 (ADR-C06 D2). The engine accepts
6 only. Both refuse any other version with `schema_unsupported`.

## 2. What changed from schema 5

| Schema 5 | Schema 6 | Why |
|---|---|---|
| `agent_id`, `agent_version`, `agent_adapter`, `instructions_sha256`, `root_instructions_sha256` at top level | Grouped in `agent`, with `fingerprint` and `fingerprint_components` | Engine recomputes the fingerprint; eval results are tied to it |
| `agent_adapter`: openhands, opencode | `agent.adapter` adds `provex-engine` | The Rust engine becomes a first-class runtime |
| — | `agent.trust_tier` | first_party / internal_verified / experimental |
| `autonomy_level`: L1, L2 | `governance`: risk tier, environment, data class, policy hash, one mode per action | Autonomy = action × risk × environment → mode |
| — | `interceptors` | The chain the gateways must apply, with versions and hashes |
| — | `knowledge` | Collections `search_knowledge` may read; tool permission `search_knowledge` added |
| — | `model_policy` | Residency (e.g. `jp.` prefixes only, or local models only) |
| — | `correlation_id` | One ID across events, traces and logs |
| `memory` only when memory is on | `memory` always; reason `disabled` added | Every field always present: simpler code on both sides |
| `repo_path` only in 4 and 5 | Always present | Same |

## 3. Rules that stay from governed-adlc-fw

- No floating point anywhere. Money is a decimal string.
- Signed bytes = RFC 8785 (JCS) canonical JSON of the contract; signature from OpenBao Transit.
- The envelope is written as canonical JSON too, so the bytes of its `contract` field are the signed
  bytes. The engine checks the signature over those bytes as they stand and refuses any other
  spelling as `bad_signature` (ADR-C04 D2).
- A Run Event payload holds only IDs, codes, hashes, versions, counts and USD decimals. Never free
  text, personal data, paths, code, prompts or logs. Run events are evidence and cannot be erased.

## 4. Invariants checked in code (normative)

JSON Schema checks shape. These rules need code; the TypeScript and Rust implementations must both
check all of them in this order, and report the first broken one. `fixtures/invalid` holds a case for
each rule except I6: the schema and I2 already refuse every contract that breaks it, so I6 has a unit
test on each side instead.

Both sides agree on documents as the control plane and `JSON.stringify` write them. The Rust parser
also refuses spellings that never occur there: an integer written as `6.0`, `6e1` or `-0`, and a
string with half of a surrogate pair. TypeScript accepts these, so never rely on it to refuse them
(except the half pair in a body of the Engine API, section 7).

| Code | Rule |
|---|---|
| I1 | `allowed_tools`, `allowed_models`, `egress_allowlist`, each grant's `permissions` and `backing_services` are sorted and unique |
| I2 | Keyed lists are sorted by key: grants, skills, fingerprint tools, knowledge collections, action modes; interceptors by hook (pre_llm → post_tool) then order |
| I3 | `agent.fingerprint` = SHA-256 of JCS(`fingerprint_components`) |
| I4 | Every `tool:<key>` in `allowed_tools` has exactly one grant and vice versa; each grant's image digest equals the fingerprint's |
| I5 | `knowledge` is set if and only if a grant has `search_knowledge` |
| I6 | `action_modes` lists each of the 5 actions exactly once |
| I7 | In `prod`, `merge` and `deploy` are never `auto` |
| I8 | In `prod`, no interceptor is `fail_open` (the control plane also allows `fail_open` only for first_party interceptors) |
| I9 | `fingerprint_components.model_ref` is in `allowed_models` |
| I10 | With `allowed_prefixes`, every allowed model starts with one of the prefixes |
| I11 | `restricted` data uses `local_only` models |
| I12 | `issued_at` and `expires_at` are real instants (no February 30, no hour 24), and `expires_at` is after `issued_at`, at most 24 hours later |

Agents never approve: `approval_decided` has source `control` only, and the control plane records
the person who decided.

## 5. Run Event envelope

`(run_id, source, seq)` is unique and `seq` has no gaps per source, so the control plane can detect
a lost event. A resend with the same `event_id` is a no-op. `run_ended` is the last event of every
run, including refused ones.

Each type says which sources may send it. These rules keep the engine from speaking for the platform
(ADR-C05 D6); the schema checks them, and each has a fixture:

| Rule | Fixture in `fixtures/` |
|---|---|
| `gate_evaluated` (G1 to G8) comes from `control` only | `invalid/event-engine-gate-evaluated` |
| `action_requested` comes from `runner` only | `invalid/event-engine-action-requested` |
| `action_executed` comes from `runner` or `control` | `invalid/event-engine-action-executed` |
| `run_ended` comes from `runner` or `control` | `invalid/event-engine-run-ended` |
| `gate_step_finished` comes from `engine` only, one per step of its own gate: a known step, `pass`, `fail` or `not_run`, the attempt from 1 and the duration | `valid/event-gate-step-finished`, `invalid/event-gate-step-*` |
| `agent_stopped` and `agent_failed` may have `cost_usd`, a decimal string: the engine's own total of the run, for comparison only (ADR-C09). Left out when the total is not known. That only the engine sends it is not checked here; the platform reads it from `engine` only | `valid/event-agent-stopped-cost`, `valid/event-agent-stopped-runner`, `valid/event-agent-failed-cost`, `invalid/event-agent-*-cost-number` |
| There is no `pr_opened`: the pull request opens after G5, when the run is over | `invalid/event-pr-opened` |
| `contract_rejected` has the reason `egress_not_enforceable` | `valid/event-contract-rejected-egress` |

## 6. Open points before merge

- Port the remaining governed run event types that are internal to the control plane (memory,
  CI, kill, publish) into the same catalog, with the same payload rule.
- Confirm the 24-hour ceiling in I12 against the longest real run.

## 7. Engine API

The engine serves HTTP in its container, and the runner of the run is the only caller. ADR-C05 has
the reasons, and the behaviour of both sides (D3, D4, D6 to D8).

| Call | Request body | Answer |
|---|---|---|
| `GET /health` | none | 204 ready, 503 not yet. No key needed |
| `POST /v1/start` | `start_request` | 204, once |
| `POST /v1/poll` | `poll_request` | 200 `poll_response` |
| `POST /v1/step-result` | `step_result` | 204, also for the result of a step sent again |
| `POST /v1/stop` | `stop_request` | 204, also when already stopping |
| `GET /v1/result` | none | 200 `run_result`, once the state is `finished` |

- Every call but `/health` has the session key of the run in `X-Session-API-Key`.
- An error is a status without a body: 400 refused document, 401 wrong key (before the body is
  read), 404 no such call, 409 not at this moment, 413 too large, 500 the engine itself failed.
- **These bodies are not evidence.** Unlike a Run Event they hold client data (task text, commands,
  output), and `start_request` holds the virtual key. Never log or store one, in Rust not with
  `{:?}` either (there it hides the virtual key, but not the rest).
- **Size.** Every text and list has a maximum in the schema. `x-max-bytes` is the largest body in
  UTF-8 bytes; the parse functions check it before they read the JSON. It fits the largest document
  the schema allows, so a sender only has to cut its texts. Cut at a whole character: a string with
  half of a surrogate pair (`slice` inside an emoji) is refused as not JSON, on both sides. `ENGINE_API_MAX_BYTES` (TypeScript) and
  `EngineApiBody::max_bytes` (Rust) give it to the code that reads the request.
- **Envelope.** It is the canonical JSON as one string, because the signature covers those bytes.
  The parser of the start request does not look inside, so that a bad envelope ends as
  `contract_rejected` with its reason and not as a 400.
- **IDs of the run.** `start_request` has `run_id`, `tenant_id` and `correlation_id` next to the
  envelope, so that `contract_rejected` can name its run when the envelope cannot be read or
  trusted. The engine refuses a good contract with other IDs as `mismatch`.

These rules need code, on both sides, in this order:

| Code | Rule |
|---|---|
| A1 | The events of a `poll_response` have consecutive `seq` |
| A2 | Keyed lists are sorted by key and unique: public keys by version, `env` by name, `caches` |
| A3 | `step` is set only when `state` is `running` |

What needs knowledge of the run stays with the runner: the first event continues the stored `seq`,
every event is of this run and of a type the engine may send, and a step passes the Docker guard
(ADR-C05 D2, D6).
