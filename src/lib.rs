//! The remote service: the console's terminal sessions on this machine, held by a tmux server of their own,
//! and this machine's desktop, reached over RDP through a relay the browser's client speaks RDCleanPath to
//! (`docs/remote.md`, `docs/api.md`).

pub mod account;
pub mod attach;
pub mod callers;
pub mod client;
pub mod clients;
pub mod command;
pub mod console;
pub mod declared;
pub mod desktop;
pub mod health;
pub mod http;
pub mod openapi;
pub mod settings;
pub mod store;
pub mod terminal;
pub mod wire;

use std::io;
use std::sync::Arc;

use tokio::net::TcpListener;

use crate::account::Account;
use crate::clients::web::Accounts;
use crate::desktop::sidecar::Sidecar;
use crate::http::Standing;
use crate::settings::Settings;
use crate::store::Store;

/// The version this build answers with: the set's, which the testbed hands the build as `BMO_VERSION`, else
/// the manifest's placeholder (bmo-chat's `docs/conventions.md`, 「Versions」).
pub const VERSION: &str = match option_env!("BMO_VERSION") {
  Some(version) => version,
  None => env!("CARGO_PKG_VERSION"),
};

/// Opens the store, reads the account, reads the environment a terminal client is handed, stands the console
/// face and starts the desktop sidecar, then answers the routes on the settings' address until the process is
/// told to stop. A console face that cannot stand leaves the console's credential taken nowhere and every other
/// route answered to the service's own token and to a unit's key.
pub async fn serve(settings: Settings) -> Result<(), String> {
  let store = Store::open(&settings.store.path).await.map_err(|why| why.to_string())?;
  let account = Account::current()?;
  let environment = terminal::tmux::client_environment().map_err(|why| why.to_string())?;
  let terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    .map_err(|why| format!("the terminate signal could not be listened for: {why}"))?;
  let listen = settings.server.listen;
  let accounts = accounts();
  let keyed = accounts.clone().map(|accounts| console::keyed(accounts, &settings.server.token));
  let face = match console::face(&settings.console.folder, &settings.console.token, keyed) {
    Ok(face) => Some(face),
    Err(why) => {
      eprintln!("bmo-remote: the console face is not served: {why}");
      None
    }
  };

  let sidecar = Sidecar::start(&settings, &account);
  let standing = Standing::new(settings, store, account, sidecar, environment).keyed_by(accounts.clone());
  let router = http::router(standing, face).map_err(|faults| faults.join("; "))?;
  let listener = TcpListener::bind(listen)
    .await
    .map_err(|why| format!("{listen} could not be listened on: {why}"))?;

  if let Some(accounts) = accounts {
    let address = bmo_app_attach::address_of(listener.local_addr().map_err(|why| why.to_string())?);
    tokio::spawn(async move {
      declared::keep_declared(Arc::clone(&accounts), declared::PAUSE).await;
      if let Err(why) = accounts.attach(&address, declared::PAUSE).await {
        eprintln!("bmo-remote: the attachment was not stated: {why}");
      }
    });
  }

  // Both roads answer this router: the address configured, and the machine's socket beside its port.
  bmo_app_transport::serving(listener, router)
    .with_graceful_shutdown(stopped(terminate))
    .await
    .map_err(|why: io::Error| why.to_string())
}

/// The account service the data root names, or none where it names none, said once: the service then takes no
/// unit's key and declares nothing.
fn accounts() -> Option<Arc<Accounts>> {
  let root = declared::data_root(std::env::var_os("BMO_DATA_DIR"), std::env::var_os("HOME"));
  let read = root
    .ok_or_else(|| "neither BMO_DATA_DIR nor HOME is set".to_owned())
    .and_then(|root| Accounts::read(&root));

  match read {
    Ok(accounts) => Some(Arc::new(accounts)),
    Err(why) => {
      eprintln!("bmo-remote: no unit's key is taken: {why}");
      None
    }
  }
}

/// Resolves once the process is told to stop: an interrupt, or the service manager's terminate.
async fn stopped(mut terminate: tokio::signal::unix::Signal) {
  let interrupt = async {
    let _ = tokio::signal::ctrl_c().await;
  };

  tokio::select! {
    () = interrupt => {}
    _ = terminate.recv() => {}
  }
}
