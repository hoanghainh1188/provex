//! Spike 1 (#110, `design/spikes/spike-1-litellm-cache.md`): sends scripted conversations through
//! the engine's own [`ClaudeApi`], so the request under test is the real one. Started by
//! `platform/spikes/litellm-cache`, never by hand.
//!
//! ```text
//! litellm_cache <recorder url> <output .jsonl> <branches> <scenario>...
//! ```
//!
//! Keys come from `SPIKE_KEY_A` (branch a) and `SPIKE_KEY_GATEWAY` (b and c). The output has
//! numbers and codes only: no key, prompt, answer or error message.

use std::error::Error;
use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aegis_provider::{
    CachePlan, CacheTtl, ClaudeApi, ContentBlock, Effort, Message, ModelProvider, ProviderError,
    Request, ToolDefinition, Usage,
};
use serde_json::{Value, json};

const HAIKU: &str = "claude-haiku-5-5";
const SONNET: &str = "claude-sonnet-5-5";
const OPUS: &str = "claude-opus-5-5";

/// Pico-USD (1e-12 USD): every price of pricing.toml is a whole number per token.
const PUSD_PER_USD: u64 = 1_000_000_000_000;
/// The ceiling of the whole spike, over every run that wrote to the output's folder.
const MAX_SPEND_PUSD: u64 = 10 * PUSD_PER_USD;
/// Kept free, so the call that reaches the ceiling cannot pass it: more than any call here costs.
const RESERVE_PUSD: u64 = PUSD_PER_USD / 2;

/// Booked for a call that may have been answered and billed although no `usage` arrived: more than
/// the dearest call here costs.
const UNKNOWN_COST_PUSD: u64 = 15 * PUSD_PER_USD / 100;

const MAX_ATTEMPTS: u32 = 4;
/// Short enough to stay inside the five minutes of the cache.
const MAX_WAIT_S: u64 = 60;
/// English prose, roughly. Every branch sends the same text, so the exact figure does not matter.
const CHARS_PER_TOKEN: usize = 5;

/// The guardrail of phase 1 replaces this text (plan, section 5, case 3).
const REPLACED: &str = "SPIKE-PLACEHOLDER-TO-REPLACE";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Script {
    /// Scripted answers; the model's own are not used.
    Fixed,
    /// As `Fixed`, with signed `thinking` blocks and [`REPLACED`]. Fake upstream only.
    FixedWithThinking,
    /// The model's own answers are sent back (S5).
    Live,
}

#[derive(Debug, Clone, Copy)]
struct Scenario {
    id: &'static str,
    model: &'static str,
    ttl: CacheTtl,
    script: Script,
    /// First and last turn sent.
    turns: (usize, usize),
    conversations: usize,
    /// Errors are the result, not an accident: one attempt each (T9).
    retry: bool,
}

const SCENARIOS: &[Scenario] = &[
    scenario("S1", SONNET, CacheTtl::FiveMinutes, Script::Fixed, 10, 5),
    scenario("S2", SONNET, CacheTtl::OneHour, Script::Fixed, 10, 3),
    scenario("S3", HAIKU, CacheTtl::FiveMinutes, Script::Fixed, 10, 3),
    scenario("S4", OPUS, CacheTtl::FiveMinutes, Script::Fixed, 10, 2),
    scenario("S5", SONNET, CacheTtl::FiveMinutes, Script::Live, 5, 1),
    scenario(
        "P1-5m",
        SONNET,
        CacheTtl::FiveMinutes,
        Script::FixedWithThinking,
        10,
        1,
    ),
    scenario(
        "P1-1h",
        SONNET,
        CacheTtl::OneHour,
        Script::FixedWithThinking,
        10,
        1,
    ),
    // Phase 0: one request with a tool call in its history.
    Scenario {
        turns: (2, 2),
        ..scenario("SMOKE", SONNET, CacheTtl::FiveMinutes, Script::Fixed, 2, 1)
    },
    Scenario {
        retry: false,
        ..scenario("ERROR", SONNET, CacheTtl::FiveMinutes, Script::Fixed, 1, 1)
    },
];

