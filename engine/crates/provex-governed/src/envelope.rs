//! The outer layer of the envelope and its signature (ADR-C04 D2).

use std::num::NonZeroU32;

use aws_lc_rs::signature::{ED25519, UnparsedPublicKey};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use provex_contract::EnvelopeSignature;
use serde::Deserialize;
use serde_json::value::RawValue;

use crate::{MAX_ENVELOPE_BYTES, RejectReason, VerifyingKeys};

/// The contract stays raw text: only its end is looked for, its content is not interpreted.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Outer<'a> {
    #[serde(borrow)]
    contract: &'a RawValue,
    signature: EnvelopeSignature,
}

pub(crate) struct Signed<'a> {
    /// The bytes of the contract as they stand in the envelope.
    pub(crate) contract: &'a [u8],
    pub(crate) key_version: NonZeroU32,
}

/// What the envelope holds, once its signature is good.
pub(crate) fn signed_contract<'a>(
    envelope: &'a [u8],
    keys: &VerifyingKeys,
) -> Result<Signed<'a>, RejectReason> {
    // serde also reads a struct from an array, which the schema does not allow.
    let is_object = envelope.trim_ascii_start().first() == Some(&b'{');
    if envelope.len() > MAX_ENVELOPE_BYTES || !is_object {
        return Err(RejectReason::Malformed);
    }
    let outer: Outer<'a> = serde_json::from_slice(envelope).map_err(|_| RejectReason::Malformed)?;
    let (version, signature) = split(&outer.signature).ok_or(RejectReason::Malformed)?;
    let signed = outer.contract.get().as_bytes();
    let key = keys.get(version).ok_or(RejectReason::BadSignature)?;
    UnparsedPublicKey::new(&ED25519, key)
        .verify(signed, &signature)
        .map_err(|_| RejectReason::BadSignature)?;
    Ok(Signed {
        contract: signed,
        // No key file and no start request holds a version 0.
        key_version: NonZeroU32::new(version).ok_or(RejectReason::Malformed)?,
    })
}

/// The key version and the signature bytes of `vault:v<N>:<base64>`.
fn split(signature: &str) -> Option<(u32, Vec<u8>)> {
    let (version, base64) = signature.strip_prefix("vault:v")?.split_once(':')?;
    Some((version.parse().ok()?, STANDARD.decode(base64).ok()?))
}
