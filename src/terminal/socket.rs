//! The terminal socket (`docs/remote.md`, 「The terminal socket」; `docs/api.md`, 「The terminal socket」): one
//! tmux attach client per viewer. The service sends the terminal's bytes as binary frames and control
//! messages as text; every frame from the browser is read as bytes, its first byte saying whether the rest is
//! typed input or a JSON control message.

use std::sync::Arc;

use axum::extract::FromRequestParts;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::http::Method;
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Number, Value, json};

use crate::callers::Asked;
use crate::http::{Call, Refused, Route, Standing};
use crate::terminal::pty::{self, Attach, Event};
use crate::terminal::tmux::is_terminal_id;

/// The first byte of a frame from the browser.
const FRAME_INPUT: u8 = 0;
const FRAME_CONTROL: u8 = 1;

/// Close codes in the range an application owns, and the normal one.
const CLOSE_NOT_FOUND: u16 = 4404;
const CLOSE_FAILED: u16 = 4500;
const CLOSE_NORMAL: u16 = 1000;

/// The code of an id no session has.
const NO_TERMINAL_SESSION: &str = "no-terminal-session";
/// The code of an attach client that could not start.
const ATTACH_FAILED_BECAUSE: &str = "attach-failed-because";
/// The code of an attach client that ended while its session stands.
const TERMINAL_DISCONNECTED: &str = "terminal-disconnected";

/// The size the browser asks for first, where its query names none.
const DEFAULT_COLS: f64 = 80.0;
const DEFAULT_ROWS: f64 = 24.0;

/// A value read as a number the way the screen's script reads one: a number as it is, a string by what it
/// spells (an empty one being zero), a boolean as one or zero, null as zero, and anything else as no number.
fn number_of(value: Option<&Value>) -> f64 {
  match value {
    Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
    Some(Value::String(text)) => {
      let text = text.trim();
      if text.is_empty() { 0.0 } else { text.parse().unwrap_or(f64::NAN) }
    }
    Some(Value::Bool(yes)) => f64::from(u8::from(*yes)),
    Some(Value::Null) => 0.0,
    _ => f64::NAN,
  }
}

/// A size from the query: what it spells, or `fallback` where that is no number or zero.
fn query_size(text: Option<String>, fallback: f64) -> f64 {
  let read = number_of(text.map(Value::String).as_ref());

  if read.is_nan() || read == 0.0 { fallback } else { read }
}

/// A number as JSON writes it: whole where it is whole.
fn json_number(value: f64) -> Value {
  if value.fract() == 0.0 && value.abs() < 9.0e15 {
    json!(value as i64)
  } else {
    Number::from_f64(value).map_or(Value::Null, Value::Number)
  }
}

/// The terminal socket of one session.
pub struct TerminalSocket;

impl Route for TerminalSocket {
  const METHOD: Method = Method::GET;
  const PATH: &'static str = "/terminals/{terminalId}/socket";

  // A socket types into the machine, whatever its method.
  fn asked(&self) -> Asked {
    Asked::screen(true)
  }

  async fn answer(&self, mut call: Call) -> Result<Response, Refused> {
    let id = call.path_param("terminalId").await?;
    let cols = query_size(call.query_value("cols"), DEFAULT_COLS);
    let rows = query_size(call.query_value("rows"), DEFAULT_ROWS);
    let standing = Arc::new(call.standing().clone());
    let (mut parts, _body) = call.request.into_parts();
    let upgrade = match WebSocketUpgrade::from_request_parts(&mut parts, &()).await {
      Ok(upgrade) => upgrade,
      Err(rejection) => return Ok(rejection.into_response()),
    };

    Ok(upgrade.on_upgrade(move |socket| view(socket, standing, id, cols, rows)))
  }
}

crate::route!(TerminalSocket);

/// Sends one control message.
async fn control(socket: &mut WebSocket, message: Value) {
  let _ = socket.send(Message::Text(message.to_string().into())).await;
}

/// Sends an `error` message with its code and English sentence, and `reason` where it names one.
async fn error(socket: &mut WebSocket, code: &str, message: &str, reason: Option<String>) {
  let mut body = Map::new();

  body.insert("type".into(), json!("error"));
  body.insert("code".into(), json!(code));
  body.insert("message".into(), json!(message));

  if let Some(reason) = reason {
    body.insert("reason".into(), json!(reason));
  }

  control(socket, Value::Object(body)).await;
}

async fn close(mut socket: WebSocket, code: u16, reason: &'static str) {
  let _ = socket
    .send(Message::Close(Some(CloseFrame {
      code,
      reason: reason.into(),
    })))
    .await;
}