const fn scenario(
    id: &'static str,
    model: &'static str,
    ttl: CacheTtl,
    script: Script,
    turns: usize,
    conversations: usize,
) -> Scenario {
    Scenario {
        id,
        model,
        ttl,
        script,
        turns: (1, turns),
        conversations,
        retry: true,
    }
}

/// Prices of one model in pico-USD per token; multipliers in thousandths.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Price {
    input: u64,
    output: u64,
    read: u64,
    write_5m: u64,
    write_1h: u64,
}

impl Price {
    /// No scenario comes near the 100,000 tokens of Haiku's `long_prompt` price.
    fn load(table: &toml::Table, model: &str) -> Result<Self, Box<dyn Error>> {
        let number = |section: &str, entry: &str, key: &str| -> Result<f64, Box<dyn Error>> {
            let section = table.get(section);
            let entry = if entry.is_empty() {
                section
            } else {
                section.and_then(|s| s.get(entry))
            };
            entry
                .and_then(|e| e.get(key)?.as_float())
                .ok_or_else(|| format!("pricing.toml has no number at {entry:?} {key}").into())
        };
        // Only reads the decimals of the file; every sum below is in whole numbers.
        let whole = |value: f64, scale: f64| (value * scale).round() as u64;
        Ok(Self {
            input: whole(number("models", model, "input")?, 1e6),
            output: whole(number("models", model, "output")?, 1e6),
            read: whole(number("models", model, "cache_read_multiplier")?, 1e3),
            write_5m: whole(number("cache_write_multiplier", "", "5m")?, 1e3),
            write_1h: whole(number("cache_write_multiplier", "", "1h")?, 1e3),
        })
    }

    fn input_cost(&self, usage: &Usage) -> u64 {
        let thousandths = usage.input_tokens * 1000
            + usage.cache_read_input_tokens * self.read
            + usage.cache_creation.ephemeral_5m_input_tokens * self.write_5m
            + usage.cache_creation.ephemeral_1h_input_tokens * self.write_1h;
        thousandths * self.input / 1000
    }

    fn total_cost(&self, usage: &Usage) -> u64 {
        self.input_cost(usage) + usage.output_tokens * self.output
    }
}

/// Deterministic prose of about `tokens` tokens; `seed` makes each piece different.
fn prose(seed: usize, tokens: usize) -> String {
    const WORDS: &[&str] = &[
        "the", "parser", "reads", "each", "order", "before", "stock", "changes", "and", "a",
        "test", "checks", "that", "every", "item", "keeps", "its", "price", "when", "customer",
        "updates", "address", "module", "returns", "error", "for", "missing", "value", "in",
        "report", "line", "total",
    ];
    let mut state = seed as u64 + 1;
    let mut text = String::new();
    while text.len() < tokens * CHARS_PER_TOKEN {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963);
        text.push_str(WORDS[(state >> 33) as usize % WORDS.len()]);
        text.push(' ');
    }
    text
}

/// Eight tools of 5,000 tokens, in the shape `schemars` gives the engine's own. The nonce is in the
/// first one, so no conversation reads another's cache.
fn tools(nonce: &str) -> Vec<ToolDefinition> {
    (0..8)
        .map(|index| ToolDefinition {
            name: if index == 0 {
                "open_file".into()
            } else {
                format!("tool_{index}")
            },
            description: if index == 0 {
                format!("{nonce} Opens a file. {}", prose(100, 500))
            } else {
                prose(100 + index, 500)
            },
            input_schema: json!({
                "$schema": "https://json-schema.org/draft/2020-12/schema",
                "title": format!("Args{index}"),
                "type": "object",
                "properties": {
                    "file": {"type": "string", "description": "Path in the repository."},
                    "line": {
                        "type": ["integer", "null"],
                        "format": "uint32",
                        "minimum": 0,
                        "default": null
                    }
                },
                "required": ["file"]
            }),
        })
        .collect()
}

fn issue(script: Script) -> Message {
    let task = if script == Script::Live {
        "Work carefully. First decide how many of the integers from 1 to 500 are divisible by 3 or \
         5 but not by 7. Then call open_file, with that count in the file name."
    } else {
        "Find the cause of the wrong order total and fix it."
    };
    Message::user_text(format!("{}\n\n{task}", prose(300, 4000)))
}

