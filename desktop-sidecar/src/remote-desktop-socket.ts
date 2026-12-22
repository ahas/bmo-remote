import { userInfo } from "node:os";

import { concat } from "./bytes";
import { desktopTarget } from "./desktop-port";
import { createPointerChannels, createPointerSocket, pointerChannelOf, pointerMessages } from "./pointer-channels";
import { isRemoteDesktopQuality } from "./quality";
import {
  CleanPathError,
  GENERAL_ERROR,
  decodeRequest,
  encodeError,
  encodeResponse,
  rewriteCoreData
} from "./rdcleanpath";
import { PERFORMANCE_FLAGS, rewriteClientInfo } from "./rdp-client-info";
import { HTTP_BAD_REQUEST, dialRdp, failureReason } from "./rdp-dial";
import { TPKT_VERSION, createClientFraming, createServerFraming } from "./rdp-framing";
import {
  PROTOCOL_HYBRID,
  PROTOCOL_SSL,
  readConnectionRequest,
  routingToken,
  selectedProtocol,
  withSelectedProtocol,
  writeConnectionRequest
} from "./rdp-negotiation";
import { readRedirection } from "./rdp-redirection";
import { createDesktopTypist } from "./rdp-typist";
import { readInputMethod } from "./remote-input-method";
import { queryOf } from "./remote-sockets";

import type { PointerChannels } from "./pointer-channels";
import type { ClientInfoChange } from "./rdp-client-info";
import type { Dial, DialFailure, RdpUpstream } from "./rdp-dial";
import type { NlaCredentials } from "./rdp-nla";
import type { Redirection } from "./rdp-redirection";
import type { KeysMessage, TypistTiming } from "./rdp-typist";
import type { InputMethod } from "./remote-input-method";
import type { SocketEndpoint, SocketMessageLike, SocketPeerLike } from "./remote-sockets";

// The desktop websocket (docs/remote.md, 「The relay」): answers the browser's RDCleanPath request
// by dialling this PC's gnome-remote-desktop, turning that connection into TLS, authenticating for
// the browser, and relaying bytes from then on.

interface Relay {
  upstream?: RdpUpstream;
  relaying: boolean;
  // Frames still to be searched for the client's core data, where the protocol chosen is written back.
  coreSearch: number;
  // Frames still to be searched for the client's logon packet, and what to change in it.
  infoSearch: number;
  info: ClientInfoChange;
  // What the server sends, cut into its PDUs.
  serverFraming: ReturnType<typeof createServerFraming>;
  // The page's channel for this connection: where its pointer shapes go, and what its keys socket names.
  pointer: string | null;
  // The protocol the server chose, where the relay ran NLA for the browser and told it TLS.
  hidden: number | null;
  // Set once the server has redirected the connection; nothing more of it is passed on.
  redirected: boolean;
  // Where the client's own PDUs end, and what the relay has to type once one has (「The on-screen
  // keyboard」).
  clientFraming: ReturnType<typeof createClientFraming>;
  typing: Uint8Array[];
  typist: ReturnType<typeof createDesktopTypist>;
}

// The logon packet follows the channel joins; the client's frames up to it are few.
const INFO_SEARCH_FRAMES = 32;

// Where the password the console logs on with comes from. It is the service's setting, handed to
// the sidecar in its environment, and is never sent to a page.
export function desktopPassword(): string | null {
  const configured = process.env.BMO_REMOTE_DESKTOP_PASSWORD ?? "";

  return configured === "" ? null : configured;
}

// What the socket's address asks of the connection: the quality to draw at.
export function clientInfoChange(url: string): ClientInfoChange {
  const quality = queryOf(url, "quality");

  return { performanceFlags: isRemoteDesktopQuality(quality) ? PERFORMANCE_FLAGS[quality] : null };
}

// A frame with its logon packet rewritten, or null where it holds none. A frame may carry more than
// one packet; each is read on its own.
function rewriteFrame(bytes: Uint8Array, change: ClientInfoChange): Uint8Array | null {
  const packets: Uint8Array[] = [];
  let found = false;

  for (let at = 0; at < bytes.length; ) {
    if (bytes[at] !== 3 || at + 4 > bytes.length) return null;

    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;

    if (length < 7 || at + length > bytes.length) return null;

    const packet = bytes.subarray(at, at + length);
    const rewritten: Uint8Array | null = found ? null : rewriteClientInfo(packet, change);

    found ||= rewritten !== null;
    packets.push(rewritten ?? packet);
    at += length;
  }

  if (!found) return null;

  return concat(packets);
}

// The client core data comes in the first frame after the handshake; a few more are searched in case
// the client splits its writes.
const CORE_SEARCH_FRAMES = 4;

// How long a redirection waits for the page to connect again with its token (ms).
const REDIRECT_WAIT_MS = 30_000;

