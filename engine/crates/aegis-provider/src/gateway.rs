//! The client of a governed run (ADR-C05 D9): LiteLLM, with the run's virtual key and the models
//! of its contract. It is no [`ProviderConfig`](crate::ProviderConfig), so no configuration can
//! turn it into a client that calls a provider directly.

use reqwest::Url;

use crate::{ClaudeApi, ModelProvider, ProviderError, Request, Response};

/// Stands for the text of LiteLLM's errors, which can quote the virtual key.
const TEXT_LEFT_OUT: &str = "the text of the model gateway is left out";
const MAX_CODE_LEN: usize = 64;

#[derive(Debug, Clone)]
pub struct ModelGateway {
    api: ClaudeApi,
    allowed_models: Vec<String>,
}

impl ModelGateway {
    /// `address` is `host:port`, called over plain HTTP: the gateway is on the run's own network.
    /// Only a model named in `allowed_models`, spelled the same, is called.
    pub fn new(
        address: &str,
        virtual_key: &str,
        allowed_models: Vec<String>,
    ) -> Result<Self, ProviderError> {
        Ok(Self {
            api: ClaudeApi::for_gateway(origin(address)?, virtual_key)?,
            allowed_models,
        })
    }
}

/// The URL of `address`, which must be a host and a port and nothing else.
fn origin(address: &str) -> Result<String, ProviderError> {
    let origin = format!("http://{address}");
    let is_host_and_port =
        Url::parse(&origin).is_ok_and(|url| match (url.host_str(), url.port_or_known_default()) {
            (Some(host), Some(port)) => port != 0 && format!("{host}:{port}") == address,
            _ => false,
        });
    if is_host_and_port {
        Ok(origin)
    } else {
        Err(ProviderError::Config(
            "the address of the model gateway is not host:port".into(),
        ))
    }
}

impl ModelProvider for ModelGateway {
    async fn send(&self, request: &Request) -> Result<Response, ProviderError> {
        if !self.allowed_models.contains(&request.model) {
            return Err(ProviderError::PolicyViolation {
                model: request.model.clone(),
                reason: "not in `allowed_models` of the run".into(),
            });
        }
        self.api.send(request).await.map_err(without_text)
    }
}

/// The error with only codes of what the gateway answered.
fn without_text(error: ProviderError) -> ProviderError {
    match error {
        ProviderError::Api { status, kind, .. } => ProviderError::Api {
            status,
            kind: if is_code(&kind) {
                kind
            } else {
                "unknown".into()
            },
            message: TEXT_LEFT_OUT.into(),
        },
        ProviderError::Decode(_) => ProviderError::Decode(TEXT_LEFT_OUT.into()),
        other => other,
    }
}

/// Letters and underscores only, which no virtual key (`sk-…`) is made of.
fn is_code(kind: &str) -> bool {
    (1..=MAX_CODE_LEN).contains(&kind.len())
        && kind.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
}