/// The scripted answer of `turn` and the tool result that follows it: 1,500 tokens.
fn fixed_exchange(script: Script, turn: usize) -> [Message; 2] {
    let id = format!("toolu_spike_{turn:02}");
    let mut answer = vec![ContentBlock::ToolUse {
        id: id.clone(),
        name: "open_file".into(),
        input: json!({"file": format!("src/part_{turn}.rs"), "line": turn}),
    }];
    let mut result = prose(400 + turn, 1400);
    if script == Script::FixedWithThinking {
        answer.insert(
            0,
            ContentBlock::Thinking {
                // The API leaves the text out by default and keeps the signature.
                thinking: if turn.is_multiple_of(2) {
                    String::new()
                } else {
                    prose(500 + turn, 20)
                },
                signature: format!("c2lnbmF0dXJl+/{turn}=="),
            },
        );
        result.push_str(REPLACED);
        result.push_str(" \u{65e5}\u{672c} \"quoted\" \\ \n end");
    }
    [
        Message::assistant(answer),
        Message::user(vec![ContentBlock::tool_result(id, result)]),
    ]
}

/// What follows a real answer in S5: a result for each tool call, or the next question.
fn live_follow_up(answer: &[ContentBlock], turn: usize) -> Message {
    let question = format!(
        "Next: decide how many of the integers from 1 to {} are divisible by 4 or 9 but not by 5. \
         Then call open_file again, with that count in the file name.",
        600 + 100 * turn
    );
    let results: Vec<ContentBlock> = answer
        .iter()
        .filter_map(|block| match block {
            ContentBlock::ToolUse { id, .. } => Some(ContentBlock::tool_result(
                id,
                format!("{}\n{question}", prose(600 + turn, 300)),
            )),
            _ => None,
        })
        .collect();
    if results.is_empty() {
        Message::user_text(question)
    } else {
        Message::user(results)
    }
}

fn thinking_blocks(messages: &[Message]) -> usize {
    messages
        .iter()
        .flat_map(|message| &message.content)
        .filter(|block| {
            matches!(
                block,
                ContentBlock::Thinking { .. } | ContentBlock::RedactedThinking { .. }
            )
        })
        .count()
}

fn first_request(scenario: &Scenario, nonce: &str) -> Request {
    Request {
        model: scenario.model.into(),
        max_tokens: if scenario.script == Script::Live {
            3000
        } else {
            32
        },
        effort: (scenario.model != HAIKU).then_some(Effort::High),
        system: vec![prose(200, 1500), prose(201, 1500)],
        tools: tools(nonce),
        messages: vec![issue(scenario.script)],
        cache: CachePlan {
            static_ttl: scenario.ttl,
            // Plan, section 4: the one-hour scenario leaves BP3 out.
            issue_message: (scenario.ttl == CacheTtl::FiveMinutes).then_some(0),
        },
    }
}

fn error_row(error: &ProviderError) -> Value {
    let (class, status, kind, retry_after_s) = match error {
        ProviderError::RateLimited { retry_after_s } => ("RateLimited", None, None, *retry_after_s),
        ProviderError::Overloaded => ("Overloaded", None, None, None),
        ProviderError::BudgetExceeded => ("BudgetExceeded", None, None, None),
        ProviderError::Api { status, kind, .. } => {
            ("Api", Some(*status), Some(kind.as_str()), None)
        }
        ProviderError::Transport(_) => ("Transport", None, None, None),
        ProviderError::Decode(_) => ("Decode", None, None, None),
        _ => ("Other", None, None, None),
    };
    json!({
        "class": class,
        "status": status,
        "kind": kind,
        "retryable": error.is_retryable(),
        "retry_after_s": retry_after_s,
    })
}

fn usage_row(usage: &Usage) -> Value {
    json!({
        "input_tokens": usage.input_tokens,
        "output_tokens": usage.output_tokens,
        "cache_read_input_tokens": usage.cache_read_input_tokens,
        "cache_creation_input_tokens": usage.cache_creation_input_tokens,
        "cache_creation": {
            "ephemeral_5m_input_tokens": usage.cache_creation.ephemeral_5m_input_tokens,
            "ephemeral_1h_input_tokens": usage.cache_creation.ephemeral_1h_input_tokens,
        },
    })
}

