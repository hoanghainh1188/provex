//! The public keys of the control plane's signing key, by version (ADR-C04 D3).

use std::collections::BTreeMap;
use std::fmt;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use provex_contract::PublicKey;
use serde::de::{Deserialize, Deserializer, Error as _, MapAccess, Visitor};

const ED25519_PUBLIC_KEY_BYTES: usize = 32;

/// Why the operator's key file cannot be used. Never quotes the file.
#[derive(Clone, Debug, Eq, PartialEq, thiserror::Error)]
pub enum KeysError {
    #[error("not a JSON object of key version to base64 public key, each version once")]
    NotAnObject,
    #[error("it holds no key")]
    Empty,
    #[error("a key version is not a positive whole number")]
    Version,
    #[error("the key of version {0} is not a base64 Ed25519 public key of 32 bytes")]
    Key(u32),
}

/// The file as written. A map would let the last of two equal versions win, and the other key would
/// be gone without a word.
struct Entries(BTreeMap<String, String>);

impl<'de> Deserialize<'de> for Entries {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Unique;
        impl<'de> Visitor<'de> for Unique {
            type Value = Entries;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("an object of key version to public key")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Entries, A::Error> {
                let mut entries = BTreeMap::new();
                while let Some((version, key)) = map.next_entry()? {
                    if entries.insert(version, key).is_some() {
                        return Err(A::Error::custom("a version is there twice"));
                    }
                }
                Ok(Entries(entries))
            }
        }
        deserializer.deserialize_map(Unique)
    }
}

/// Public keys to check a contract's signature with. They come from the operator, never from the
/// envelope.
#[derive(Clone, Debug)]
pub struct VerifyingKeys(BTreeMap<u32, Vec<u8>>);

impl VerifyingKeys {
    /// Reads `{"<version>": "<base64 public key>"}`, the form OpenBao Transit exports.
    pub fn from_json(json: &[u8]) -> Result<Self, KeysError> {
        let Entries(text) = serde_json::from_slice(json).map_err(|_| KeysError::NotAnObject)?;
        if text.is_empty() {
            return Err(KeysError::Empty);
        }
        text.into_iter()
            .map(|(version, key)| {
                let number = version
                    .parse::<u32>()
                    .ok()
                    .filter(|n| *n > 0 && n.to_string() == version)
                    .ok_or(KeysError::Version)?;
                let bytes = STANDARD
                    .decode(key)
                    .ok()
                    .filter(|k| k.len() == ED25519_PUBLIC_KEY_BYTES)
                    .ok_or(KeysError::Key(number))?;
                Ok((number, bytes))
            })
            .collect::<Result<_, _>>()
            .map(Self)
    }

    /// The keys of a start request. Its parser already checked that each version is there once.
    pub(crate) fn of_start(keys: &[PublicKey]) -> Option<Self> {
        keys.iter()
            .map(|k| {
                let bytes = STANDARD.decode(k.key.as_str()).ok()?;
                Some((u32::try_from(k.version.get()).ok()?, bytes))
            })
            .collect::<Option<_>>()
            .map(Self)
    }

    pub(crate) fn get(&self, version: u32) -> Option<&[u8]> {
        self.0.get(&version).map(Vec::as_slice)
    }
}
