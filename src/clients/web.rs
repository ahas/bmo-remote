//! The account service as this service calls it (bmo-web's `docs/accounts.md`, 「Relations」): whether a unit's key
//! holds a relation, and the relations this unit's design holds, declared. It is named by the `[server]` table of
//! `env/web.toml` under the data root, and called with its token beside the unit's own key.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::attach;
use bmo_chain::{CALLER_KEY, Chain, Designed, identity_key};
use config::{Config, File, FileFormat};
use reqwest::StatusCode;
use serde_json::{Value, json};

/// The namespace the unit's objects and its key stand under.
pub const NAMESPACE: &str = "remote";

/// How long the account service has to answer one call.
const WAIT: Duration = Duration::from_secs(30);

/// The account service: its address, its token and where the unit's own key stands.
#[derive(Debug)]
pub struct Accounts {
  address: String,
  token: String,
  data_root: PathBuf,
  http: reqwest::Client,
  told: AtomicBool,
}

impl Accounts {
  /// The account service the data root's `env/web.toml` names, or why it names none.
  pub fn read(data_root: &Path) -> Result<Self, String> {
    let path = data_root.join("env/web.toml");
    let file = Config::builder()
      .add_source(File::from(path.clone()).format(FileFormat::Toml))
      .build()
      .map_err(|why| format!("{} could not be read: {why}", path.display()))?;
    let named = |key: &str| {
      file
        .get_string(key)
        .ok()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("{} names no {key}", path.display()))
    };
    let listen = named("server.listen")?;
    let address = match listen.rsplit_once(':') {
      Some(("0.0.0.0" | "[::]", port)) => format!("http://127.0.0.1:{port}"),
      _ => format!("http://{listen}"),
    };

    Self::new(&address, &named("server.token")?, data_root)
  }

  /// The account service at `address`, asked with `token` by the unit whose key stands under `data_root`.
  pub fn new(address: &str, token: &str, data_root: &Path) -> Result<Self, String> {
    let http = bmo_app_transport::apply(reqwest::Client::builder().timeout(WAIT), address)
      .build()
      .map_err(|why| format!("the road to the account service {address} does not build: {why}"))?;

    Ok(Self {
      address: address.trim_end_matches('/').to_owned(),
      token: token.to_owned(),
      data_root: data_root.to_path_buf(),
      http,
      told: AtomicBool::new(false),
    })
  }

  /// The unit's attachment stated at `address` under its key, asked again after `pause` while the account
  /// service does not answer.
  pub async fn attach(&self, address: &str, pause: Duration) -> Result<(), String> {
    let key = identity_key(&self.data_root, NAMESPACE)?;

    bmo_app_attach::Account::new(&self.address, &self.token, &key)
      .announce_when_answered(address, &attach::offer()?, pause)
      .await
      .map_err(|why| why.to_string())
  }

  /// The unit's own key, read afresh for each call; none where no key stands.
  fn key(&self) -> Option<String> {
    identity_key(&self.data_root, NAMESPACE).ok()
  }

  /// Whether the unit behind `caller` holds `relation` on `object`, or, for a person `user:<id>`, whether it acts
  /// for them and they hold it. An account service that does not answer is the error, never a yes.
  pub async fn holds(
    &self,
    caller: &str,
    relation: &str,
    object: &str,
    person: Option<&str>,
  ) -> Result<bool, String> {
    let mut body = json!({ "key": caller, "relation": relation, "object": object });

    if let Some(person) = person {
      body["for"] = json!(person);
    }

    let url = format!("{}/callers/check", self.address);
    let sent = |key: Option<String>| {
      let request = self.http.post(&url).bearer_auth(&self.token).json(&body);

      match key {
        Some(key) => request.header(CALLER_KEY, key),
        None => request,
      }
      .send()
    };
    let unreached = |why: reqwest::Error| format!("the account service did not answer: {why}");
    let key = self.key();
    let keyed = key.is_some();
    let mut answer = sent(key).await.map_err(unreached)?;

    if keyed && matches!(answer.status(), StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
      if !self.told.swap(true, Ordering::Relaxed) {
        eprintln!("bmo-remote: the account service refused the unit's key; asked under the token");
      }
      answer = sent(None).await.map_err(unreached)?;
    }

    let status = answer.status();

    if !status.is_success() {
      return Err(format!("the account service answered {status} to the caller check"));
    }

    let answered: Value = answer
      .json()
      .await
      .map_err(|why| format!("the account service's answer does not read: {why}"))?;

    answered["holds"]
      .as_bool()
      .ok_or_else(|| "the account service answered no holds".to_owned())
  }

  /// `lines` declared under the unit's key as soon as the account service answers, asked again after `pause` while
  /// it does not. A missing key or a refusal is the error.
  pub async fn declare(&self, lines: &[Designed], pause: Duration) -> Result<(), String> {
    let key = identity_key(&self.data_root, NAMESPACE)?;
    let chain = Chain::new(&self.address, &self.token, NAMESPACE, WAIT).with_road(bmo_app_transport::apply);

    chain.declare_when_answered(&key, lines, pause).await.map_err(|why| why.to_string())
  }
}
