//! A call under a unit's own key (`docs/api.md`, 「Units」): the account service's word on the key, the person it
//! acts for and what the service's own design (`relations.toml`) gives it, over a stand-in account service. The
//! token and the credential stand as they did.

use std::collections::HashMap;
use std::sync::Arc;

use bmo_remote::clients::web::Accounts;
use serde_json::Value;

use crate::console::{CONSOLE, TOKEN, bundle_folder};
use crate::scratch::Scratch;
use crate::support::{self, ADMIN, MEMBER, Stand, WEB_TOKEN, key_of};

/// The service with its console face, its account service the stand-in.
async fn service(name: &str) -> (String, Arc<Stand>, Scratch) {
  let scratch = Scratch::new("keys", name);
  let folder = scratch.path();
  let bundle = bundle_folder(folder);
  let environment = HashMap::from([
    ("BMO_REMOTE_SERVER__TOKEN".to_owned(), TOKEN.to_owned()),
    ("BMO_REMOTE_CONSOLE__TOKEN".to_owned(), CONSOLE.to_owned()),
    ("BMO_REMOTE_CONSOLE__FOLDER".to_owned(), bundle.display().to_string()),
  ]);
  let (accounts_address, stand) = support::accounts().await;
  let accounts = Arc::new(Accounts::new(&accounts_address, WEB_TOKEN, folder).expect("the client"));
  let address = support::serve(&scratch, environment, Some(accounts)).await;

  (address, stand, scratch)
}

#[tokio::test]
async fn the_consoles_key_reaches_the_screen_for_an_administrator_alone() {
  let (address, _stand, _scratch) = service("screen").await;
  let web = key_of("web");
  let as_admin = async |user: Option<&str>| {
    support::get(&address, "/account", Some(&web), user, Some("administrator")).await
  };

  assert_eq!(as_admin(Some(ADMIN)).await.0, 200);
  let (status, refused) = as_admin(Some(MEMBER)).await;
  assert_eq!(
    (status, refused["code"].as_str()),
    (403, Some("forbidden")),
    "a non-administrator: {refused}"
  );
  for user in [None, Some("someone"), Some("0")] {
    assert_eq!(as_admin(user).await.0, 403, "{user:?}");
  }
  assert_eq!(support::get(&address, "/account", Some(&web), Some(ADMIN), Some("member")).await.0, 403);
}

#[tokio::test]
async fn a_key_holding_no_line_on_the_route_is_refused_though_it_acts_for_the_person() {
  let (address, stand, _scratch) = service("lines").await;
  let asked = async |unit: &str, path: &str| {
    support::get(&address, path, Some(&key_of(unit)), Some(ADMIN), Some("administrator"))
      .await
      .0
  };

  for unit in ["acting", "testbed", "other", "unknown"] {
    assert_eq!(asked(unit, "/account").await, 403, "{unit}");
  }
  // A unit holding the screen's reading alone reads it, and opens no socket.
  assert_eq!(asked("reader", "/account").await, 200);
  for socket in ["/terminals/t-none/socket", "/desktop/socket", "/desktop/pointer", "/desktop/keys"] {
    assert_eq!(asked("reader", socket).await, 403, "{socket}");
    assert_ne!(asked("web", socket).await, 403, "{socket}");
  }
  let checked: Vec<Value> =
    stand.heard.lock().expect("the ledger").iter().map(|heard| heard.body.clone()).collect();
  assert!(checked.iter().any(|body| body["for"] == format!("user:{ADMIN}")));
  assert!(checked.iter().any(|body| body["for"].is_null() && body["object"] == "remote/screen:*"));
}

#[tokio::test]
async fn the_health_and_the_face_open_to_the_key_holding_them() {
  let (address, _stand, _scratch) = service("face").await;
  let status =
    async |path: &str, bearer: &str| support::get(&address, path, Some(bearer), None, None).await.0;

  assert_eq!(status("/health", &key_of("testbed")).await, 200);
  assert_eq!(status("/health", &key_of("web")).await, 403);
  assert_eq!(status("/health", TOKEN).await, 200);
  assert_eq!(status("/health", CONSOLE).await, 401);

  assert_eq!(status("/console-manifest", &key_of("web")).await, 200);
  assert_eq!(status("/console-manifest", &key_of("other")).await, 401);
  // The face takes a bearer that is not its credential for a unit's key, and the service's token is none.
  assert_eq!(status("/console-manifest", TOKEN).await, 401);
}

#[tokio::test]
async fn a_key_is_refused_where_the_account_service_answers_no_check() {
  let (address, stand, _scratch) = service("down").await;
  *stand.down.lock().expect("down") = true;

  let (status, refused) =
    support::get(&address, "/account", Some(&key_of("web")), Some(ADMIN), Some("administrator")).await;

  assert_eq!((status, refused["code"].as_str()), (502, Some("access-unchecked")), "{refused}");
  assert_eq!(support::get(&address, "/account", Some(TOKEN), None, None).await.0, 200);
}
