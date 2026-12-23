//! What this unit states of itself as it serves (bmo-app-sdk's `docs/attach.md`): the console section that opens its screen.

use std::collections::BTreeMap;
use std::net::{Ipv4Addr, SocketAddr};

use bmo_app_attach::{Offer, Section, SectionDefault};
use serde_json::Value;

/// The bundle's words by language.
const PACKS: [(&str, &str); 4] = [
  ("en", include_str!("../client/i18n/en.json")),
  ("ja", include_str!("../client/i18n/ja.json")),
  ("ko", include_str!("../client/i18n/ko.json")),
  ("zh-CN", include_str!("../client/i18n/zh-CN.json")),
];

// The screen's title in every language, at `pointer` of the bundle's words.
fn named(pointer: &str) -> Result<BTreeMap<String, String>, String> {
  PACKS
    .iter()
    .map(|(language, pack)| {
      let words: Value =
        serde_json::from_str(pack).map_err(|why| format!("the words in {language} do not read: {why}"))?;
      let word = words
        .pointer(pointer)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("the words in {language} hold nothing at {pointer}"))?;

      Ok(((*language).to_owned(), word.to_owned()))
    })
    .collect()
}

/// The attachment: the screen's title, and the section `remote`.
pub fn offer() -> Result<Offer, String> {
  Ok(Offer {
    name: named("/remote/title/remote")?,
    icon: "i-material-symbols-devices-outline".to_owned(),
    links: Vec::new(),
    fills: Vec::new(),
    section: Some(Section {
      id: "remote".to_owned(),
      default: SectionDefault::Read,
      writes: false,
      open: Vec::new(),
    }),
    removal: None,
    words: BTreeMap::new(),
  })
}

/// The address a service listening at `listening` states: one listening everywhere is called on the loopback.
pub fn address_of(mut listening: SocketAddr) -> String {
  if listening.ip().is_unspecified() {
    listening.set_ip(Ipv4Addr::LOCALHOST.into());
  }

  format!("http://{listening}")
}