// The message the page's pointer socket is told a redirection with: connect again at once.
export const REDIRECT_MESSAGE = JSON.stringify({ type: "redirect" });

export interface DesktopSocketDeps {
  dial: Dial;
  password?: () => string | null;
  // The account the relay authenticates as.
  account?: () => string;
  // Where the desktop is.
  target?: () => { host: string; port: number };
  pointers?: PointerChannels;
  now?: () => number;
  // The desktop's input method, which the on-screen keyboard's Hangul is typed through.
  inputMethod?: () => Promise<InputMethod>;
  typist?: TypistTiming;
  // Where a refused connection is written down.
  log?: (line: string) => void;
}

export function createDesktopSocket(deps: DesktopSocketDeps) {
  const password = deps.password ?? desktopPassword;
  const account = deps.account ?? (() => userInfo().username);
  const target = deps.target ?? desktopTarget;
  const pointers = deps.pointers ?? createPointerChannels();
  const now = deps.now ?? Date.now;
  const inputMethod = deps.inputMethod ?? readInputMethod;
  const log = deps.log ?? ((line: string) => console.error(line));

  const relays = new Map<string, Relay>();
  // The routing token the server last redirected a connection with, and the one-time account it
  // named, for the next connection to carry and log on with (docs/remote.md, 「Redirection」). There
  // is one desktop, so there is one.
  let redirect: { token: Uint8Array; account: NlaCredentials | null; until: number } | null = null;

  function refuse(peer: SocketPeerLike, failure: DialFailure, where: { host: string; port: number } | null): void {
    log(`remote desktop: refused a connection${where ? ` to ${where.host}:${where.port}` : ""}: ${failureReason(failure)}`);
    peer.send(encodeError(failure));
    peer.close(1000, "refused");
  }

  function open(peer: SocketPeerLike): void {
    const relay: Relay = {
      relaying: false,
      coreSearch: CORE_SEARCH_FRAMES,
      infoSearch: INFO_SEARCH_FRAMES,
      info: clientInfoChange(peer.request.url),
      serverFraming: createServerFraming(),
      pointer: pointerChannelOf(peer.request.url),
      hidden: null,
      redirected: false,
      clientFraming: createClientFraming(),
      typing: [],
      typist: createDesktopTypist({
        send(pdu) {
          relay.typing.push(pdu);
          flushTyping(relay);
        },
        inputMethod,
        timing: deps.typist
      })
    };

    relays.set(peer.id, relay);
  }

  // The request as it goes to the server, and the credentials the relay runs NLA with, if any. The
  // relay authenticates where it keeps the password and the browser asked for no NLA of its own;
  // a waiting redirection's token goes in place of the browser's cookie.
  function prepare(x224: Uint8Array): { request: Uint8Array; nla: NlaCredentials | null } {
    // A waiting token is the next connection's and no other's, whatever becomes of that one.
    const waiting = redirect && redirect.until > now() ? redirect : null;
    const request = readConnectionRequest(x224);
    const kept = password();
    let nla: NlaCredentials | null = null;

    redirect = null;

    if (!request) return { request: x224, nla };

    if (kept !== null && request.protocols !== null && !(request.protocols & PROTOCOL_HYBRID)) {
      request.protocols |= PROTOCOL_HYBRID;
      nla = waiting?.account ?? { username: account(), password: kept };
    }

    if (waiting) request.token = waiting.token;

    return { request: writeConnectionRequest(x224, request), nla };
  }

  async function message(peer: SocketPeerLike, incoming: SocketMessageLike): Promise<void> {
    const relay = relays.get(peer.id);

    if (!relay) return;

    let bytes = incoming.uint8Array();

    if (relay.relaying) {
      if (relay.coreSearch > 0) {
        relay.coreSearch = rewriteCoreData(bytes, relay.hidden) ? 0 : relay.coreSearch - 1;
      } else if (relay.infoSearch > 0) {
        const rewritten: Uint8Array | null = rewriteFrame(bytes, relay.info);

        relay.infoSearch = rewritten ? 0 : relay.infoSearch - 1;
        bytes = rewritten ?? bytes;
      }

      relay.upstream?.write(bytes);

      if (relay.clientFraming.push(bytes)) flushTyping(relay);

      return;
    }

    // Only the first frame is a request; anything arriving before the answer is not ours to read.
    if (relay.upstream) return;

    let x224: Uint8Array;

    try {
      x224 = decodeRequest(bytes).x224;
    } catch (error) {
      if (!(error instanceof CleanPathError)) throw error;

      relays.delete(peer.id);
      refuse(peer, { code: GENERAL_ERROR, httpStatus: HTTP_BAD_REQUEST }, null);

      return;
    }

    let where: { host: string; port: number };

    try {
      where = await target();
    } catch (error) {
      relays.delete(peer.id);
      log(`remote desktop: ${error instanceof Error ? error.message : String(error)}`);
      refuse(peer, { code: GENERAL_ERROR }, null);

      return;
    }

    const { request, nla } = prepare(x224);

    relay.upstream = deps.dial(where, request, {
      ready(confirm, certificate) {
        if (!relays.has(peer.id)) return;

        const chosen = selectedProtocol(confirm);

        relay.hidden = nla && chosen === PROTOCOL_HYBRID ? chosen : null;

        peer.send(
          encodeResponse({
            x224: relay.hidden === null ? confirm : withSelectedProtocol(confirm, PROTOCOL_SSL),
            certChain: [certificate],
            serverAddr: `${where.host}:${where.port}`
          })
        );
        relay.relaying = true;
      },
      data(chunk) {
        if (!relays.has(peer.id) || relay.redirected) return;

        for (const pdu of relay.serverFraming.push(chunk)) {
          const redirection = pdu[0] === TPKT_VERSION ? readRedirection(pdu) : null;

          if (redirection) {
            follow(peer, relay, redirection);

            return;
          }

          peer.send(pdu);

          if (relay.pointer) for (const one of pointerMessages(pdu)) pointers.publish(relay.pointer, one);
        }
      },
      failed(failure) {
        relay.typist.stop();

        if (!relays.delete(peer.id)) return;

        refuse(peer, failure, where);
      },
      closed() {
        relay.typist.stop();

        if (!relays.delete(peer.id)) return;

        for (const pdu of relay.serverFraming.flush()) peer.send(pdu);

        peer.close(1000, "desktop connection ended");
      }
    }, nla);
  }

  // What the relay has to type goes in only while the client's stream stands between two of its own
  // PDUs; a stream whose framing was lost is typed into no more.
  function flushTyping(relay: Relay): void {
    if (relay.clientFraming.lost) relay.typing.length = 0;
    if (!relay.relaying || !relay.clientFraming.between || relay.typing.length === 0) return;

    for (const pdu of relay.typing.splice(0)) relay.upstream?.write(pdu);
  }

  // The account the server handed the next connection, where it named one: gnome-remote-desktop
  // gives each hop a one-time user and password, and the daemon it hands to knows no other.
  function redirectedAccount(redirection: Redirection): NlaCredentials | null {
    if (redirection.username === null || redirection.password === null) return null;

    return { username: redirection.username, password: redirection.password, ...(redirection.domain ? { domain: redirection.domain } : {}) };
  }

  // The server sent this connection elsewhere: its token is kept for the page's next connection,
  // the page is told to make it, and this one ends. The browser never sees the redirection, which
  // the client in use does not follow.
  function follow(peer: SocketPeerLike, relay: Relay, redirection: Redirection): void {
    relay.redirected = true;
    relay.typist.stop();

    if (redirection.loadBalanceInfo) {
      redirect = { token: routingToken(redirection.loadBalanceInfo), account: redirectedAccount(redirection), until: now() + REDIRECT_WAIT_MS };
    }

    if (relay.pointer) pointers.publish(relay.pointer, REDIRECT_MESSAGE);

    relays.delete(peer.id);
    relay.upstream?.end();
    peer.close(1000, "redirected");
  }

  function close(peer: SocketPeerLike): void {
    const relay = relays.get(peer.id);

    relays.delete(peer.id);
    relay?.typist.stop();
    relay?.upstream?.end();
  }

  // What the on-screen keyboard sent over the keys socket naming a channel, typed into the connection
  // on that channel (docs/remote.md, 「The on-screen keyboard」). With no connection there, nothing is typed.
  function type(channel: string, keys: KeysMessage): Promise<void> {
    for (const relay of relays.values()) {
      if (relay.pointer === channel && relay.relaying && !relay.redirected) return relay.typist.type(keys);
    }

    return Promise.resolve();
  }

  return { open, message, close, type, pointers };
}

let shared: ReturnType<typeof createDesktopSocket> | undefined;

export function desktopSocket(): ReturnType<typeof createDesktopSocket> {
  shared ??= createDesktopSocket({ dial: dialRdp });

  return shared;
}

const pointerSocket = createPointerSocket(() => desktopSocket().pointers);

// The pointer socket as one of the sidecar's websocket endpoints.
export const desktopPointerEndpoint: SocketEndpoint = {
  claims: (path) => path === "/desktop/pointer",
  open: (peer) => pointerSocket.open(peer),
  message: () => undefined,
  close: (peer) => pointerSocket.close(peer)
};

// The desktop socket as one of the sidecar's websocket endpoints.
export const desktopEndpoint: SocketEndpoint = {
  claims: (path) => path === "/desktop/socket",
  open: (peer) => desktopSocket().open(peer),
  message: (peer, message) => desktopSocket().message(peer, message),
  close: (peer) => desktopSocket().close(peer)
};
