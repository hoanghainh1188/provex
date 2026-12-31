//! Writes `provex-contract/src/generated.rs` from the codegen view of the contract schemas.
//!
//! It is a crate of its own because it must still build when the generated types do not (ADR-C02
//! D3). Run it with `just gen-contracts`.

use std::error::Error;
use std::fs;
use std::iter;
use typify::{TypeSpace, TypeSpaceSettings};

const VIEW: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../contracts/generated/codegen.schema.json"
);
const OUTPUT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../provex-contract/src/generated.rs"
);
const HEADER: &str = "// Generated from contracts/schema by `just gen-contracts`. Do not edit.\n";

fn generate() -> Result<String, Box<dyn Error>> {
    let schema = serde_json::from_str(&fs::read_to_string(VIEW)?)?;
    let mut settings = TypeSpaceSettings::default();
    // Written by hand, so that `{:?}` does not show the key.
    settings.with_replacement("VirtualKey", "crate::VirtualKey", iter::empty());
    let mut types = TypeSpace::new(&settings);
    types.add_root_schema(schema)?;
    let file = syn::parse2(types.to_stream()?)?;
    Ok(format!("{HEADER}{}", prettyplease::unparse(&file)))
}

fn main() -> Result<(), Box<dyn Error>> {
    fs::write(OUTPUT, generate()?)?;
    println!("wrote engine/crates/provex-contract/src/generated.rs");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn committed_types_are_up_to_date() {
        let committed = fs::read_to_string(OUTPUT).expect("read generated.rs");
        assert!(
            committed == generate().expect("generate"),
            "generated.rs is stale: run `just gen-contracts`"
        );
    }

    /// CLAUDE.md: no floating point in contracts or money.
    #[test]
    fn types_have_no_floating_point() {
        let code = generate().expect("generate");
        assert!(!code.contains("f64") && !code.contains("f32"));
    }
}
