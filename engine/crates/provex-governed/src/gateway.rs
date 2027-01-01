//! How a governed run reaches its models (ADR-C05 D9).

use aegis_provider::{ModelGateway, ProviderError};
use aegis_router::{ModelsConfig, TierModel};
use provex_contract::{RunContract, StartRequest};

use crate::AcceptedContract;

/// Why a run has no model client.
#[derive(Debug, thiserror::Error)]
pub enum GatewayError {
    /// The start request names an address the contract does not allow.
    #[error("the model gateway is not in the contract's egress list")]
    NotInEgressList,
    #[error(transparent)]
    Client(#[from] ProviderError),
}

/// The only model client of a governed run: the address and the virtual key come from `start`, the
/// models from the contract. Nothing is read from a configuration or the environment.
pub fn model_gateway(
    accepted: &AcceptedContract,
    start: &StartRequest,
) -> Result<ModelGateway, GatewayError> {
    let contract = accepted.contract();
    let address = start.model_gateway.as_str();
    if !is_allowed(contract, address) {
        return Err(GatewayError::NotInEgressList);
    }
    let models = contract.allowed_models.iter().map(|m| m.to_string());
    Ok(ModelGateway::new(
        address,
        start.virtual_key.expose(),
        models.collect(),
    )?)
}

pub(crate) fn is_allowed(contract: &RunContract, address: &str) -> bool {
    contract
        .egress_allowlist
        .iter()
        .any(|host| host.as_str() == address)
}

/// The model of each tier: Core is the one of the contract's fingerprint; Light and Expert are
/// those of `image`, the table in the engine's image, or Core's when the contract does not allow
/// them.
pub fn tier_models(accepted: &AcceptedContract, image: &ModelsConfig) -> ModelsConfig {
    let contract = accepted.contract();
    let core = contract.agent.fingerprint_components.model_ref.as_str();
    let allowed_or_core = |tier: &TierModel| {
        let allowed = contract
            .allowed_models
            .iter()
            .any(|m| m.as_str() == tier.id);
        with_model(tier, if allowed { &tier.id } else { core })
    };
    ModelsConfig {
        light: allowed_or_core(&image.light),
        core: with_model(&image.core, core),
        expert: allowed_or_core(&image.expert),
    }
}

/// `tier` with the model `id`. Its effort was chosen for its own model; another one may refuse it.
fn with_model(tier: &TierModel, id: &str) -> TierModel {
    TierModel {
        id: id.to_owned(),
        effort: tier.effort.filter(|_| tier.id == id),
    }
}
