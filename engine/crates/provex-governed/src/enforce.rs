//! What the engine can hold a run to (ADR-C05 D9). A contract that asks for more is refused before
//! any step and any call of a model.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use aegis_lang::{Language, Profiles};
use provex_contract::{Hook, RunContract};

use crate::RejectReason;

/// The tools behind `file_editor`: read, search and change files.
const FILE_EDITOR: [&str; 12] = [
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
/// The tools behind `terminal`. The engine has no shell.
const TERMINAL: [&str; 1] = ["run_tests"];

/// How the engine holds the run to its contract.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Enforced {
    /// The only tools the model gets.
    pub tools: Vec<&'static str>,
    /// The language of `repo_path`.
    pub language: Language,
}

/// Checks what the contract grants and asks for. `workspace` is the clone of the repository.
pub fn enforce(
    contract: &RunContract,
    workspace: &Path,
    profiles: &Profiles,
) -> Result<Enforced, RejectReason> {
    let tools = tools(contract)?;
    if contract.interceptors.iter().any(|i| is_of_a_tool(i.hook)) {
        return Err(RejectReason::InterceptorNotEnforceable);
    }
    let language = folder(workspace, &contract.repo_path)
        .and_then(|folder| language(&folder, profiles))
        .ok_or(RejectReason::FolderNotEnforceable)?;
    Ok(Enforced { tools, language })
}

/// The engine's tools for the codes of the platform (`AGENT_TOOLS`).
fn tools(contract: &RunContract) -> Result<Vec<&'static str>, RejectReason> {
    let refused = RejectReason::ToolNotEnforceable;
    // The engine does not call tools through the gateway of the run yet.
    if !contract.tool_grants.is_empty() {
        return Err(refused);
    }
    let opened = contract
        .allowed_tools
        .iter()
        .map(|code| match code.as_str() {
            "file_editor" => Ok(&FILE_EDITOR[..]),
            "terminal" => Ok(&TERMINAL[..]),
            // It grants nothing the engine would have to limit.
            "task_tracker" => Ok(&[][..]),
            _ => Err(refused),
        })
        .collect::<Result<Vec<_>, _>>()?
        .concat();
    // Without the editor the engine cannot do its work.
    if opened.contains(&"edit") {
        Ok(opened)
    } else {
        Err(refused)
    }
}

/// The tools of the engine do not pass a gateway that would apply these. Those of the model are
/// LiteLLM's to apply, and the runner's to check.
fn is_of_a_tool(hook: Hook) -> bool {
    match hook {
        Hook::PreTool | Hook::PostTool => true,
        Hook::PreLlm | Hook::DuringLlm | Hook::PostLlm => false,
    }
}

/// The folder `repo_path` of the workspace, when it is one and no symlink is on the way.
fn folder(workspace: &Path, repo_path: &str) -> Option<PathBuf> {
    let mut folder = workspace.to_path_buf();
    for part in Path::new(repo_path).components() {
        let Component::Normal(name) = part else {
            return None;
        };
        folder.push(name);
        if !fs::symlink_metadata(&folder).ok()?.is_dir() {
            return None;
        }
    }
    Some(folder)
}

/// The one language whose marker files are in the folder. It reads names only, no content.
fn language(folder: &Path, profiles: &Profiles) -> Option<Language> {
    let names = file_names(folder).ok()?;
    match profiles.detect(names.iter().map(String::as_str))[..] {
        [language] => Some(language),
        _ => None,
    }
}

fn file_names(folder: &Path) -> io::Result<Vec<String>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        // A marker is never a name that is not UTF-8.
        if entry.file_type()?.is_file()
            && let Ok(name) = entry.file_name().into_string()
        {
            names.push(name);
        }
    }
    Ok(names)
}