/// Sixteen digits, different in every conversation of every run.
fn nonce(counter: u64) -> Result<String, Box<dyn Error>> {
    let micros = SystemTime::now().duration_since(UNIX_EPOCH)?.as_micros() as u64;
    Ok(format!(
        "{:016}",
        (micros + counter) % 10_000_000_000_000_000
    ))
}

/// What to book for a failed call. An error status is not billed.
fn cost_of_failure(error: &ProviderError) -> u64 {
    match error {
        ProviderError::Transport(_) | ProviderError::Decode(_) => UNKNOWN_COST_PUSD,
        _ => 0,
    }
}

fn may_spend_more(spent: u64) -> bool {
    spent + RESERVE_PUSD <= MAX_SPEND_PUSD
}

/// Seconds before the next attempt. LiteLLM drops `retry-after`, and a rate limit lasts up to a
/// minute, so without the header a 429 gets a longer wait than the other errors.
fn wait_s(error: &ProviderError, attempt: u32) -> u64 {
    let wait = match error {
        ProviderError::RateLimited { retry_after_s } => {
            retry_after_s.unwrap_or(20 * u64::from(attempt))
        }
        _ => 5 * u64::from(attempt),
    };
    wait.min(MAX_WAIT_S)
}

/// What earlier runs already spent: the `total_cost_pusd` of every driver file in the folder.
fn spent_before(output: &std::path::Path) -> Result<u64, Box<dyn Error>> {
    let folder = output.parent().ok_or("the output file has no folder")?;
    let mut total = 0;
    for entry in std::fs::read_dir(folder)? {
        let path = entry?.path();
        if !path.to_string_lossy().ends_with(".driver.jsonl") {
            continue;
        }
        for line in BufReader::new(File::open(path)?).lines() {
            let row: Value = serde_json::from_str(&line?)?;
            total += row["total_cost_pusd"]
                .as_u64()
                .ok_or("a row has no total_cost_pusd")?;
        }
    }
    Ok(total)
}

struct Driver {
    recorder: String,
    direct: ClaudeApi,
    gateway: ClaudeApi,
    prices: toml::Table,
    output: File,
    spent: u64,
}

impl Driver {
    /// Sends one conversation. An error that stays ends it, and the missing turns show that.
    async fn converse(
        &mut self,
        scenario: &Scenario,
        branch: &str,
        conversation: usize,
        nonce: &str,
    ) -> Result<(), Box<dyn Error>> {
        let price = Price::load(&self.prices, scenario.model)?;
        let mut request = first_request(scenario, nonce);
        for turn in 1..=scenario.turns.1 {
            if turn > 1 && scenario.script != Script::Live {
                request
                    .messages
                    .extend(fixed_exchange(scenario.script, turn - 1));
            }
            if turn < scenario.turns.0 {
                continue;
            }
            let Some(answer) = self
                .call(scenario, branch, conversation, turn, &request, price)
                .await?
            else {
                return Ok(());
            };
            if scenario.script == Script::Live {
                let follow_up = live_follow_up(&answer, turn);
                request.messages.push(Message::assistant(answer));
                request.messages.push(follow_up);
            }
        }
        Ok(())
    }

