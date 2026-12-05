//! The desktop sidecar's bearer (`docs/api.md`, 「The desktop sidecar」): minted in the platform's credential
//! form, the prefix and a random run the shared secret shapes' `sk-key` shape takes (`sk-` and twenty or more
//! of `[A-Za-z0-9_-]`). The shapes crate is no base library this repository may depend on, so the form is
//! checked here.

use bmo_remote::desktop::sidecar::{TOKEN_PREFIX, fresh_token};

#[test]
fn a_fresh_bearer_is_in_the_sk_key_form() {
  let token = fresh_token();
  let random = token.strip_prefix(TOKEN_PREFIX).expect("the bearer begins with the prefix");
  let after_sk = token.strip_prefix("sk-").expect("the prefix begins with sk-");

  assert_eq!(random.len(), 64, "{token} carries 64 random digits");
  assert!(random.chars().all(|digit| digit.is_ascii_hexdigit()), "{token} is hex after the prefix");
  assert!(after_sk.len() >= 20, "{token} is long enough for the shape");
  assert!(
    after_sk
      .chars()
      .all(|letter| letter.is_ascii_alphanumeric() || letter == '_' || letter == '-'),
    "{token} holds only the shape's letters after sk-"
  );
}
