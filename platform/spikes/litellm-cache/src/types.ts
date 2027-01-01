// The rows the driver (Rust) and the recorder write, one JSON object per line. Numbers, codes and
// ids only: never a key, a prompt or an answer (plan, section 4).

export type Branch = 'a' | 'b' | 'c';

/** Where a call belongs. The driver puts it in the URL path, so the request itself stays the engine's. */
export interface CallKey {
  readonly scenario: string;
  readonly branch: Branch;
  readonly conversation: number;
  readonly turn: number;
  readonly attempt: number;
}

export interface Usage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_read_input_tokens: number;
  readonly cache_creation_input_tokens: number;
  readonly cache_creation: {
    readonly ephemeral_5m_input_tokens: number;
    readonly ephemeral_1h_input_tokens: number;
  };
}

/** What the engine's client made of an error (`ProviderError`), without its message. */
export interface DriverError {
  readonly class: string;
  readonly status: number | null;
  readonly kind: string | null;
  readonly retryable: boolean;
  readonly retry_after_s: number | null;
}

export interface DriverRow extends CallKey {
  readonly ok: boolean;
  readonly error: DriverError | null;
  readonly usage: Usage | null;
  /** Cost from `usage` and engine/config/pricing.toml, in whole pico-USD (1e-12 USD). */
  readonly input_cost_pusd: number;
  /** Also an assumed cost for a call whose answer was lost. */
  readonly total_cost_pusd: number;
  /** Real `thinking` blocks of earlier answers that this request sent back (S5). */
  readonly thinking_replayed: number;
}

export interface RecorderRow extends CallKey {
  readonly at: string;
  readonly status: number;
  readonly duration_ms: number;
  /** The `usage` object exactly as received. */
  readonly usage: unknown;
  readonly message_id: string | null;
  readonly overhead_ms: number | null;
  readonly litellm_version: string | null;
  readonly litellm_retries: string | null;
}

/** What LiteLLM stored for one call (`LiteLLM_SpendLogs`). */
export interface SpendRow {
  readonly message_id: string;
  readonly spend_pusd: number;
}
