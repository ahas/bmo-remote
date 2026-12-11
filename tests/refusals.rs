//! What the service refuses to start on instead of standing in a value: a settings folder nothing names, and a
//! terminal client's environment without a UTF-8 `LANG` or a `HOME` (`docs/remote.md`, 「Terminal sessions」).

use std::ffi::OsString;
use std::io;
use std::path::PathBuf;

use bmo_remote::settings::{SETTINGS_FOLDER, SettingsError, folder};
use bmo_remote::terminal::tmux::client_environment_of;

fn lookup(written: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
  move |name| written.iter().find(|(key, _)| *key == name).map(|(_, value)| (*value).to_owned())
}

#[test]
fn the_settings_folder_is_the_one_named_else_the_one_above_the_binary_and_otherwise_none() {
  let named = folder(Some(OsString::from("/srv/tester")), Ok(PathBuf::from("/opt/release/bin/bmo-remote")));
  assert_eq!(named.unwrap(), PathBuf::from("/srv/tester"));

  let above = folder(Some(OsString::new()), Ok(PathBuf::from("/opt/release/bin/bmo-remote")));
  assert_eq!(above.unwrap(), PathBuf::from("/opt/release"));
}

#[test]
fn a_settings_folder_no_variable_or_binary_names_is_refused_naming_the_variable() {
  let rootless = folder(None, Ok(PathBuf::from("/bmo-remote"))).unwrap_err();
  assert!(matches!(rootless, SettingsError::NoFolder(_)));
  assert!(rootless.to_string().contains(SETTINGS_FOLDER), "{rootless}");
  assert!(rootless.to_string().contains("/bmo-remote"), "{rootless}");

  let unknown = folder(None, Err(io::Error::other("no such link"))).unwrap_err();
  assert!(unknown.to_string().contains(SETTINGS_FOLDER), "{unknown}");
  assert!(unknown.to_string().contains("no such link"), "{unknown}");
}

#[test]
fn a_client_without_a_utf8_lang_is_refused_naming_it() {
  let unset = client_environment_of(lookup(&[("HOME", "/home/tester")])).unwrap_err();
  assert!(unset.0.contains("LANG") && unset.0.contains("it is not set"), "{}", unset.0);

  let other = client_environment_of(lookup(&[("LANG", "C"), ("HOME", "/home/tester")])).unwrap_err();
  assert!(other.0.contains("LANG") && other.0.contains("(C)"), "{}", other.0);
}

#[test]
fn a_client_without_a_home_is_refused_naming_it() {
  let unset = client_environment_of(lookup(&[("LANG", "en_US.UTF-8")])).unwrap_err();
  assert!(unset.0.contains("HOME is not set"), "{}", unset.0);

  let empty = client_environment_of(lookup(&[("LANG", "en_US.UTF-8"), ("HOME", "")])).unwrap_err();
  assert!(empty.0.contains("HOME is not set"), "{}", empty.0);
}

#[test]
fn a_client_with_both_is_handed_them_beside_the_default_path() {
  let handed =
    client_environment_of(lookup(&[("LANG", "en_US.utf8"), ("HOME", "/home/tester"), ("USER", "tester")]))
      .unwrap();
  let value = |name: &str| handed.iter().find(|(key, _)| key == name).map(|(_, value)| value.as_str());

  assert_eq!(value("LANG"), Some("en_US.utf8"));
  assert_eq!(value("HOME"), Some("/home/tester"));
  assert_eq!(value("USER"), Some("tester"));
  assert_eq!(value("PATH"), Some("/bin:/usr/bin"));
}
