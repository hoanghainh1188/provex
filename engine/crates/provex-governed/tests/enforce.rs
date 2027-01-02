//! ADR-C05 D9: a contract that asks for what the engine cannot enforce is refused.

use std::fs;
use std::path::Path;

use aegis_lang::{Language, Profiles};
use provex_governed::{Enforced, RejectReason, accept, enforce};
use serde_json::{Value, json};
use support::{Folder, Signer, an_enforceable_contract};

mod support;

const NOW_MS: i64 = 1_798_358_400_001;

/// What the engine says of `contract` in the workspace `root`.
fn verdict(contract: &Value, root: &Path) -> Result<Enforced, RejectReason> {
    let signer = Signer::new();
    let accepted = accept(&signer.envelope(contract), &signer.keys(1), NOW_MS).expect("accepted");
    let profiles = Profiles::builtin().expect("profiles");
    enforce(accepted.contract(), root, &profiles).expect("a workspace that can be read")
}

/// A workspace with these files; a name that ends in `/` is a folder.
fn workspace(files: &[&str]) -> Folder {
    let folder = Folder::new("enforce");
    for file in files {
        let path = folder.path().join(file);
        if file.ends_with('/') {
            fs::create_dir_all(path).expect("folder");
        } else {
            fs::create_dir_all(path.parent().expect("parent")).expect("folder");
            fs::write(path, "").expect("file");
        }
    }
    folder
}

fn with(field: &str, value: Value) -> Value {
    let mut contract = an_enforceable_contract();
    contract[field] = value;
    contract
}

const FILE_TOOLS: [&str; 12] = [
    "open",
    "goto",
    "scroll_down",
    "scroll_up",
    "find_file",
    "search_text",
    "search_symbol",
    "find_definition",
    "find_references",
    "edit",
    "create_file",
    "delete_file",
];

#[test]
fn the_codes_of_the_platform_open_the_tools_of_the_engine() {
    let rust = workspace(&["Cargo.toml"]);
    let tools = |codes: Value| verdict(&with("allowed_tools", codes), rust.path()).map(|e| e.tools);
    assert_eq!(tools(json!(["file_editor"])), Ok(FILE_TOOLS.to_vec()));
    assert_eq!(
        tools(json!(["file_editor", "task_tracker"])),
        Ok(FILE_TOOLS.to_vec())
    );
    let with_tests = [&FILE_TOOLS[..], &["run_tests"]].concat();
    assert_eq!(
        tools(json!(["file_editor", "task_tracker", "terminal"])),
        Ok(with_tests)
    );
}

#[test]
fn an_unknown_tool_or_a_contract_without_the_editor_is_refused() {
    let rust = workspace(&["Cargo.toml"]);
    for codes in [
        json!([]),
        json!(["terminal"]),
        json!(["task_tracker"]),
        json!(["browser", "file_editor"]),
        // The engine's own names are not the contract's.
        json!(["edit", "file_editor"]),
    ] {
        let refused = verdict(&with("allowed_tools", codes.clone()), rust.path());
        assert_eq!(refused, Err(RejectReason::ToolNotEnforceable), "{codes}");
    }
}

#[test]
fn a_tool_of_the_register_is_refused() {
    let rust = workspace(&["Cargo.toml"]);
    let (_, mut contract) = support::fixtures("valid")
        .into_iter()
        .find(|(name, _)| name == "contract-dev-knowledge.json")
        .expect("a contract with a grant");
    contract["allowed_tools"] = json!(["file_editor", "tool:knowledge"]);
    let refused = verdict(&contract, rust.path());
    assert_eq!(refused, Err(RejectReason::ToolNotEnforceable));
}

#[test]
fn an_interceptor_of_a_tool_is_refused_and_one_of_the_model_is_not() {
    let rust = workspace(&["Cargo.toml"]);
    let contract = an_enforceable_contract();
    assert!(
        contract["interceptors"]
            .as_array()
            .is_some_and(|i| !i.is_empty())
    );
    assert!(verdict(&contract, rust.path()).is_ok());
    for hook in ["pre_tool", "post_tool"] {
        let mut contract = contract.clone();
        let chain = contract["interceptors"].as_array_mut().expect("list");
        let mut last = chain.last().expect("one").clone();
        last["hook"] = json!(hook);
        chain.push(last);
        let refused = verdict(&contract, rust.path());
        assert_eq!(
            refused,
            Err(RejectReason::InterceptorNotEnforceable),
            "{hook}"
        );
    }
}

#[test]
fn the_marker_files_of_the_folder_give_the_language() {
    let root = workspace(&[
        "Cargo.toml",
        "package.json",
        "engine/README.md",
        "engine/a/Cargo.toml",
        "web/package.json",
        "web/tsconfig.json",
    ]);
    let language = |path: &str| {
        verdict(&with("repo_path", json!(path)), root.path()).map(|enforced| enforced.language)
    };
    assert_eq!(language("engine/a"), Ok(Language::Rust));
    // Two markers of one language are still one language.
    assert_eq!(language("web"), Ok(Language::TypeScript));
    for (path, why) in [
        ("", "two languages"),
        ("engine", "no marker; those below do not count"),
        ("missing", "not there"),
        ("Cargo.toml", "not a folder"),
    ] {
        assert_eq!(
            language(path),
            Err(RejectReason::FolderNotEnforceable),
            "{why}"
        );
    }
}

#[test]
fn a_marker_is_a_file() {
    let root = workspace(&["Cargo.toml/"]);
    let refused = verdict(&an_enforceable_contract(), root.path());
    assert_eq!(refused, Err(RejectReason::FolderNotEnforceable));
}

#[cfg(unix)]
#[test]
fn a_folder_behind_a_symlink_is_refused() {
    let outside = workspace(&["a/Cargo.toml"]);
    let root = workspace(&["real/a/Cargo.toml"]);
    let link = |target: &Path, name: &str| {
        std::os::unix::fs::symlink(target, root.path().join(name)).expect("link");
    };
    link(outside.path(), "out");
    link(&root.path().join("real/a"), "last");
    let refused = |path: &str| verdict(&with("repo_path", json!(path)), root.path()).map(drop);
    assert_eq!(refused("real/a"), Ok(()));
    for path in ["out/a", "last"] {
        assert_eq!(
            refused(path),
            Err(RejectReason::FolderNotEnforceable),
            "{path}"
        );
    }
}

/// That is a fault of the engine's container, not of the contract.
#[test]
fn a_workspace_that_cannot_be_read_is_no_refusal() {
    let gone = workspace(&[]).path().to_path_buf();
    let signer = Signer::new();
    let profiles = Profiles::builtin().expect("profiles");
    for path in ["", "a"] {
        let contract = with("repo_path", json!(path));
        let accepted = accept(&signer.envelope(&contract), &signer.keys(1), NOW_MS);
        let accepted = accepted.expect("accepted");
        assert!(enforce(accepted.contract(), &gone, &profiles).is_err());
    }
}
