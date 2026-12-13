//! What the unit's own design allows, declared to the account service (`relations.toml`, `docs/api.md`, 「Units」):
//! the unit declares under its own key once it starts, and the whole list replaces what it declared before.

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use bmo_chain::{Designed, read_designed};

use crate::clients::web::Accounts;

/// The unit's relations, as the file at the repository's root states them.
pub const RELATIONS: &str = include_str!("../relations.toml");

/// How long a declaration the account service did not take waits before it is made again.
pub const PAUSE: Duration = Duration::from_secs(5);

/// The lines of the unit's own `relations.toml`.
pub fn lines() -> Result<Vec<Designed>, String> {
  read_designed(RELATIONS)
}

/// The data root the deployment keeps its keys and its account service's settings under: the one `named` gives,
/// else the one under `home`.
pub fn data_root(named: Option<OsString>, home: Option<OsString>) -> Option<PathBuf> {
  named.filter(|named| !named.is_empty()).map(PathBuf::from).or_else(|| {
    home
      .filter(|home| !home.is_empty())
      .map(|home| PathBuf::from(home).join(".local/share/bmo/data"))
  })
}

/// The relations declared as soon as the account service answers, asked again after `pause` while it does not.
pub async fn declare(accounts: &Accounts, pause: Duration) -> Result<(), String> {
  accounts.declare(&lines()?, pause).await
}

/// The declaration made beside the serving: a failure is said once in the journal and the unit serves all the same.
pub async fn keep_declared(accounts: Arc<Accounts>, pause: Duration) {
  if let Err(why) = declare(&accounts, pause).await {
    eprintln!("bmo-remote: the relations were not declared: {why}");
  }
}
