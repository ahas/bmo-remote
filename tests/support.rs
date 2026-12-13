//! What the key tests share: a stand-in account service and a data root holding the unit's key.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::Json;
use axum::routing::{post, put};
use bmo_chain::Designed;
use bmo_remote::declared::lines;
use serde_json::{Value, json};

/// The token the stand-in's `env/web.toml` names.
pub const WEB_TOKEN: &str = "web-token";
/// The platform administrator, who holds every person's right.
pub const ADMIN: &str = "1";
/// A person who is no administrator.
pub const MEMBER: &str = "2";

/// The keys the stand-in knows, each the key `key-<unit>` of the unit it names.
const UNITS: [&str; 5] = ["web", "testbed", "acting", "reader", "other"];

/// The key of the unit `unit`.
pub fn key_of(unit: &str) -> String {
  format!("key-{unit}")
}

/// One ask the stand-in heard: its bearer, its `Caller-Key` and its body.
#[derive(Clone, Debug)]
pub struct Heard {
  pub bearer: String,
  pub caller_key: String,
  pub body: Value,
}

#[derive(Default)]
pub struct Stand {
  pub heard: Mutex<Vec<Heard>>,
  /// Statuses the next declarations are answered with, 200 past them.
  pub declarations: Mutex<Vec<u16>>,
  pub refuses_key: Mutex<bool>,
  pub down: Mutex<bool>,
}

fn relation_implies(given: &str, asked: &str) -> bool {
  given == asked || (given == "editor" && asked == "viewer")
}

/// The unit's own lines and, past the design, the ones the tests give the units standing for a caller without one.
fn granted() -> Vec<Designed> {
  let line = |subject: &str, relation: &str, object: &str| Designed {
    subject: subject.into(),
    relation: relation.into(),
    object: object.into(),
    why: "test".into(),
  };
  let mut all = lines().expect("relations.toml reads");

  all.push(line("service:acting", "act_for", "remote/user:*"));
  all.push(line("service:reader", "act_for", "remote/user:*"));
  all.push(line("service:reader", "viewer", "remote/screen:*"));
  all
}

fn service_holds(unit: &str, relation: &str, object: &str) -> bool {
  let subject = format!("service:{unit}");

  granted().iter().any(|line| {
    line.subject == subject && line.object == object && relation_implies(&line.relation, relation)
  })
}

async fn check(
  State(stand): State<Arc<Stand>>,
  headers: HeaderMap,
  Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
  let heard = heard_of(&headers, body.clone());
  let keyed = !heard.caller_key.is_empty();
  stand.heard.lock().expect("the ledger").push(heard);

  if *stand.down.lock().expect("down") {
    return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({})));
  }
  if keyed && *stand.refuses_key.lock().expect("refuses") {
    return (StatusCode::FORBIDDEN, Json(json!({})));
  }

  let text = |key: &str| body[key].as_str().unwrap_or_default().to_owned();
  let keys: HashMap<String, &str> = UNITS.iter().map(|unit| (key_of(unit), *unit)).collect();
  let Some(unit) = keys.get(&text("key")) else {
    return (StatusCode::OK, Json(json!({ "caller": null, "holds": false })));
  };
  // Under `for` the account service asks whether the unit acts for the person and whether they hold it, never the
  // unit's own line on the object.
  let holds = match body["for"].as_str() {
    None => service_holds(unit, &text("relation"), &text("object")),
    Some(person) => service_holds(unit, "act_for", "remote/user:*") && person == format!("user:{ADMIN}"),
  };

  (StatusCode::OK, Json(json!({ "caller": unit, "holds": holds })))
}

async fn declare(
  State(stand): State<Arc<Stand>>,
  headers: HeaderMap,
  Json(body): Json<Value>,
) -> StatusCode {
  stand.heard.lock().expect("the ledger").push(heard_of(&headers, body));
  let mut statuses = stand.declarations.lock().expect("the statuses");

  if statuses.is_empty() {
    StatusCode::OK
  } else {
    StatusCode::from_u16(statuses.remove(0)).expect("a status")
  }
}

fn heard_of(headers: &HeaderMap, body: Value) -> Heard {
  let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok()).unwrap_or_default();

  Heard {
    bearer: header("authorization").trim_start_matches("Bearer ").to_owned(),
    caller_key: header("caller-key").to_owned(),
    body,
  }
}

/// A stand-in account service, and the address it answers at.
pub async fn accounts() -> (String, Arc<Stand>) {
  let stand = Arc::new(Stand::default());
  let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("a port is taken");
  let address = format!("http://{}", listener.local_addr().expect("the port is known"));
  let router = Router::new()
    .route("/callers/check", post(check))
    .route("/relations/designed", put(declare))
    .with_state(stand.clone());

  tokio::spawn(async move { axum::serve(listener, router).await });

  (address, stand)
}

/// The key `unit` calls under, kept where the data root's identity keys stand.
pub fn keep_key(root: &Path, unit: &str, key: &str) {
  let folder = root.join("env/identity");

  std::fs::create_dir_all(&folder).expect("the folder is made");
  std::fs::write(folder.join(format!("{unit}.token")), key).expect("the key is kept");
}
