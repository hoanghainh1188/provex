//! The list of step images the engine has in its own image (#158, ADR-C05 D2).

use std::fs;
use std::path::{Path, PathBuf};

use aegis_lang::{Language, Profile, Profiles};
use provex_governed::StepImages;
use serde_json::{Map, Value, json};

fn docker() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docker")
}

fn digest(n: usize) -> String {
    format!("sha256:{n:064x}")
}

/// What `engine/scripts/build-engine-image.sh` puts together, with made-up digests.
fn shipped() -> Value {
    let mut folders: Vec<_> = fs::read_dir(docker())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|folder| folder.join("step-image.json").is_file())
        .collect();
    folders.sort();
    let images: Map<_, _> = folders
        .iter()
        .enumerate()
        .map(|(n, folder)| {
            let text = fs::read(folder.join("step-image.json")).unwrap();
            let image: Value = serde_json::from_slice(&text).unwrap();
            let name = folder.file_name().unwrap().to_str().unwrap();
            assert_eq!(image["name"], format!("step-{name}"), "the script's tag");
            (digest(n), image)
        })
        .collect();
    json!({ "version": 1, "images": images })
}

fn parse(value: &Value) -> Option<StepImages> {
    StepImages::from_json(value.to_string().as_bytes()).ok()
}

fn profile(language: Language) -> Profile {
    Profiles::builtin().unwrap().get(language).unwrap().clone()
}

#[test]
fn every_supported_profile_has_its_image() {
    let list = shipped();
    let images = parse(&list).unwrap();
    let profiles = Profiles::builtin().unwrap();
    let mut found = 0;
    for language in profiles.languages() {
        let profile = profiles.get(language).unwrap();
        let image = images.of(profile);
        // Its gate needs more than a step container has (ADR-C05 D1).
        if language == Language::OpenTofu {
            assert!(image.is_none());
            continue;
        }
        let image = image.unwrap_or_else(|| panic!("no step image for {language}"));
        let entry = &list["images"][image.digest.as_str()];
        assert_eq!(entry["writable"], json!(profile.sandbox.writable));
        let names: Vec<_> = image.caches.iter().map(|name| name.as_str()).collect();
        let listed: Vec<_> = entry["caches"].as_object().unwrap().keys().collect();
        assert_eq!(names, listed);
        found += 1;
    }
    assert_eq!(found, list["images"].as_object().unwrap().len());
}

#[test]
fn a_profile_with_another_image_or_cache_has_none() {
    let images = parse(&shipped()).unwrap();
    let rust = profile(Language::Rust);
    assert!(images.of(&rust).is_some());
    for image in [
        "step-rust",
        "aegis-sandbox-",
        "aegis-sandbox-rust:1",
        "rust",
    ] {
        let mut other = rust.clone();
        other.sandbox.image = image.into();
        assert!(images.of(&other).is_none(), "{image}");
    }
    let mut more = rust.clone();
    more.sandbox.cache_dirs.push("/opt/cache".into());
    assert!(images.of(&more).is_none());
    let mut fewer = rust;
    fewer.sandbox.cache_dirs.pop();
    assert!(images.of(&fewer).is_none());
}

#[test]
fn a_file_of_another_form_is_refused() {
    let image = json!({ "name": "step-rust", "caches": {}, "writable": [] });
    let list = |digest: &str, image: &Value| json!({ "version": 1, "images": { digest: image } });
    assert!(parse(&list(&digest(1), &image)).is_some());

    let change = |key: &str, value: Value| {
        let mut changed = image.clone();
        changed[key] = value;
        list(&digest(1), &changed)
    };
    for wrong in [
        json!({}),
        json!({ "version": 1, "images": {} }),
        json!({ "version": 2, "images": { digest(1): image } }),
        json!({ "version": 1, "images": { digest(1): image }, "more": 1 }),
        json!({ "version": 1, "images": { digest(1): image, digest(2): image } }),
        list("sha256:1", &image),
        change("caches", json!({ "Not A Name": "/x" })),
        change("caches", json!([])),
        change("more", json!(1)),
    ] {
        assert!(parse(&wrong).is_none(), "{wrong}");
    }
    assert!(StepImages::from_json(b"").is_err());
}
