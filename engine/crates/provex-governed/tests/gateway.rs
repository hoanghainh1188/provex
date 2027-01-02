//! ADR-C05 D9: the model client and the models of the tiers of a governed run come from the start
//! request and the contract.

use aegis_ledger::Tier;
use aegis_provider::{CachePlan, Effort, Message, ModelProvider, ProviderError, Request};
use aegis_router::{ModelsConfig, TierModel};
use provex_contract::{StartRequest, parse_start_request};
use provex_governed::{
    AcceptedContract, GatewayError, TierModels, accept, model_gateway, tier_models,
};
use serde_json::{Value, json};
use support::{Signer, a_contract, fixtures};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

mod support;

/// 2026-12-27T08:00:00.001Z, within the validity of every valid fixture.
const NOW_MS: i64 = 1_798_358_400_001;
const HAIKU: &str = "jp.anthropic.claude-haiku-5-5";
const SONNET: &str = "jp.anthropic.claude-sonnet-5-5";

fn accepted(contract: &Value) -> AcceptedContract {
    let signer = Signer::new();
    accept(&signer.envelope(contract), &signer.keys(1), NOW_MS).expect("accepted")
}

fn start_at(address: &str) -> StartRequest {
    let file = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../contracts/fixtures/valid/start_request.json"
    );
    let text = std::fs::read(file).expect("fixture");
    let mut start: Value = serde_json::from_slice(&text).expect("JSON");
    start["model_gateway"] = json!(address);
    parse_start_request(start.to_string().as_bytes()).expect("start request")
}

fn request(model: &str) -> Request {
    Request {
        model: model.into(),
        max_tokens: 16,
        effort: None,
        system: vec![],
        tools: vec![],
        messages: vec![Message::user_text("hi")],
        cache: CachePlan::default(),
    }
}

#[tokio::test]
async fn the_address_the_key_and_the_models_are_those_of_the_run() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/v1/messages"))
        .and(header("x-api-key", "sk-fixture-not-a-key"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "msg_1", "type": "message", "role": "assistant", "model": SONNET,
            "content": [], "stop_reason": "end_turn",
            "usage": {"input_tokens": 1, "output_tokens": 1}
        })))
        .expect(2)
        .mount(&server)
        .await;
    let address = server.address().to_string();
    let mut contract = a_contract();
    contract["egress_allowlist"] = json!([address]);

    let gateway = model_gateway(&accepted(&contract), &start_at(&address)).expect("client");
    for model in [HAIKU, SONNET] {
        gateway.send(&request(model)).await.expect("allowed");
    }
    let refused = gateway.send(&request("claude-sonnet-5-5")).await;
    assert!(
        matches!(refused, Err(ProviderError::PolicyViolation { .. })),
        "{refused:?}"
    );
}

#[test]
fn a_gateway_outside_the_egress_list_is_refused() {
    let accepted = accepted(&a_contract());
    assert!(model_gateway(&accepted, &start_at("litellm:4000")).is_ok());
    for address in ["litellm:4001", "other:4000", "api.github.com:443"] {
        let built = model_gateway(&accepted, &start_at(address));
        assert!(
            matches!(built, Err(GatewayError::NotInEgressList)),
            "{address}"
        );
    }
}

fn tier(id: &str, effort: Option<Effort>) -> TierModel {
    TierModel {
        id: id.into(),
        effort,
    }
}

#[test]
fn core_is_the_model_of_the_fingerprint() {
    let image = ModelsConfig {
        light: tier(HAIKU, None),
        core: tier(HAIKU, Some(Effort::Low)),
        expert: tier(SONNET, Some(Effort::High)),
    };
    let TierModels { models, on_core } = tier_models(&accepted(&a_contract()), &image);
    assert_eq!(on_core, []);
    assert_eq!(models.light, tier(HAIKU, None));
    // The effort was chosen for another model, which may not take it.
    assert_eq!(models.core, tier(SONNET, None));
    assert_eq!(models.expert, tier(SONNET, Some(Effort::High)));
}

#[test]
fn a_tier_whose_model_is_not_allowed_takes_the_one_of_the_fingerprint() {
    let image = ModelsConfig {
        light: tier("claude-haiku-5-5", None),
        core: tier(SONNET, Some(Effort::Low)),
        expert: tier("jp.anthropic.claude-opus-5-5", Some(Effort::High)),
    };
    for (name, contract) in fixtures("valid") {
        let TierModels { models, on_core } = tier_models(&accepted(&contract), &image);
        assert_eq!(on_core, [Tier::Light, Tier::Expert], "{name}");
        assert_eq!(models.light, tier(SONNET, None), "{name}");
        assert_eq!(models.core, tier(SONNET, Some(Effort::Low)), "{name}");
        assert_eq!(models.expert, tier(SONNET, None), "{name}");
    }
}