    async fn call(
        &mut self,
        scenario: &Scenario,
        branch: &str,
        conversation: usize,
        turn: usize,
        request: &Request,
        price: Price,
    ) -> Result<Option<Vec<ContentBlock>>, Box<dyn Error>> {
        let client = if branch == "a" {
            self.direct.clone()
        } else {
            self.gateway.clone()
        };
        let attempts = if scenario.retry { MAX_ATTEMPTS } else { 1 };
        for attempt in 1..=attempts {
            if !may_spend_more(self.spent) {
                return Err("stopped: the spike's 10 USD are used up".into());
            }
            let url = format!(
                "{}/{branch}/{}/{conversation}/{turn}/{attempt}",
                self.recorder, scenario.id
            );
            let result = client.clone().with_base_url(&url)?.send(request).await;
            let usage = result.as_ref().ok().map(|response| response.usage);
            let total = match &result {
                Ok(response) => price.total_cost(&response.usage),
                Err(error) => cost_of_failure(error),
            };
            self.spent += total;
            let replayed = if scenario.script == Script::Live {
                thinking_blocks(&request.messages)
            } else {
                0
            };
            let row = json!({
                "scenario": scenario.id,
                "branch": branch,
                "conversation": conversation,
                "turn": turn,
                "attempt": attempt,
                "ok": result.is_ok(),
                "error": result.as_ref().err().map(error_row),
                "usage": usage.as_ref().map(usage_row),
                "input_cost_pusd": usage.map_or(0, |usage| price.input_cost(&usage)),
                "total_cost_pusd": total,
                "thinking_replayed": replayed,
            });
            // One write, so a stopped run leaves no half line.
            self.output.write_all(format!("{row}\n").as_bytes())?;
            match result {
                Ok(response) => return Ok(Some(response.content)),
                Err(error) if error.is_retryable() && attempt < attempts => {
                    let wait = Duration::from_secs(wait_s(&error, attempt));
                    tokio::time::sleep(wait).await;
                }
                Err(_) => return Ok(None),
            }
        }
        Ok(None)
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let [recorder, output, branches, scenarios @ ..] = arguments.as_slice() else {
        return Err("usage: litellm_cache <recorder> <output> <branches> <scenario>...".into());
    };
    let output = std::path::Path::new(output);
    let pricing = concat!(env!("CARGO_MANIFEST_DIR"), "/../../config/pricing.toml");
    let mut driver = Driver {
        recorder: recorder.clone(),
        direct: ClaudeApi::from_env("SPIKE_KEY_A")?,
        gateway: ClaudeApi::from_env("SPIKE_KEY_GATEWAY")?,
        prices: std::fs::read_to_string(pricing)?.parse()?,
        spent: spent_before(output)?,
        output: OpenOptions::new().create(true).append(true).open(output)?,
    };
    let mut counter = 0;
    for id in scenarios {
        let scenario = SCENARIOS
            .iter()
            .find(|scenario| scenario.id == id)
            .ok_or_else(|| format!("unknown scenario {id}"))?;
        for conversation in 1..=scenario.conversations {
            // Interleaved, so a slow minute of the provider hits every branch.
            for branch in branches
                .split(',')
                .filter(|branch| runs_on(scenario.id, branch))
            {
                counter += 1;
                let nonce = nonce(counter)?;
                driver
                    .converse(scenario, branch, conversation, &nonce)
                    .await?;
                eprintln!(
                    "{id} {branch} {conversation}/{} done",
                    scenario.conversations
                );
            }
        }
    }
    eprintln!(
        "spent so far: {} thousandths of a USD",
        driver.spent / (PUSD_PER_USD / 1000)
    );
    Ok(())
}

/// Plan, section 5: branch c runs S1 only, besides phases 0 and 1.
fn runs_on(scenario: &str, branch: &str) -> bool {
    branch != "c" || !matches!(scenario, "S2" | "S3" | "S4" | "S5")
}

#[cfg(test)]
mod tests {
    use super::*;
    use aegis_provider::CacheCreation;

    fn price(model: &str) -> Price {
        let table = include_str!("../../../config/pricing.toml")
            .parse()
            .unwrap();
        Price::load(&table, model).unwrap()
    }

    #[test]
    fn costs_follow_pricing_toml() {
        let usage = Usage {
            input_tokens: 100,
            output_tokens: 10,
            cache_creation_input_tokens: 3000,
            cache_read_input_tokens: 10_000,
            cache_creation: CacheCreation {
                ephemeral_5m_input_tokens: 1000,
                ephemeral_1h_input_tokens: 2000,
            },
        };
        // Sonnet 5.5, 2 USD per million: 100 + 10,000 × 0.05 + 1,000 × 1.25 + 2,000 × 2 = 5,850.
        assert_eq!(price(SONNET).input_cost(&usage), 5850 * 2_000_000);
        assert_eq!(
            price(SONNET).total_cost(&usage),
            5850 * 2_000_000 + 10 * 10_000_000
        );
        assert_eq!(price(HAIKU).input, 100_000);
        assert_eq!(price(HAIKU).read, 100);
    }

