//! The step images built with this image of the engine (ADR-C05 D2). The runner reads the same JSON
//! from the label `dev.provex.step-images`, which a process in the container cannot see.

use std::collections::{BTreeMap, BTreeSet};

use aegis_lang::Profile;
use provex_contract::{ImageDigest, Key};
use serde::Deserialize;

use crate::StepImage;

const VERSION: u32 = 1;
/// The image of a profile in `standalone`, and the one built from the same Dockerfile here.
const PROFILE_PREFIX: &str = "aegis-sandbox-";
const STEP_PREFIX: &str = "step-";

/// The list has not the form of ADR-C05 D2.
#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
#[error("not a list of step images")]
pub struct StepImagesError;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    version: u32,
    images: BTreeMap<String, Entry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    name: String,
    caches: BTreeMap<String, String>,
    /// For the runner alone.
    #[serde(rename = "writable")]
    _writable: Vec<String>,
}

#[derive(Clone, Debug)]
struct Listed {
    image: StepImage,
    /// Where the caches are mounted.
    paths: BTreeSet<String>,
}

/// By name.
#[derive(Clone, Debug)]
pub struct StepImages(BTreeMap<String, Listed>);

impl StepImages {
    pub fn from_json(json: &[u8]) -> Result<Self, StepImagesError> {
        let list: List = serde_json::from_slice(json).map_err(|_| StepImagesError)?;
        let count = list.images.len();
        if list.version != VERSION || count == 0 {
            return Err(StepImagesError);
        }
        let images = list
            .images
            .into_iter()
            .map(|(digest, entry)| {
                let digest = ImageDigest::try_from(digest).map_err(|_| StepImagesError)?;
                let caches = (entry.caches.keys())
                    .map(|name| Key::try_from(name.as_str()).map_err(|_| StepImagesError))
                    .collect::<Result<_, _>>()?;
                let listed = Listed {
                    image: StepImage { digest, caches },
                    paths: entry.caches.into_values().collect(),
                };
                Ok((entry.name, listed))
            })
            .collect::<Result<BTreeMap<_, _>, _>>()?;
        // Two images of one name: nobody could say which one a profile means.
        if images.len() != count {
            return Err(StepImagesError);
        }
        Ok(Self(images))
    }

    /// The image for the steps of `profile`. `None` when there is none, or when its caches are not
    /// those of the profile.
    pub fn of(&self, profile: &Profile) -> Option<&StepImage> {
        let sandbox = &profile.sandbox;
        let name = sandbox.image.strip_prefix(PROFILE_PREFIX)?;
        let listed = self.0.get(&format!("{STEP_PREFIX}{name}"))?;
        // The other cache folders are in the tree.
        let wanted = sandbox.cache_dirs.iter().filter(|dir| dir.starts_with('/'));
        (listed.paths.iter().eq(wanted.collect::<BTreeSet<_>>())).then_some(&listed.image)
    }
}
