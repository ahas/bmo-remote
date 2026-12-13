//! The service's calls of the account service under its own key (`docs/api.md`, 「Units」): the key beside the
//! token, a call refused with it made once more under the token alone, and the token alone where the unit has no
//! key.

use bmo_remote::clients::web::Accounts;

use crate::scratch::Scratch;
use crate::support::{self, WEB_TOKEN, keep_key, key_of};

#[tokio::test]
async fn an_account_service_call_carries_the_key_first_and_drops_it_where_refused() {
  let scratch = Scratch::new("retry", "accounts");
  let (address, stand) = support::accounts().await;
  let accounts = Accounts::new(&address, WEB_TOKEN, scratch.path()).expect("the client");
  let call = async || {
    accounts
      .holds(&key_of("web"), "editor", "remote/console:root", None)
      .await
      .expect("an answer");
    std::mem::take(&mut *stand.heard.lock().expect("the ledger"))
      .into_iter()
      .map(|heard| (heard.bearer, heard.caller_key))
      .collect::<Vec<_>>()
  };
  let sent = |key: &str| (WEB_TOKEN.to_owned(), key.to_owned());

  assert_eq!(call().await, [sent("")], "with no key");
  keep_key(scratch.path(), "remote", "key-remote");
  assert_eq!(call().await, [sent("key-remote")]);
  *stand.refuses_key.lock().expect("refuses") = true;
  assert_eq!(call().await, [sent("key-remote"), sent("")], "refused");
}
