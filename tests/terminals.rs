//! The service on a tmux server of a test's own, shared by the files of tests that open terminal sessions.

use std::collections::HashMap;
use std::path::Path;

use crate::scratch::Scratch;
use crate::support;

pub const TOKEN: &str = "terminals-test";

/// The tmux server on a test's own socket, killed when the test ends, whether the test passes or panics.
pub struct TmuxServer(String);

impl TmuxServer {
  pub fn socket(&self) -> &str {
    &self.0
  }
}

impl Drop for TmuxServer {
  fn drop(&mut self) {
    let _ = std::process::Command::new("tmux").args(["-L", &self.0, "kill-server"]).output();
  }
}

/// The service on a tmux socket of its own, its settings folder a scratch one: its address, and the folder and
/// the tmux server it stands on, which the test holds while it asks the service.
pub async fn service(area: &str, name: &str) -> (String, Scratch, TmuxServer) {
  let scratch = Scratch::new(area, name);
  let socket = format!("bmo-remote-{area}-{}-{name}", std::process::id());
  let config = Path::new(env!("CARGO_MANIFEST_DIR")).join("deploy/tmux.conf");
  let environment = HashMap::from([
    ("BMO_REMOTE_SERVER__TOKEN".to_owned(), TOKEN.to_owned()),
    ("BMO_REMOTE_TERMINAL__SOCKET".to_owned(), socket.clone()),
    ("BMO_REMOTE_TERMINAL__CONFIG".to_owned(), config.display().to_string()),
  ]);
  let address = support::serve(&scratch, environment, None).await;

  (address, scratch, TmuxServer(socket))
}
