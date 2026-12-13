//! What a unit's own key reaches (`docs/api.md`, 「Units」): a call whose bearer is neither the service's token nor
//! the console's credential is judged on the relation its route asks, held by the unit, and, on a route of the
//! screen, also by the person `Owner-Key` names.

use axum::http::{HeaderMap, Method, StatusCode};

use crate::clients::web::Accounts;
use crate::http::{Refused, UNAUTHORIZED};

/// Every route and socket of the screen.
pub const SCREENS: &str = "remote/screen:*";
/// The health route.
pub const HEALTH: &str = "remote/health:root";
/// The console's own standing: the key holding it is the console's, whose routes the face guards.
pub const CONSOLE: &str = "remote/console:root";

pub const VIEWER: &str = "viewer";
pub const EDITOR: &str = "editor";

/// What a route asks of a unit's key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Asked {
  pub relation: &'static str,
  pub object: &'static str,
  /// Whether the route is a person's, held by the person the call names too.
  pub personal: bool,
}

impl Asked {
  /// A route of the screen: `editor` where it changes something or opens a terminal or the desktop.
  pub const fn screen(changes: bool) -> Self {
    Self {
      relation: if changes { EDITOR } else { VIEWER },
      object: SCREENS,
      personal: true,
    }
  }

  /// The route of the given method on the screen: a `GET` reads, every other method changes.
  pub fn of(method: &Method) -> Self {
    Self::screen(*method != Method::GET)
  }
}

/// Lets the call under `key` on where the unit holds what the route asks. Where no account service is named, no
/// key is taken.
pub async fn admit(
  accounts: Option<&Accounts>,
  asked: Asked,
  key: &str,
  headers: &HeaderMap,
) -> Result<(), Refused> {
  let Some(accounts) = accounts else {
    return Err(Refused::new(StatusCode::UNAUTHORIZED, UNAUTHORIZED, "a missing or wrong bearer"));
  };
  let person = match asked.personal {
    true => Some(person(headers)?),
    false => None,
  };
  // The person's own check never reads the unit's line, so the unit's is asked beside it.
  let own = accounts.holds(key, asked.relation, asked.object, None);
  let theirs = async {
    match &person {
      Some(person) => accounts.holds(key, asked.relation, asked.object, Some(person)).await,
      None => Ok(true),
    }
  };
  let (own, theirs) = tokio::join!(own, theirs);

  match own.and_then(|own| Ok(theirs? && own)) {
    Ok(true) => Ok(()),
    Ok(false) => Err(forbidden(format!(
      "the call's key does not hold {} on {}",
      asked.relation, asked.object
    ))),
    Err(why) => Err(Refused::new(StatusCode::BAD_GATEWAY, "access-unchecked", why)),
  }
}

/// The person `Owner-Key` names, as the account service's subject.
fn person(headers: &HeaderMap) -> Result<String, Refused> {
  headers
    .get("owner-key")
    .and_then(|value| value.to_str().ok())
    .and_then(|value| value.trim().parse::<i64>().ok())
    .filter(|id| *id > 0)
    .map(|id| format!("user:{id}"))
    .ok_or_else(|| forbidden("a route of a person with no account id in Owner-Key".to_owned()))
}

fn forbidden(why: String) -> Refused {
  Refused::new(StatusCode::FORBIDDEN, "forbidden", why)
}
