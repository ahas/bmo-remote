//! `bmo-remote`: the service and its command in one binary (`docs/api.md`, 「The command」).

use std::process::ExitCode;

use bmo_remote::command::{self, DesktopArgs, NOUNS};
use bmo_remote::settings::Settings;
use clap::{Parser, Subcommand};

#[derive(Parser)]
#[command(name = "bmo-remote", version = bmo_remote::VERSION, about = "Terminal sessions and the remote desktop")]
struct Command {
  #[command(subcommand)]
  word: Word,
}

#[derive(Subcommand)]
enum Word {
  /// Opens the store and answers the routes and sockets.
  Serve,
  /// Whether the service the settings name answers ready; ends 0 where it does.
  Health,
  /// Prints the OpenAPI document the code generates.
  Openapi,
  /// Prints how a console reaches the service, as one JSON object, for a deployment's console probe.
  #[command(name = "console-reach")]
  ConsoleReach,
  /// The nouns this command carries, one a line, as `bmo` asks a unit command.
  Nouns,
  /// The machine's words this command carries.
  Node {
    #[command(subcommand)]
    word: NodeWord,
  },
  /// Which port the desktop relay dials, as `node remote-desktop` tells and sets it.
  #[command(name = "remote-desktop")]
  RemoteDesktop(DesktopArgs),
}

#[derive(Subcommand)]
enum NodeWord {
  /// Which port the desktop relay dials: told with no flag, changed with --port, or back to the settings'
  /// port with --default.
  #[command(name = "remote-desktop")]
  RemoteDesktop(DesktopArgs),
}

#[tokio::main]
async fn main() -> ExitCode {
  // Usage the command does not take ends 1, as every refusal of it does; help and the version end 0.
  let command = match Command::try_parse() {
    Ok(command) => command,
    Err(why) => {
      let _ = why.print();
      return if why.use_stderr() { ExitCode::FAILURE } else { ExitCode::SUCCESS };
    }
  };

  match command.word {
    Word::Nouns => {
      NOUNS.iter().for_each(|noun| println!("{noun}"));
      ExitCode::SUCCESS
    }
    Word::Openapi => match bmo_remote::openapi::openapi_json() {
      Ok(document) => {
        print!("{document}");
        ExitCode::SUCCESS
      }
      Err(why) => ended(Err(format!("the OpenAPI document could not be written: {why}"))),
    },
    Word::Serve => ended(async { bmo_remote::serve(settings()?).await }.await),
    Word::Health => ended(async { bmo_remote::health::ask(&settings()?).await }.await),
    Word::ConsoleReach => {
      ended(settings().map(|settings| println!("{}", command::console_reach(&settings))))
    }
    Word::Node {
      word: NodeWord::RemoteDesktop(asked),
    }
    | Word::RemoteDesktop(asked) => match settings() {
      Ok(settings) => told(command::remote_desktop(settings, asked).await),
      Err(why) => ended(Err(why)),
    },
  }
}

fn settings() -> Result<Settings, String> {
  Settings::load().map_err(|why| why.to_string())
}

/// How a word ended, its refusal said.
fn ended(done: Result<(), String>) -> ExitCode {
  match done {
    Ok(()) => ExitCode::SUCCESS,
    Err(why) => {
      eprintln!("bmo-remote: {why}");
      ExitCode::FAILURE
    }
  }
}

/// What `node remote-desktop` printed, and how it ended.
fn told(done: Result<String, String>) -> ExitCode {
  match done {
    Ok(line) => {
      println!("{line}");
      ExitCode::SUCCESS
    }
    Err(why) => {
      eprintln!("{why}");
      ExitCode::FAILURE
    }
  }
}
