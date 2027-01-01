//! The client of a governed run (#116, ADR-C05 D9): LiteLLM and nothing else.

use std::process::Command;

use aegis_provider::{
    CachePlan, CacheTtl, ClaudeApi, Effort, Message, ModelGateway, ModelProvider, ProviderError,
    Request, ToolDefinition,
};
use serde_json::{Value, json};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const KEY: &str = "sk-run-key-not-real";
const MODEL: &str = "claude-sonnet-5-5";

/// A turn with tools, a system prompt and the cache breakpoints of the loop.
fn request(model: &str) -> Request {
    Request {
        model: model.into(),
        max_tokens: 1024,
        effort: Some(Effort::High),
        system: vec!["You fix bugs.".into()],
        tools: vec![ToolDefinition {
            name: "open".into(),
            description: "Opens a file".into(),
            input_schema: json!({"type": "object"}),
        }],
        messages: vec![Message::user_text("Issue #1")],
        cache: CachePlan {
            static_ttl: CacheTtl::FiveMinutes,
            ..CachePlan::default()
        },
    }
}

fn gateway_at(address: &str) -> ModelGateway {
    ModelGateway::new(address, KEY, vec![MODEL.into()]).unwrap()
}

fn gateway(server: &MockServer) -> ModelGateway {
    gateway_at(&server.address().to_string())
}

fn ok_body() -> Value {
    json!({
        "id": "msg_1", "type": "message", "role": "assistant", "model": MODEL,
        "content": [{"type": "text", "text": "done"}],
        "stop_reason": "end_turn",
        "usage": {"input_tokens": 1, "output_tokens": 1}
    })
}

async fn answering(response: ResponseTemplate) -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(response)
        .mount(&server)
        .await;
    server
}

async fn error_for(response: ResponseTemplate) -> ProviderError {
    let server = answering(response).await;
    gateway(&server).send(&request(MODEL)).await.unwrap_err()
}

fn refusal(status: u16, error: Value) -> ResponseTemplate {
    ResponseTemplate::new(status).set_body_json(json!({"type": "error", "error": error}))
}

#[tokio::test]
async fn a_call_carries_the_virtual_key() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/v1/messages"))
        .and(header("x-api-key", KEY))
        .respond_with(ResponseTemplate::new(200).set_body_json(ok_body()))
        .expect(1)
        .mount(&server)
        .await;
    gateway(&server).send(&request(MODEL)).await.unwrap();
}

/// So the cache rate that spike 1 measured with `ClaudeApi` holds for it.
#[tokio::test]
async fn the_request_is_byte_for_byte_the_one_of_the_direct_client() {
    let server = answering(ResponseTemplate::new(200).set_body_json(ok_body())).await;
    let direct = ClaudeApi::new(KEY)
        .unwrap()
        .with_base_url(&server.uri())
        .unwrap();
    direct.send(&request(MODEL)).await.unwrap();
    gateway(&server).send(&request(MODEL)).await.unwrap();

    let received = server.received_requests().await.unwrap();
    assert_eq!(received.len(), 2);
    assert_eq!(received[0].body, received[1].body);
    assert_eq!(received[0].headers, received[1].headers);
    let body = String::from_utf8(received[1].body.clone()).unwrap();
    assert!(body.contains("cache_control"), "{body}");
}

#[tokio::test]
async fn a_model_outside_the_list_is_refused_before_any_call() {
    let server = answering(ResponseTemplate::new(200).set_body_json(ok_body())).await;
    let gateway = gateway(&server);
    for model in [
        "claude-opus-5-5",
        "claude-sonnet-5-5-x",
        "Claude-Sonnet-5-5",
        "",
    ] {
        let error = gateway.send(&request(model)).await.unwrap_err();
        assert!(
            matches!(error, ProviderError::PolicyViolation { .. }),
            "{model}: {error}"
        );
    }
    assert!(server.received_requests().await.unwrap().is_empty());
}

#[test]
fn plain_http_is_for_the_gateway_only() {
    gateway_at("litellm:4000");
    let direct = ClaudeApi::new(KEY).unwrap();
    assert!(direct.with_base_url("http://litellm:4000").is_err());
}

#[test]
fn the_address_is_a_host_and_a_port() {
    for address in [
        "",
        "litellm",
        "litellm:0",
        "litellm:99999",
        "http://litellm:4000",
        "litellm:4000/x",
        "litellm:4000?x",
        "user@litellm:4000",
        "user:pass@litellm:4000",
    ] {
        let built = ModelGateway::new(address, KEY, vec![MODEL.into()]);
        assert!(
            matches!(built, Err(ProviderError::Config(_))),
            "{address:?}"
        );
    }
}

