//! What the unit declares to the account service: its own `relations.toml` read, the lines held to the unit's own
//! namespace and to the subjects a declaration may name, the declaration made under its key, asked again while the
//! account service fails and given up where it refuses, and where the data root and the account service are read
//! from (`docs/api.md`, 「Units」).

use std::ffi::OsString;
use std::path::PathBuf;
use std::time::Duration;

use bmo_remote::clients::web::Accounts;
use bmo_remote::declared::{data_root, declare, lines};

use crate::scratch::Scratch;
use crate::support::{self, WEB_TOKEN, keep_key};

#[test]
fn every_line_stands_in_the_units_own_namespace_with_a_subject_a_declaration_may_name() {
  let lines = lines().expect("relations.toml reads");

  assert!(!lines.is_empty());

  for line in &lines {
    let (namespace, rest) = line.object.split_once('/').expect("an object is <namespace>/<kind>:<id>");
    let (_, id) = rest.split_once(':').expect("an object is <namespace>/<kind>:<id>");
    let subject = line.subject.as_str();
    let service = subject.strip_prefix("service:").is_some_and(|name| !name.is_empty());

    assert!(namespace == "remote" || subject == "service:remote", "{}", line.object);
    assert!(!id.is_empty() && !line.why.trim().is_empty(), "{}", line.object);
    assert!(service, "no person holds a line here: {subject}");
  }
}

#[test]
fn the_data_root_is_the_one_named_else_the_one_under_the_home() {
  let text = |value: &str| Some(OsString::from(value));

  assert_eq!(data_root(text("/srv/data"), text("/home/tester")), Some(PathBuf::from("/srv/data")));
  assert_eq!(
    data_root(text(""), text("/home/tester")),
    Some(PathBuf::from("/home/tester/.local/share/bmo/data"))
  );
  assert_eq!(data_root(None, None), None);
}

#[test]
fn the_account_service_is_read_from_the_data_roots_web_settings() {
  let scratch = Scratch::new("declared", "web");
  let root = scratch.path();

  assert!(Accounts::read(root).is_err_and(|why| why.contains("web.toml")));

  std::fs::create_dir_all(root.join("env")).expect("the folder is made");
  std::fs::write(root.join("env/web.toml"), "[server]\nlisten = \"127.0.0.1:3000\"\n").expect("written");
  assert!(Accounts::read(root).is_err_and(|why| why.contains("server.token")));

  std::fs::write(root.join("env/web.toml"), "[server]\nlisten = \"0.0.0.0:3000\"\ntoken = \"t\"\n")
    .expect("written");
  assert!(Accounts::read(root).is_ok());
}

#[tokio::test]
async fn the_unit_declares_its_lines_under_its_key_asking_again_while_the_account_service_fails() {
  let scratch = Scratch::new("declared", "declare");
  let (address, stand) = support::accounts().await;
  *stand.declarations.lock().expect("statuses") = vec![503, 500];
  let accounts = Accounts::new(&address, WEB_TOKEN, scratch.path()).expect("the client");
  keep_key(scratch.path(), "remote", "key-remote");

  declare(&accounts, Duration::ZERO).await.expect("the third ask is taken");

  let heard = stand.heard.lock().expect("the ledger").clone();
  assert_eq!(heard.len(), 3);
  assert_eq!((heard[2].bearer.as_str(), heard[2].caller_key.as_str()), (WEB_TOKEN, "key-remote"));
  assert_eq!(heard[2].body["relations"].as_array().map(Vec::len), Some(lines().expect("lines").len()));
}

#[tokio::test]
async fn a_refused_declaration_and_a_unit_with_no_key_ask_no_further() {
  let scratch = Scratch::new("declared", "refused");
  let (address, stand) = support::accounts().await;
  *stand.declarations.lock().expect("statuses") = vec![400];
  let accounts = Accounts::new(&address, WEB_TOKEN, scratch.path()).expect("the client");

  assert!(declare(&accounts, Duration::ZERO).await.is_err_and(|why| why.contains("key")));
  assert!(stand.heard.lock().expect("the ledger").is_empty());

  keep_key(scratch.path(), "remote", "key-remote");

  assert!(declare(&accounts, Duration::ZERO).await.is_err_and(|why| why.contains("400")));
  assert_eq!(stand.heard.lock().expect("the ledger").len(), 1);
}
