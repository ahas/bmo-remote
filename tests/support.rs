//! What the tests share: the service on a port of its own and a `GET` of it, a stand-in account service and a
//! data root holding the unit's key.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::Json;
use axum::routing::{post, put};
use bmo_chain::Designed;
use bmo_console_face::{OWNER_KEY_HEADER, OWNER_ROLE_HEADER};
use bmo_remote::account::Account;
use bmo_remote::clients::web::Accounts;
use bmo_remote::console;
use bmo_remote::declared::lines;
use bmo_remote::desktop::sidecar::Sidecar;
use bmo_remote::http::{self, Standing};
use bmo_remote::settings::Settings;
use bmo_remote::store::Store;
use serde_json::{Value, json};

use crate::scratch::Scratch;

/// The service on a loopback port of its own, its settings read from `environment` over the scratch folder and
/// no sidecar standing: its address. A unit's key is asked of `accounts`, and none is taken without it.
pub async fn serve(
  scratch: &Scratch,
  mut environment: HashMap<String, String>,
  accounts: Option<Arc<Accounts>>,
) -> String {
  let folder = scratch.path();

  environment
    .insert("BMO_REMOTE_SIDECAR__FOLDER".to_owned(), folder.join("no-sidecar").display().to_string());

  let settings = Settings::read(folder, Some(environment)).expect("the settings are read");
  let keyed = accounts.clone().map(|accounts| console::keyed(accounts, &settings.server.token));
  let face = console::face(&settings.console.folder, &settings.console.token, keyed).ok();
  let store = Store::open(&settings.store.path).await.expect("the store opens");
  let account = Account::current().expect("the account is read");
  let sidecar = Sidecar::start(&settings, &account);
  let standing =
    Standing::new(settings, store, account, sidecar, scratch.client_environment()).keyed_by(accounts);
  let router = http::router(standing, face).expect("the routes stand");
  let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("a port is taken");
  let address = format!("http://{}", listener.local_addr().expect("the port is known"));

  tokio::spawn(async move { axum::serve(listener, router).await });

  address
}

/// A `GET` of `path` with `bearer`, for the person `user` in `role`, each where it is named: its status and its
/// body.
pub async fn get(
  address: &str,
  path: &str,
  bearer: Option<&str>,
  user: Option<&str>,
  role: Option<&str>,
) -> (u16, Value) {
  let mut request = reqwest::Client::new().get(format!("{address}{path}"));

  if let Some(bearer) = bearer {
    request = request.bearer_auth(bearer);
  }
  if let Some(user) = user {
    request = request.header(OWNER_KEY_HEADER, user);
  }
  if let Some(role) = role {
    request = request.header(OWNER_ROLE_HEADER, role);
  }

  let answer = request.send().await.expect("the service answers");
  let status = answer.status().as_u16();
  let body = answer.bytes().await.expect("the body is read");

  (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
}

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