#[tokio::test]
async fn a_used_up_budget_is_told_from_a_bad_request() {
    let blocked = [
        json!({"type": "budget_exceeded", "message": "m"}),
        json!({
            "type": "invalid_request_error", "litellm_error_type": "budget_exceeded",
            "message": "m"
        }),
    ];
    for error in blocked {
        let got = error_for(refusal(422, error.clone())).await;
        assert!(
            matches!(got, ProviderError::BudgetExceeded),
            "{error}: {got:?}"
        );
        assert!(!got.is_retryable());
    }
    let bad = json!({"type": "invalid_request_error", "message": "m"});
    let null = json!({
        "type": "invalid_request_error", "litellm_error_type": null, "message": "m"
    });
    let other_status = json!({"type": "budget_exceeded", "message": "m"});
    for (status, error) in [(422, bad), (422, null), (400, other_status)] {
        let got = error_for(refusal(status, error.clone())).await;
        assert!(
            matches!(got, ProviderError::Api { status: s, .. } if s == status),
            "{error}: {got:?}"
        );
        assert!(!got.is_retryable());
    }
}

/// A rate limit is never a used-up budget, whatever its body says.
#[tokio::test]
async fn a_rate_limit_and_an_overload_are_worth_a_retry() {
    let body = json!({"type": "budget_exceeded", "message": "m"});
    let limited = error_for(refusal(429, body)).await;
    assert!(
        matches!(
            limited,
            ProviderError::RateLimited {
                retry_after_s: None
            }
        ),
        "{limited:?}"
    );
    assert!(limited.is_retryable());
    let body = json!({"type": "overloaded_error", "message": "m"});
    let overloaded = error_for(refusal(529, body)).await;
    assert!(
        matches!(overloaded, ProviderError::Overloaded),
        "{overloaded:?}"
    );
    assert!(overloaded.is_retryable());
}

/// LiteLLM quotes the key in some errors, and its text says nothing the engine acts on.
#[tokio::test]
async fn the_key_is_in_no_error_and_no_debug_output() {
    let quoting = format!("key {KEY} is refused");
    let mut shown = vec![format!("{:?}", gateway_at("litellm:4000"))];
    for response in [
        refusal(401, json!({"type": "auth_error", "message": quoting})),
        refusal(400, json!({"type": quoting, "message": quoting})),
        refusal(500, json!({"type": KEY, "message": KEY})),
        refusal(422, json!({"type": "budget_exceeded", "message": quoting})),
        ResponseTemplate::new(502).set_body_string(quoting.clone()),
        // An answer that is no message: the decoder quotes what it met.
        ResponseTemplate::new(200).set_body_json(json!(quoting)),
    ] {
        let error = error_for(response).await;
        shown.push(format!("{error} {error:?}"));
    }
    for text in shown {
        assert!(!text.contains(KEY), "{text}");
    }
    let body = json!({"type": "auth_error", "message": "m"});
    let error = error_for(refusal(401, body)).await;
    assert!(error.to_string().contains("401 (auth_error)"), "{error}");
}

#[tokio::test]
async fn a_redirect_is_not_followed() {
    let elsewhere = answering(ResponseTemplate::new(200).set_body_json(ok_body())).await;
    let redirect = ResponseTemplate::new(307).insert_header("location", elsewhere.uri());
    let error = error_for(redirect).await;
    assert!(
        matches!(error, ProviderError::Api { status: 307, .. }),
        "{error:?}"
    );
    assert!(elsewhere.received_requests().await.unwrap().is_empty());
}

const PROXY_CHILD: &str = "gateway::child_calls_a_gateway_that_is_not_there";

/// The child process of the next test, which sets its environment.
#[tokio::test]
#[ignore = "run by a_proxy_of_the_environment_is_not_used"]
async fn child_calls_a_gateway_that_is_not_there() {
    let error = gateway_at("litellm.invalid:4000")
        .send(&request(MODEL))
        .await
        .unwrap_err();
    assert!(matches!(error, ProviderError::Transport(_)), "{error:?}");
}

/// Over plain HTTP a proxy would read the virtual key.
#[tokio::test(flavor = "multi_thread")]
async fn a_proxy_of_the_environment_is_not_used() {
    let proxy = answering(ResponseTemplate::new(200).set_body_json(ok_body())).await;
    let uri = proxy.uri();
    let child = tokio::task::spawn_blocking(move || {
        Command::new(std::env::current_exe().unwrap())
            .args(["--exact", PROXY_CHILD, "--ignored"])
            .envs(["http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"].map(|v| (v, uri.clone())))
            .env_remove("no_proxy")
            .env_remove("NO_PROXY")
            .output()
            .unwrap()
    })
    .await
    .unwrap();
    let out = String::from_utf8_lossy(&child.stdout);
    assert!(proxy.received_requests().await.unwrap().is_empty(), "{out}");
    assert!(child.status.success() && out.contains("1 passed"), "{out}");
}
