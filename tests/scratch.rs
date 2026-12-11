//! A test's own folder under the system's temporary folder, shared by every file of tests that writes one.

use std::path::{Path, PathBuf};

use bmo_remote::terminal::tmux::client_environment_of;

/// A test's own folder, made empty when the test takes it and removed with everything in it when the test
/// ends, whether the test passes or panics.
pub struct Scratch(PathBuf);

impl Scratch {
  /// The folder `bmo-remote-<area>-<process>-<name>`: the area is the file of tests, the name the test.
  pub fn new(area: &str, name: &str) -> Self {
    let folder = std::env::temp_dir().join(format!("bmo-remote-{area}-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).expect("the scratch folder is made");

    Self(folder)
  }

  pub fn path(&self) -> &Path {
    &self.0
  }

  /// The environment a tmux client is handed in a test, fixed so no test stands on the runner's `LANG` or
  /// `HOME`: a UTF-8 `LANG` and this folder as the home, with the rest taken from the process as the service
  /// takes it.
  pub fn client_environment(&self) -> Vec<(String, String)> {
    let home = self.0.display().to_string();

    client_environment_of(|name| match name {
      "LANG" => Some("C.UTF-8".to_owned()),
      "HOME" => Some(home.clone()),
      _ => std::env::var(name).ok(),
    })
    .expect("the client environment is read")
  }
}

impl Drop for Scratch {
  fn drop(&mut self) {
    let _ = std::fs::remove_dir_all(&self.0);
  }
}
