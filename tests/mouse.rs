//! The terminal socket's `mouse` question (`docs/api.md`, 「The terminal socket」): whether the pane's program uses
//! the mouse, and the paste buffer only where it is asked for and one is held.

use std::time::Duration;

use bmo_remote::client::RemoteClient;
use bmo_remote::wire::TerminalRequest;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio::time::{sleep, timeout};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

use crate::terminals::{TOKEN, service};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

// The longest one answer, and one change in the pane, are waited for.
const WAIT: Duration = Duration::from_secs(20);

async fn send(socket: &mut Socket, kind: u8, body: &[u8]) {
  let mut frame = vec![kind];

  frame.extend_from_slice(body);
  socket.send(Message::Binary(frame.into())).await.expect("the frame is sent");
}

/// Asks where the pointer goes, and answers the reply, the terminal's own output passed over.
async fn ask(socket: &mut Socket, id: u64, buffer: bool) -> Value {
  let question = json!({ "type": "mouse", "id": id, "buffer": buffer });

  send(socket, 1, question.to_string().as_bytes()).await;

  timeout(WAIT, async {
    loop {
      let frame = socket.next().await.expect("the socket stands").expect("a frame is read");
      let Message::Text(text) = frame else { continue };
      let message: Value = serde_json::from_str(&text).expect("a control message is JSON");

      if message["type"] == "mouse" {
        return message;
      }
    }
  })
  .await
  .expect("the question is answered")
}

#[tokio::test]
async fn the_socket_says_where_the_pointer_goes() {
  let (address, _scratch, tmux) = service("mouse", "asked").await;
  let session = RemoteClient::new(&address, TOKEN)
    .open_terminal(&TerminalRequest::default())
    .await
    .expect("the session opens");
  let url = format!("{}/terminals/{}/socket", address.replacen("http", "ws", 1), session.id);
  let mut request = url.into_client_request().expect("the address is a socket's");

  request
    .headers_mut()
    .insert("authorization", format!("Bearer {TOKEN}").parse().expect("the header is made"));

  let (mut socket, _) = connect_async(request).await.expect("the socket opens");
  let at_rest = ask(&mut socket, 1, true).await;

  assert_eq!(at_rest, json!({ "type": "mouse", "id": 1, "program": false, "scrolled": false }));

  send(&mut socket, 0, b"printf '\\033[?1002h'; cat\r").await;
  timeout(WAIT, async {
    while ask(&mut socket, 2, false).await["program"] != true {
      sleep(Duration::from_millis(20)).await;
    }
  })
  .await
  .expect("the program takes the mouse");

  let set = std::process::Command::new("tmux")
    .args(["-L", tmux.socket(), "set-buffer", "one\ntwo\n"])
    .status()
    .expect("tmux runs");

  assert!(set.success());
  assert_eq!(ask(&mut socket, 3, false).await.get("buffer"), None);
  assert_eq!(ask(&mut socket, 4, true).await["buffer"], "one\ntwo\n");
}
