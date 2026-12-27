//! Run Contract (schema 6) and Run Event (schema 1) for the engine.
//!
//! The source of truth is `contracts/schema/*.schema.json`. The types will be generated from it
//! (M0 task "contracts/"); until then this crate only pins the schema numbers and runs the shared
//! fixtures, so both sides read the same files from the first commit.

/// The Run Contract schema the engine accepts. Any other value is refused (`schema_unsupported`).
pub const RUN_CONTRACT_SCHEMA_VERSION: u64 = 6;
/// The Run Event envelope schema the engine writes.
pub const RUN_EVENT_SCHEMA_VERSION: u64 = 1;

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn fixtures(dir: &str) -> Vec<(String, serde_json::Value)> {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../../contracts/fixtures")
            .join(dir);
        let mut out: Vec<_> = fs::read_dir(&root)
            .unwrap_or_else(|e| panic!("read {}: {e}", root.display()))
            .map(|entry| entry.expect("dir entry").path())
            .filter(|p| p.extension().is_some_and(|x| x == "json"))
            .map(|p| {
                let name = p.file_name().expect("name").to_string_lossy().into_owned();
                let text = fs::read_to_string(&p).expect("read fixture");
                (name, serde_json::from_str(&text).expect("fixture is JSON"))
            })
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    #[test]
    fn valid_contracts_carry_schema_6() {
        let contracts: Vec<_> = fixtures("valid")
            .into_iter()
            .filter(|(name, _)| name.starts_with("contract"))
            .collect();
        assert!(!contracts.is_empty(), "no contract fixtures found");
        for (name, value) in contracts {
            assert_eq!(
                value["schema_version"].as_u64(),
                Some(RUN_CONTRACT_SCHEMA_VERSION),
                "{name}"
            );
        }
    }

    #[test]
    fn valid_events_carry_schema_1() {
        for (name, value) in fixtures("valid")
            .into_iter()
            .filter(|(n, _)| n.starts_with("event"))
        {
            assert_eq!(
                value["event_schema"].as_u64(),
                Some(RUN_EVENT_SCHEMA_VERSION),
                "{name}"
            );
        }
    }
}