/// One viewer, from the session looked up to the socket closed.
async fn view(mut socket: WebSocket, standing: Arc<Standing>, id: String, cols: f64, rows: f64) {
  let found = if is_terminal_id(&id) { standing.tmux.find(&id).await } else { Ok(None) };
  let session = match found {
    Ok(Some(session)) => session,
    Ok(None) => {
      error(&mut socket, NO_TERMINAL_SESSION, "no terminal session has that id", None).await;
      return close(socket, CLOSE_NOT_FOUND, "no such session").await;
    }
    Err(why) => {
      let reason = Some(why.to_string());
      error(&mut socket, ATTACH_FAILED_BECAUSE, "the terminal could not be attached", reason).await;
      return close(socket, CLOSE_FAILED, "attach failed").await;
    }
  };
  let mut client =
    match pty::attach(standing.tmux.socket(), standing.tmux.environment(), &session.id, cols, rows) {
      Ok(client) => client,
      Err(why) => {
        let reason = Some(why.to_string());
        error(&mut socket, ATTACH_FAILED_BECAUSE, "the terminal could not be attached", reason).await;
        return close(socket, CLOSE_FAILED, "attach failed").await;
      }
    };

  control(
    &mut socket,
    json!({ "type": "ready", "id": session.id, "cols": json_number(cols), "rows": json_number(rows) }),
  )
  .await;

  loop {
    tokio::select! {
      incoming = socket.recv() => match incoming {
        Some(Ok(Message::Binary(frame))) => {
          if let Some(asked) = read_frame(&client, &frame) {
            tell_mouse(&mut socket, &standing, &session.id, asked).await;
          }
        }
        Some(Ok(Message::Text(frame))) => {
          if let Some(asked) = read_frame(&client, frame.as_bytes()) {
            tell_mouse(&mut socket, &standing, &session.id, asked).await;
          }
        }
        Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
        Some(Ok(Message::Close(_)) | Err(_)) | None => {
          client.close();
          return;
        }
      },
      event = client.events.recv() => match event {
        Some(Event::Output(bytes)) => {
          if socket.send(Message::Binary(bytes.into())).await.is_err() {
            client.close();
            return;
          }
        }
        Some(Event::Exited) | None => return ended(socket, &standing, &session.id).await,
      },
    }
  }
}

/// The client ended without the viewer letting go: the session was ended, or tmux let the client go for its
/// own reasons, and the viewer is told which.
async fn ended(mut socket: WebSocket, standing: &Standing, id: &str) {
  if matches!(standing.tmux.find(id).await, Ok(Some(_))) {
    error(&mut socket, TERMINAL_DISCONNECTED, "the terminal was disconnected", None).await;
    close(socket, CLOSE_FAILED, "client ended").await;
  } else {
    control(&mut socket, json!({ "type": "exit" })).await;
    close(socket, CLOSE_NORMAL, "session ended").await;
  }
}

/// A browser's question of where the pointer goes.
struct MouseAsked {
  /// The browser's own number of the question, handed back with the answer.
  id: Value,
  /// Whether the paste buffer's text is asked for too.
  buffer: bool,
}

/// Answers a [`MouseAsked`]; where tmux cannot say, nothing is sent.
async fn tell_mouse(socket: &mut WebSocket, standing: &Standing, session: &str, asked: MouseAsked) {
  let Ok(state) = standing.tmux.mouse_state(session).await else {
    return;
  };
  let mut answer = json!({
    "type": "mouse",
    "id": asked.id,
    "program": state.program,
    "scrolled": state.scrolled,
  });

  if asked.buffer {
    match standing.tmux.buffer().await {
      Ok(Some(text)) => answer["buffer"] = Value::String(text),
      Ok(None) => {}
      Err(_) => return,
    }
  }

  control(socket, answer).await;
}

/// One frame from the browser: typed bytes after a `0`, a control message after a `1`, and nothing else. A
/// question that wants an answer is handed back.
fn read_frame(client: &Attach, frame: &[u8]) -> Option<MouseAsked> {
  let (&kind, body) = frame.split_first()?;

  match kind {
    FRAME_INPUT if !body.is_empty() => client.write(body),
    FRAME_CONTROL => {
      let message = serde_json::from_slice::<Value>(body).ok()?;

      match message.get("type").and_then(Value::as_str) {
        Some("resize") => client.resize(number_of(message.get("cols")), number_of(message.get("rows"))),
        Some("mouse") => {
          return Some(MouseAsked {
            id: message.get("id")?.clone(),
            buffer: message.get("buffer").and_then(Value::as_bool).unwrap_or(false),
          });
        }
        _ => {}
      }
    }
    _ => {}
  }

  None
}
