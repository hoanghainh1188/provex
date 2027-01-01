//! Contracts from the shared fixtures, signed with a key made for the test.

#![allow(dead_code, reason = "no test binary uses it all")]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use provex_governed::VerifyingKeys;
use serde_json::{Value, json};

pub fn fixtures(dir: &str) -> Vec<(String, Value)> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../contracts/fixtures")
        .join(dir);
    let mut out: Vec<_> = fs::read_dir(&root)
        .expect("fixtures")
        .map(|entry| entry.expect("dir entry").path())
        .filter_map(|p| {
            let name = p.file_name()?.to_string_lossy().into_owned();
            let text = fs::read(&p).expect("read fixture");
            name.starts_with("contract-")
                .then(|| (name, serde_json::from_slice(&text).expect("JSON")))
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    assert!(!out.is_empty(), "no contracts in {dir}");
    out
}

pub fn a_contract() -> Value {
    fixtures("valid").remove(0).1
}

/// A contract the engine can hold a run to, in a workspace of one language.
pub fn an_enforceable_contract() -> Value {
    let (_, mut contract) = fixtures("valid")
        .into_iter()
        .find(|(name, _)| name == "contract-prod-no-tools.json")
        .expect("a contract without grants");
    contract["allowed_tools"] = json!(["file_editor", "task_tracker", "terminal"]);
    contract["repo_path"] = json!("");
    let chain = contract["interceptors"].as_array_mut().expect("list");
    chain.retain(|i| !i["hook"].as_str().is_some_and(|h| h.ends_with("_tool")));
    contract
}

/// A new folder, gone with the value.
pub struct Folder(PathBuf);

impl Folder {
    pub fn new(name: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("provex-{name}-{}-{n}", std::process::id()));
        fs::create_dir_all(&dir).expect("folder");
        Self(dir)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub struct Signer(Ed25519KeyPair);

impl Signer {
    pub fn new() -> Self {
        Self(Ed25519KeyPair::generate().expect("key"))
    }

    /// The public key as `start` and the operator's file hold it.
    pub fn public_key(&self) -> String {
        STANDARD.encode(self.0.public_key().as_ref())
    }

    pub fn keys(&self, version: u32) -> VerifyingKeys {
        let key = STANDARD.encode(self.0.public_key().as_ref());
        let file = json!({ version.to_string(): key }).to_string();
        VerifyingKeys::from_json(file.as_bytes()).expect("keys")
    }

    pub fn signature(&self, version: u32, bytes: &[u8]) -> String {
        let signature = STANDARD.encode(self.0.sign(bytes).as_ref());
        format!("vault:v{version}:{signature}")
    }

    /// The envelope the control plane writes, with `contract` as the signed bytes.
    pub fn envelope_of(&self, contract: &[u8]) -> Vec<u8> {
        let mut out = b"{\"contract\":".to_vec();
        out.extend_from_slice(contract);
        out.extend_from_slice(
            format!(",\"signature\":\"{}\"}}", self.signature(1, contract)).as_bytes(),
        );
        out
    }

    pub fn envelope(&self, contract: &Value) -> Vec<u8> {
        self.envelope_of(&canonical(contract))
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let hash = aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, bytes);
    hash.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn canonical(value: &Value) -> Vec<u8> {
    serde_json_canonicalizer::to_vec(value).expect("canonical JSON")
}