    #[test]
    fn a_conversation_differs_from_another_only_in_its_first_tool() {
        let scenario = &SCENARIOS[0];
        let (one, two) = (
            first_request(scenario, "0000000000000001"),
            first_request(scenario, "0000000000000002"),
        );
        assert_ne!(one.tools[0], two.tools[0]);
        assert_eq!(one.tools[1..], two.tools[1..]);
        assert_eq!((&one.system, &one.messages), (&two.system, &two.messages));
    }

    #[test]
    fn nonces_have_one_length_and_differ() {
        let (one, two) = (nonce(1).unwrap(), nonce(2).unwrap());
        assert_eq!((one.len(), two.len()), (16, 16));
        assert_ne!(one, two);
    }

    #[test]
    fn only_the_fake_upstream_gets_made_up_thinking() {
        assert_eq!(thinking_blocks(&fixed_exchange(Script::Fixed, 1)), 0);
        assert_eq!(
            thinking_blocks(&fixed_exchange(Script::FixedWithThinking, 1)),
            1
        );
    }

    #[test]
    fn a_live_answer_gets_a_result_for_each_tool_call() {
        let answer = [
            ContentBlock::text("I will open it."),
            ContentBlock::ToolUse {
                id: "toolu_1".into(),
                name: "open_file".into(),
                input: json!({}),
            },
        ];
        let follow_up = live_follow_up(&answer, 1);
        assert!(matches!(
            follow_up.content.as_slice(),
            [ContentBlock::ToolResult { tool_use_id, .. }] if tool_use_id == "toolu_1"
        ));
        assert!(matches!(
            live_follow_up(&answer[..1], 1).content.as_slice(),
            [ContentBlock::Text { .. }]
        ));
    }

    #[test]
    fn earlier_runs_count_towards_the_ceiling() {
        let folder = std::env::temp_dir().join(format!("spike-110-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let write = |name: &str, text: &str| std::fs::write(folder.join(name), text).unwrap();
        write(
            "phase0-1.driver.jsonl",
            "{\"total_cost_pusd\":5}\n{\"total_cost_pusd\":7}\n",
        );
        write("phase2-1.driver.jsonl", "{\"total_cost_pusd\":100}\n");
        write("phase2-1.recorder.jsonl", "{\"status\":200}\n");
        let spent = spent_before(&folder.join("rerun-S1-1.driver.jsonl")).unwrap();
        write("phase2-2.driver.jsonl", "{\"total_co");
        let broken = spent_before(&folder.join("rerun-S1-1.driver.jsonl"));
        std::fs::remove_dir_all(&folder).unwrap();
        assert_eq!(spent, 112);
        assert!(broken.is_err(), "an unreadable run must not count as free");
    }

    #[test]
    fn the_last_call_cannot_pass_the_ceiling() {
        assert!(may_spend_more(MAX_SPEND_PUSD - RESERVE_PUSD));
        assert!(!may_spend_more(MAX_SPEND_PUSD - RESERVE_PUSD + 1));
    }

    #[test]
    fn a_call_without_an_answer_may_have_cost_something() {
        assert_eq!(cost_of_failure(&ProviderError::Overloaded), 0);
        let lost = ProviderError::Transport("x".into());
        assert_eq!(cost_of_failure(&lost), UNKNOWN_COST_PUSD);
    }

    #[test]
    fn a_rate_limit_without_a_header_waits_longer() {
        let limited = |retry_after_s| ProviderError::RateLimited { retry_after_s };
        assert_eq!(wait_s(&limited(Some(7)), 1), 7);
        assert_eq!(wait_s(&limited(Some(600)), 1), 60);
        assert_eq!(
            (wait_s(&limited(None), 1), wait_s(&limited(None), 3)),
            (20, 60)
        );
        assert_eq!(wait_s(&ProviderError::Overloaded, 2), 10);
    }
}
