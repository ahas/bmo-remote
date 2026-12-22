import { concat } from "./bytes";
import { GENERAL_ERROR, NEGOTIATION_ERROR, tpktLength } from "./rdcleanpath";
import { PROTOCOL_HYBRID, selectedProtocol } from "./rdp-negotiation";
import { NlaError, createNlaClient, derLength, subjectPublicKey } from "./rdp-nla";

import type { NlaCredentials } from "./rdp-nla";

// The relay's connection to the desktop: dialled, turned into TLS and, where asked, authenticated.

export interface RdpUpstream {
  write: (bytes: Uint8Array) => void;
  end: () => void;
}

export interface DialHandlers {
  // The server's X.224 confirm and its certificate, once the connection is TLS and, where the relay
  // authenticates, past NLA.
  ready: (confirm: Uint8Array, certificate: Uint8Array) => void;
  data: (bytes: Uint8Array) => void;
  // A failure before `ready`, with the RDCleanPath error it is reported as.
  failed: (failure: DialFailure) => void;
  closed: () => void;
}

// `nla` holds the credentials the relay runs NLA with, where it authenticates for the browser.
export type Dial = (
  target: { host: string; port: number },
  request: Uint8Array,
  handlers: DialHandlers,
  nla?: NlaCredentials | null
) => RdpUpstream;

// WSA codes are what an RDCleanPath client understands for socket failures.
const WSA_CONNECTION_REFUSED = 10061;
// What a refused NLA is reported as: the browser shows it as a refused logon.
const HTTP_UNAUTHORIZED = 401;
export const HTTP_BAD_REQUEST = 400;

export type DialFailure = { code: number; httpStatus?: number; wsaError?: number };

// Which failure before the answer this was, in words for the log (docs/remote.md, 「The
// relay」).
export function failureReason(failure: DialFailure): string {
  if (failure.httpStatus === HTTP_BAD_REQUEST) return "the request could not be read";
  if (failure.httpStatus === HTTP_UNAUTHORIZED) return "the desktop refused the credentials";
  if (failure.wsaError === WSA_CONNECTION_REFUSED) return "the desktop did not accept the connection";
  if (failure.code === NEGOTIATION_ERROR) return "the negotiation or its TLS handshake failed";

  return `failure ${JSON.stringify(failure)}`;
}

// Dials the RDP server with Bun's sockets: the X.224 request in the clear, one TPKT confirm back,
// then TLS on the same connection without checking the certificate — the peer is this machine,
// and its certificate is its own self-signed one. Where the server chose NLA and the relay was given
// credentials, CredSSP runs next, before the browser hears anything.
export const dialRdp: Dial = (target, request, handlers, nla) => {
  let plain: Bun.Socket<undefined> | undefined;
  let secure: Bun.Socket<undefined> | undefined;
  let received = new Uint8Array();
  let settled = false;
  let ended = false;

  function fail(failure: DialFailure): void {
    if (settled) return;

    settled = true;
    handlers.failed(failure);
    stop();
  }

  function stop(): void {
    if (ended) return;

    ended = true;
    secure?.end();
    plain?.end();
  }

  function succeed(confirm: Uint8Array, certificate: Uint8Array): void {
    settled = true;
    handlers.ready(confirm, certificate);
  }

  function upgrade(socket: Bun.Socket<undefined>, confirm: Uint8Array): void {
    const authenticate = nla && selectedProtocol(confirm) === PROTOCOL_HYBRID ? nla : null;
    let credssp: ReturnType<typeof createNlaClient> | null = null;
    let certificate = new Uint8Array();
    let pending = new Uint8Array();

    const [, tls] = socket.upgradeTLS<undefined>({
      tls: { rejectUnauthorized: false },
      socket: {
        // The certificate is taken whether or not it verifies: the peer is this machine with its own
        // self-signed certificate, and Bun reports such a handshake as unauthorized even with
        // verification off. A handshake that did not finish shows no certificate at all.
        handshake(peer) {
          const x509 = peer.getPeerX509Certificate?.();

          if (!x509) {
            fail({ code: NEGOTIATION_ERROR });

            return;
          }

          certificate = new Uint8Array(x509.raw);

          if (!authenticate) {
            succeed(confirm, certificate);

            return;
          }

          try {
            const spki = new Uint8Array(x509.publicKey.export({ type: "spki", format: "der" }));

            credssp = createNlaClient(authenticate, subjectPublicKey(spki));
            peer.write(credssp.start());
          } catch {
            fail({ code: NEGOTIATION_ERROR });
          }
        },
        data(peer, bytes) {
          if (settled) {
            if (!ended) handlers.data(new Uint8Array(bytes));

            return;
          }

          if (!credssp) return;

          pending = concat([pending, new Uint8Array(bytes)]);

          try {
            for (let length = derLength(pending); length !== null && pending.length >= length; length = derLength(pending)) {
              const message = pending.slice(0, length);

              pending = pending.slice(length);

              const step = credssp.next(message);

              peer.write(step.send);

              if (step.done) {
                succeed(confirm, certificate);

                return;
              }
            }
          } catch (error) {
              fail(error instanceof NlaError && error.refused ? { code: GENERAL_ERROR, httpStatus: HTTP_UNAUTHORIZED } : { code: NEGOTIATION_ERROR });
          }
        },
        close() {
          if (settled) finish();
          else fail({ code: NEGOTIATION_ERROR });
        },
        error() {
          if (settled) finish();
          else fail({ code: NEGOTIATION_ERROR });
        }
      }
    });

    secure = tls;
  }

  function finish(): void {
    if (ended) return;

    stop();
    handlers.closed();
  }

  Bun.connect<undefined>({
    hostname: target.host,
    port: target.port,
    socket: {
      open(socket) {
        plain = socket;

        // The browser left while the connection was being dialled: its end ends this one.
        if (ended) {
          socket.end();

          return;
        }

        socket.write(request);
      },
      data(socket, bytes) {
        if (secure || settled) return;

        received = concat([received, new Uint8Array(bytes)]);

        let length: number | null;

        try {
          length = tpktLength(received);
        } catch {
          fail({ code: NEGOTIATION_ERROR });

          return;
        }

        if (length !== null) upgrade(socket, received.slice(0, length));
      },
      close() {
        if (!secure) fail({ code: NEGOTIATION_ERROR });
      },
      error() {
        if (!secure) fail({ code: GENERAL_ERROR, wsaError: WSA_CONNECTION_REFUSED });
      }
    }
  }).catch(() => fail({ code: GENERAL_ERROR, wsaError: WSA_CONNECTION_REFUSED }));

  return {
    write(bytes) {
      if (!ended) secure?.write(bytes);
    },
    end: stop
  };
};
